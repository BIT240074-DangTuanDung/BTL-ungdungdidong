import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { Actor } from '../middlewares/auth';
import { check } from '../utils/errors';
import { id } from '../validators';
import { lockRoom, type Db } from './access';
import { publicAdvertisement } from './campaigns';
import { publishedListingScope } from './marketplace';

const condition = 'Cho phép người đang thuê gửi thông tin giới thiệu người thuê mới.';
const noticeType = 'advertisement_contact';
const normalizedPhone = (value: string) => value.replace(/[\s.-]/g, '').replace(/^(?:\+84|0084)/, '0');
export const advertisementContactBody = z.strictObject({
  roomId: id, tenancyId: id, approvedVersion: z.number().int().positive(), consent: z.literal(true),
  fullName: z.string().trim().min(2).max(100).regex(/^[^\p{Cc}\p{Cf}]+$/u),
  phone: z.string().trim().max(24).transform(normalizedPhone).pipe(z.string().regex(/^0\d{8,10}$/, 'Nhập số điện thoại Việt Nam hợp lệ.')),
});

async function residentAdvertisement(db: Db, actor: Actor, campaignId: string, now: Date) {
  check(actor.role === 'tenant' && actor.tenantId, 403, 'FORBIDDEN', 'Chỉ người đang thuê được mở chương trình từ chủ trọ.');
  const ad = await publicAdvertisement(db, campaignId, now);
  check(ad, 404, 'NOT_FOUND', 'Chương trình đã ngừng hiển thị.');
  const stays = await db.tenancy.findMany({
    where: { tenantId: actor.tenantId, endedAt: null, startedAt: { lte: now },
      room: { property: { owner: { campaigns: { some: { id: campaignId } } } } } },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, roomId: true, tenant: { select: { fullName: true } }, room: { select: { code: true,
      property: { select: { name: true, ownerId: true } },
    } } },
  });
  check(stays.length > 0, 404, 'NOT_FOUND', 'Bạn không có lượt thuê đang hiệu lực với chủ trọ của chương trình.');
  const acceptsContacts = ad.campaign.conditions.split(/\r?\n/).some(line => line.trim() === condition);
  return { ad, stays, acceptsContacts };
}

export async function advertisementForResident(db: Db, actor: Actor, campaignId: string) {
  const now = new Date();
  const { ad, stays, acceptsContacts } = await residentAdvertisement(db, actor, campaignId, now);
  const [banner, members] = await Promise.all([
    db.roomListing.findFirst({ where: { AND: [publishedListingScope(now), {
      room: { propertyId: ad.property.id }, NOT: { images: { isEmpty: true } },
    }] }, orderBy: { id: 'asc' }, select: { images: true } }),
    acceptsContacts ? db.tenancy.findMany({
      where: { roomId: { in: stays.map(stay => stay.roomId) }, endedAt: null, startedAt: { lte: now } },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, roomId: true, tenant: { select: { fullName: true } } },
    }) : [],
  ]);
  return { ...ad, image: banner?.images[0] ?? null, acceptsContacts, rooms: acceptsContacts ? stays.map(stay => ({
    id: stay.roomId, code: stay.room.code, propertyName: stay.room.property.name, ownTenancyId: stay.id,
    members: members.filter(member => member.roomId === stay.roomId).map(member => ({ id: member.id, name: member.tenant.fullName })),
  })) : [] };
}

export async function sendAdvertisementContact(db: PrismaClient, actor: Actor, campaignId: string, input: z.infer<typeof advertisementContactBody>) {
  return db.$transaction(async tx => {
    check(actor.role === 'tenant' && actor.tenantId, 403, 'FORBIDDEN', 'Chỉ người đang thuê được gửi thông tin giới thiệu.');
    const ownStay = await tx.tenancy.findFirst({ where: {
      tenantId: actor.tenantId, roomId: input.roomId, endedAt: null, startedAt: { lte: new Date() },
      room: { property: { owner: { campaigns: { some: { id: campaignId } } } } },
    }, select: { id: true } });
    check(ownStay, 404, 'NOT_FOUND', 'Bạn không có quyền giới thiệu từ phòng này.');
    // Serialize confirmation with resident departures and campaign moderation.
    await lockRoom(tx, input.roomId);
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId}::uuid FOR SHARE`;
    const now = new Date();
    const { ad, stays, acceptsContacts } = await residentAdvertisement(tx, actor, campaignId, now);
    check(acceptsContacts && ad.campaign.approvedVersion === input.approvedVersion, 409, 'ADVERTISEMENT_CHANGED', 'Chương trình đã thay đổi hoặc đã ngừng nhận giới thiệu.');
    const stay = stays.find(item => item.roomId === input.roomId);
    check(stay, 404, 'NOT_FOUND', 'Bạn không có quyền giới thiệu từ phòng này.');
    const member = await tx.tenancy.findFirst({ where: { id: input.tenancyId, roomId: stay.roomId, endedAt: null,
      startedAt: { lte: now } }, select: { id: true, tenant: { select: { fullName: true } } } });
    check(member, 409, 'MEMBER_UNAVAILABLE', 'Thành viên được chọn không còn lưu trú tại phòng.');

    const notificationId = randomUUID();
    const phoneHash = createHash('sha256').update(input.phone).digest('hex');
    const result = await tx.notification.createMany({ skipDuplicates: true, data: [{
      id: notificationId, userId: stay.room.property.ownerId, type: noticeType, eventKey: `ad-contact:${campaignId}:${phoneHash}`,
      title: 'Thông tin giới thiệu người thuê mới', route: `/advertisement-contact/${notificationId}`,
      body: [
        `Chương trình · ${ad.campaign.title}`,
        `Khu trọ · ${stay.room.property.name} · Phòng ${stay.room.code}`,
        `Thành viên giới thiệu · ${member.tenant.fullName}`,
        ...(member.id === stay.id ? [] : [`Người thao tác gửi · ${stay.tenant.fullName}`]),
        `Người được giới thiệu · ${input.fullName}`,
        `Số điện thoại · ${input.phone}`,
      ].join('\n'),
    }] });
    if (result.count) await tx.auditLog.create({ data: {
      actorId: actor.id, entityType: 'Notification', entityId: notificationId, action: 'advertisement.contact_submitted',
      details: { campaignId, roomId: stay.roomId, submitterTenancyId: stay.id, creditedTenancyId: member.id, consent: true },
    } });
    return { alreadySent: result.count === 0 };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export function privateAdvertisementContact(db: Db, actor: Actor, noticeId: string) {
  check(actor.role === 'host', 403, 'FORBIDDEN', 'Chỉ chủ trọ nhận thông tin được xem chi tiết.');
  return db.notification.findFirst({ where: { id: noticeId, userId: actor.id, type: noticeType },
    select: { title: true, body: true, createdAt: true } });
}
