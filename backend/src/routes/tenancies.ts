import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { hostOnly, type Actor } from '../middlewares/auth';
import { lockRoom, ownedRoom } from '../services/access';
import { invalidateRoomListings, requireApprovedLandlord } from '../services/marketplace';
import { check } from '../utils/errors';
import { id, pageQuery, paging } from '../validators';
import { releaseResident, transactionOptions } from '../services/rental';
import { claimInvitation } from '../services/claim-invitation';
import { notify } from '../services/notifications';
import { requireLegacyContract } from '../services/contract-terms';
import { roommateIssuedAction, roommateIssuer, tenantCanInvite, validateRoommateIssuer } from '../services/roommate-invitations';
import { lockTenant } from '../services/referrals';
import { existingStayReview, linkedReviewContract, reviewContent, reviewStay, tenancyReviewsAvailable } from '../services/tenancy-reviews';
import { roomRentalBilling } from '../services/room-rentals';

const roomInfo = { id: true, code: true, property: { select: { id: true, name: true, address: true,
  owner: { select: { landlordProfile: { select: { displayName: true, publicPhone: true } } } } } } } as const;
const invitationInfo = { id: true, status: true, createdAt: true, expiresAt: true, roomId: true,
  tenant: { select: { id: true, fullName: true } } } as const;
const codeBody = z.object({ code: z.string().trim().regex(/^[a-fA-F0-9]{32}$/) }).strict();
function digest(body: unknown) {
  return createHash('sha256').update(codeBody.parse(body).code.toLowerCase()).digest('hex');
}
function tenantId(actor: Actor) {
  check(actor.role === 'tenant' && actor.tenantId, 403, 'TENANT_REQUIRED', 'Hãy đăng nhập bằng tài khoản người tìm phòng.');
  return actor.tenantId;
}
function audit(tx: Prisma.TransactionClient, actorId: string, entityId: string, action: string, reason?: string) {
  return tx.auditLog.create({ data: { actorId, entityId, action: 'invitation.' + action, entityType: 'TenantInvitation',
    ...(reason ? { details: { reason } } : {}) } });
}
async function availableRoom(tx: Prisma.TransactionClient, actor: Actor, roomId: string, applicant?: string) {
  await requireApprovedLandlord(tx, actor);
  await lockRoom(tx, roomId);
  const room = await ownedRoom(tx, actor, roomId);
  const residents = await tx.tenancy.count({ where: { roomId, endedAt: null } });
  const occupied = Math.max(room.currentOccupantsCount, residents);
  check(['vacant','occupied','reserved'].includes(room.status) && occupied < room.maxOccupants,
    409, 'ROOM_UNAVAILABLE', 'Phòng chưa thể nhận thêm người ở.');
  if (room.status === 'reserved' && applicant) {
    const reservation = await tx.inquiry.findFirst({ where: { roomId, status: 'accepted', user: { tenantId: applicant } } });
    check(reservation, 409, 'ROOM_RESERVED', 'Phòng đang được giữ cho khách khác.');
  }
  return occupied;
}

async function household(db: PrismaClient | Prisma.TransactionClient, roomId: string, applicant: string) {
  const membership = await db.tenancy.findFirst({ where: { roomId, tenantId: applicant, endedAt: null }, select: {
    room: { select: { code: true, status: true, maxOccupants: true, currentOccupantsCount: true,
      property: { select: { name: true, ownerId: true } } } },
  } });
  check(membership, 404, 'NOT_FOUND', 'Bạn không có quyền xem thành viên phòng này.');
  return membership.room;
}

async function ownRoommateInvitations(db: PrismaClient | Prisma.TransactionClient, actorId: string, roomId: string) {
  const invitations = await db.tenantInvitation.findMany({
    where: { roomId, status: { in: ['open', 'pending'] }, expiresAt: { gt: new Date() } },
    select: { id: true, status: true, expiresAt: true },
  });
  if (!invitations.length) return [];
  const events = await db.auditLog.findMany({ where: { actorId, entityType: 'TenantInvitation', action: roommateIssuedAction,
    entityId: { in: invitations.map(row => row.id) } }, select: { entityId: true } });
  const issued = new Set(events.map(row => row.entityId));
  return invitations.filter(row => issued.has(row.id));
}

export function tenancyRoutes(db: PrismaClient) {
  const r = Router();
  const ownReview = '/rooms/:id/my-review';
  r.get(ownReview, async (req, res) => {
    const applicant = tenantId(res.locals.actor), roomId = id.parse(req.params.id);
    check(await tenancyReviewsAvailable(db), 503, 'TENANCY_REVIEWS_UNAVAILABLE', 'Đánh giá theo lượt lưu trú chưa được bật.');
    const now = new Date();
    const data = await db.$transaction(async tx => {
      const stay = await reviewStay(tx, roomId, applicant, now);
      return { tenancyId: stay.id, review: await existingStayReview(tx, roomId, applicant, stay, now) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    res.json({ data });
  });
  r.post(ownReview, async (req, res) => {
    const applicant = tenantId(res.locals.actor), roomId = id.parse(req.params.id);
    const { tenancyId, ...input } = z.strictObject({
      tenancyId: id, rating: z.number().int().min(1).max(5), comment: z.string().trim().min(1).max(3000),
    }).parse(req.body);
    check(await tenancyReviewsAvailable(db), 503, 'TENANCY_REVIEWS_UNAVAILABLE', 'Đánh giá theo lượt lưu trú chưa được bật.');
    const data = await db.$transaction(async tx => {
      await lockRoom(tx, roomId);
      const now = new Date();
      const stay = await reviewStay(tx, roomId, applicant, now);
      check(stay.id === tenancyId, 409, 'REVIEW_STAY_CHANGED', 'Lượt lưu trú đã thay đổi. Hãy tải lại trước khi gửi đánh giá.');
      const existing = await existingStayReview(tx, roomId, applicant, stay, now);
      if (existing) {
        check(existing.rating === input.rating && existing.comment === input.comment, 409,
          'REVIEW_ALREADY_SUBMITTED', 'Bạn đã gửi đánh giá cho lượt lưu trú này.');
        return { review: existing, created: false };
      }
      const contract = await linkedReviewContract(tx, roomId, applicant, now);
      const review = await tx.review.create({
        data: { ...input, roomId, tenantId: applicant, tenancyId, ...(contract && { contractId: contract.id }) },
        select: reviewContent,
      });
      return { review, created: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    res.status(data.created ? 201 : 200).json({ data: data.review });
  });
  r.get('/rooms/:id/members', async (req, res) => {
    const applicant = tenantId(res.locals.actor), roomId = id.parse(req.params.id);
    const current = { endedAt: null, startedAt: { lte: new Date() } };
    const room = await db.room.findFirst({
      where: { id: roomId, tenancies: { some: { ...current, tenantId: applicant } } },
      select: {
        currentOccupantsCount: true, maxOccupants: true,
        tenancies: {
          where: current, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
          select: { tenantId: true, tenant: { select: { fullName: true } } },
        },
      },
    });
    check(room && room.tenancies.some(stay => stay.tenantId === applicant), 404,
      'ROOM_MEMBERSHIP_REQUIRED', 'Bạn cần đang ở phòng này để xem thành viên.');
    res.json({ data: {
      occupied: Math.max(room.currentOccupantsCount, room.tenancies.length),
      capacity: room.maxOccupants,
      members: room.tenancies.map(stay => ({ name: stay.tenant.fullName, isYou: stay.tenantId === applicant })),
    } });
  });
  r.get('/rooms/:id/reviews', async (req, res) => {
    const applicant = tenantId(res.locals.actor), roomId = id.parse(req.params.id);
    const query = pageQuery.parse(req.query);
    await household(db, roomId, applicant);
    const data = await db.review.findMany({
      where: { roomId, hiddenAt: null },
      select: { id: true, rating: true, comment: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...paging(query),
    });
    res.json({ data });
  });
  r.get('/rooms/:id/household', async (req, res) => {
    const actor = res.locals.actor, applicant = tenantId(actor), roomId = id.parse(req.params.id);
    const room = await household(db, roomId, applicant);
    const [residents, contract, invitations, canInvite] = await Promise.all([
      db.tenancy.findMany({ where: { roomId, endedAt: null }, select: { id: true, tenantId: true,
        tenant: { select: { fullName: true } } }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }] }),
      roomRentalBilling()
        ? db.roomRental.findFirst({ where: { roomId, endedAt: null, payer: { endedAt: null } }, select: { payerTenantId: true } })
          .then(rental => rental && { tenantId: rental.payerTenantId })
        : db.contract.findFirst({ where: { roomId, active: true }, select: { tenantId: true } }),
      ownRoommateInvitations(db, actor.id, roomId),
      tenantCanInvite(db, roomId, applicant),
    ]);
    const occupied = Math.max(room.currentOccupantsCount, residents.length);
    res.json({ data: { roomCode: room.code, propertyName: room.property.name, occupied, capacity: room.maxOccupants,
      canInvite: canInvite && occupied < room.maxOccupants, isPrimary: contract?.tenantId === applicant,
      members: residents.map(row => ({ id: row.id, name: row.tenant.fullName, primary: row.tenantId === contract?.tenantId })),
      invitations } });
  });
  r.post('/rooms/:id/household/invitations', async (req, res) => {
    const actor = res.locals.actor, applicant = tenantId(actor), roomId = id.parse(req.params.id);
    z.object({}).strict().parse(req.body ?? {});
    await household(db, roomId, applicant);
    const code = randomBytes(16).toString('hex');
    const data = await db.$transaction(async tx => {
      await lockRoom(tx, roomId);
      const room = await household(tx, roomId, applicant);
      check(await tenantCanInvite(tx, roomId, applicant), 403, 'PRIMARY_TENANT_REQUIRED', 'Chỉ người đứng tên hợp đồng đang hiệu lực mới được tạo mã mời.');
      const occupied = await tx.tenancy.count({ where: { roomId, endedAt: null } });
      check(Math.max(room.currentOccupantsCount, occupied) < room.maxOccupants, 409, 'ROOM_FULL', 'Phòng đã đủ người ở.');
      check(!(await ownRoommateInvitations(tx, actor.id, roomId)).some(row => row.status === 'open'),
        409, 'ROOMMATE_INVITE_OPEN', 'Bạn đã có mã còn hiệu lực. Hãy thu hồi mã cũ trước khi tạo mã mới.');
      const invitation = await tx.tenantInvitation.create({ data: { roomId, ownerId: room.property.ownerId,
        codeHash: digest({ code }), expiresAt: new Date(Date.now() + 48 * 3600000) },
        select: { id: true, status: true, expiresAt: true } });
      await audit(tx, actor.id, invitation.id, 'roommate_issued');
      return { ...invitation, code };
    });
    res.status(201).json({ data });
  });
  r.post('/rooms/:id/household/invitations/:invitationId/revoke', async (req, res) => {
    const actor = res.locals.actor, roomId = id.parse(req.params.id), invitationId = id.parse(req.params.invitationId);
    tenantId(actor);
    z.object({}).strict().parse(req.body ?? {});
    await db.$transaction(async tx => {
      const issuer = await roommateIssuer(tx, invitationId);
      check(issuer?.actorId === actor.id, 404, 'NOT_FOUND', 'Không tìm thấy mã mời của bạn.');
      const result = await tx.tenantInvitation.updateMany({ where: { id: invitationId, roomId,
        status: { in: ['open', 'pending'] }, expiresAt: { gt: new Date() } }, data: { status: 'revoked' } });
      check(result.count === 1, 409, 'INVITATION_CHANGED', 'Mã đã hết hạn hoặc đã được xử lý.');
      await audit(tx, actor.id, invitationId, 'roommate_revoked');
    });
    res.status(204).end();
  });
  r.get('/departure-requests/me', async (req, res) => {
    const applicant = tenantId(res.locals.actor);
    const data = await db.tenancyDepartureRequest.findMany({ where: { OR: [{ requesterTenantId: applicant }, { departingTenantId: applicant }] },
      select: { id: true, roomId: true, departingTenantId: true, reason: true, status: true, createdAt: true, decisionNote: true,
        departingTenant: { select: { fullName: true } }, room: { select: { code: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)) });
    res.json({ data });
  });
  r.get('/departure-requests', hostOnly, async (req, res) => {
    const actor = res.locals.actor;
    const data = await db.tenancyDepartureRequest.findMany({
      where: { status: 'pending', room: { property: { ownerId: actor.id } } },
      select: { id: true, roomId: true, requesterTenantId: true, departingTenantId: true, reason: true, createdAt: true,
        requesterTenant: { select: { fullName: true } }, departingTenant: { select: { fullName: true } },
        room: { select: { code: true, property: { select: { name: true } } } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)),
    });
    res.json({ data });
  });
  r.post('/rooms/:id/departure-requests', async (req, res) => {
    const actor = res.locals.actor, applicant = tenantId(actor), roomId = id.parse(req.params.id);
    const input = z.object({ departingTenantId: id, reason: z.string().trim().max(1000).default('') }).strict().parse(req.body);
    const data = await db.$transaction(async tx => {
      await lockRoom(tx, roomId);
      const requester = await tx.tenancy.findFirst({ where: { roomId, tenantId: applicant, endedAt: null }, select: { id: true } });
      check(requester, 404, 'NOT_FOUND', 'Bạn không còn ở phòng này.');
      const target = await tx.tenancy.findFirst({ where: { roomId, tenantId: input.departingTenantId, endedAt: null }, include: { tenant: { select: { fullName: true } }, room: { select: { code: true, property: { select: { ownerId: true, name: true } } } } } });
      check(target, 404, 'NOT_FOUND', 'Người được chọn không còn ở phòng này.');
      const duplicate = await tx.tenancyDepartureRequest.findFirst({ where: { roomId, requesterTenantId: applicant, departingTenantId: input.departingTenantId, status: 'pending' }, select: { id: true } });
      check(!duplicate, 409, 'REQUEST_PENDING', 'Yêu cầu cho người này đang chờ chủ trọ xử lý.');
      const created = await tx.tenancyDepartureRequest.create({ data: { roomId, requesterTenantId: applicant, departingTenantId: input.departingTenantId, reason: input.reason } });
      const requesterProfile = await tx.tenant.findUniqueOrThrow({ where: { id: applicant }, select: { fullName: true } });
      await notify(tx, { userId: target.room.property.ownerId, eventKey: `departure-request:${created.id}:created`, type: 'rental_request', title: 'Yêu cầu người thuê chuyển đi', body: `${requesterProfile.fullName} đề nghị xác nhận ${target.tenant.fullName} chuyển khỏi phòng ${target.room.code}.`, route: '/rooms' });
      return { ...created, room: { code: target.room.code, property: { name: target.room.property.name } }, requesterTenant: requesterProfile, departingTenant: target.tenant };
    }, transactionOptions);
    res.status(201).json({ data });
  });
  r.patch('/departure-requests/:id', hostOnly, async (req, res) => {
    const actor = res.locals.actor, requestId = id.parse(req.params.id);
    const { status, decisionNote } = z.object({ status: z.enum(['accepted', 'rejected']), decisionNote: z.string().trim().max(1000).default('') }).strict().parse(req.body);
    const result = await db.$transaction(async tx => {
      const item = await tx.tenancyDepartureRequest.findFirst({ where: { id: requestId, status: 'pending', room: { property: { ownerId: actor.id } } }, include: { room: true, requesterTenant: { select: { id: true, fullName: true, user: { select: { id: true } } } }, departingTenant: { select: { id: true, fullName: true, user: { select: { id: true } } } } } });
      check(item, 404, 'NOT_FOUND', 'Không tìm thấy yêu cầu chuyển đi đang chờ.');
      await lockRoom(tx, item.roomId);
      const targetStay = await tx.tenancy.findFirst({ where: { roomId: item.roomId, tenantId: item.departingTenantId, endedAt: null }, select: { id: true } });
      check(targetStay, 409, 'ALREADY_MOVED', 'Người này đã được gỡ khỏi phòng.');
      const changed = await tx.tenancyDepartureRequest.updateMany({ where: { id: item.id, status: 'pending' }, data: { status, decisionNote, reviewedById: actor.id, reviewedAt: new Date() } });
      check(changed.count === 1, 409, 'REQUEST_CHANGED', 'Yêu cầu vừa được xử lý ở nơi khác.');
      if (status === 'accepted') {
        const today = new Date(); today.setUTCHours(0, 0, 0, 0);
        const contracts = roomRentalBilling() ? [] : await tx.contract.findMany({ where: { roomId: item.roomId, tenantId: item.departingTenantId, active: true } });
        for (const contract of contracts) {
          await requireLegacyContract(tx, contract.id);
          const startDate = contract.startDate > today ? contract.startDate : today;
          const endDate = contract.endDate && contract.endDate < startDate ? contract.endDate : startDate;
          await tx.contract.update({ where: { id: contract.id }, data: { active: false, endDate } });
          if (contract.endDate?.getTime() !== endDate.getTime()) await tx.contractAmendment.create({ data: { contractId: contract.id, actorId: actor.id, previousEndDate: contract.endDate, newEndDate: endDate, reason: `Chủ trọ xác nhận ${item.departingTenant.fullName} chuyển khỏi phòng.` } });
        }
        await releaseResident(tx, item.roomId, item.departingTenantId);
        await tx.auditLog.create({ data: { actorId: actor.id, action: 'tenancy.departure_accepted', entityType: 'TenancyDepartureRequest', entityId: item.id, details: { roomId: item.roomId, requesterTenantId: item.requesterTenantId, departingTenantId: item.departingTenantId } } });
      }
      for (const person of [item.requesterTenant, item.departingTenant]) if (person.user) await notify(tx, { userId: person.user.id, eventKey: `departure-request:${item.id}:${status}:${person.id}`, type: 'rental_request', title: status === 'accepted' ? 'Yêu cầu chuyển đi đã được xác nhận' : 'Yêu cầu chuyển đi bị từ chối', body: decisionNote || (status === 'accepted' ? `${item.departingTenant.fullName} đã được gỡ khỏi phòng ${item.room.code}.` : `Chủ trọ chưa xác nhận yêu cầu chuyển đi khỏi phòng ${item.room.code}.`), route: '/rooms' });
      return { id: item.id, status };
    }, transactionOptions);
    res.json({ data: result });
  });
  r.post('/rooms/:id/invitations', hostOnly, async (req, res) => {
    const roomId = id.parse(req.params.id);
    z.object({}).strict().parse(req.body ?? {});
    const actor = res.locals.actor;
    const code = randomBytes(16).toString('hex');
    const invitation = await db.$transaction(async tx => {
      await availableRoom(tx, actor, roomId);
      const row = await tx.tenantInvitation.create({ data: { roomId, ownerId: actor.id,
        codeHash: digest({ code }), expiresAt: new Date(Date.now() + 48 * 3600000) }, select: invitationInfo });
      await audit(tx, actor.id, row.id, 'issued');
      return row;
    });
    res.status(201).json({ data: { ...invitation, code } });
  });
  r.get('/rooms/:id/invitations', hostOnly, async (req, res) => {
    const roomId = id.parse(req.params.id);
    await ownedRoom(db, res.locals.actor, roomId);
    const rows = await db.tenantInvitation.findMany({ where: { roomId, ownerId: res.locals.actor.id },
      select: invitationInfo, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)) });
    const events = rows.length ? await db.auditLog.findMany({ where: {
      entityType: 'TenantInvitation', action: roommateIssuedAction, entityId: { in: rows.map(row => row.id) },
    }, select: { entityId: true } }) : [];
    const roommateIds = new Set(events.map(event => event.entityId));
    const data = rows.map(row => ({ ...row, roommate: roommateIds.has(row.id) }));
    res.json({ data });
  });
  r.get('/invitations/pending', hostOnly, async (req, res) => {
    const actor = res.locals.actor;
    const data = await db.tenantInvitation.findMany({
      where: { ownerId: actor.id, status: 'pending', expiresAt: { gt: new Date() } },
      select: { id: true, status: true, createdAt: true, expiresAt: true, roomId: true,
        tenant: { select: { id: true, fullName: true, phone: true } },
        room: { select: { id: true, code: true, maxOccupants: true, currentOccupantsCount: true, property: { select: { id: true, name: true } },
          _count: { select: { tenancies: { where: { endedAt: null } } } } } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)),
    });
    res.json({ data: data.map(({ room: { _count, ...room }, ...row }) => ({ ...row, room: {
      ...room, currentOccupantsCount: Math.max(room.currentOccupantsCount, _count.tenancies),
    } })) });
  });
  r.post('/invitations/preview', async (req, res) => {
    const applicant = tenantId(res.locals.actor);
    const row = await db.tenantInvitation.findFirst({ where: { codeHash: digest(req.body), status: 'open',
      expiresAt: { gt: new Date() }, owner: { disabled: false, landlordProfile: { status: 'APPROVED' } } },
      select: { id: true, roomId: true, room: { select: roomInfo }, expiresAt: true } });
    check(row, 404, 'INVALID_CODE', 'Mã mời không còn hiệu lực.');
    await validateRoommateIssuer(db, row, applicant);
    res.json({ data: { room: row.room, expiresAt: row.expiresAt } });
  });
  r.post('/invitations/claim', async (req, res) => {
    const actor = res.locals.actor, applicant = tenantId(actor), codeHash = digest(req.body);
    const data = await db.$transaction(tx => claimInvitation(tx, codeHash, applicant, actor.id));
    res.json({ data });
  });
  r.post('/invitations/:id/decision', hostOnly, async (req, res) => {
    const invitationId = id.parse(req.params.id), actor = res.locals.actor;
    const { action, reason } = z.object({ action: z.enum(['approved','rejected','revoked']),
      reason: z.string().trim().max(2000).optional() }).strict().parse(req.body);
    const data = await db.$transaction(async tx => {
      const row = await tx.tenantInvitation.findFirst({ where: { id: invitationId, ownerId: actor.id,
        room: { property: { ownerId: actor.id } } } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy mã mời.');
      if (action === 'approved') check(row.status === 'pending' && row.tenantId, 409, 'NO_APPLICANT', 'Mã chưa có người chờ xác nhận.');
      const occupied = action === 'approved' ? await availableRoom(tx, actor, row.roomId, row.tenantId!) : 0;
      const issuer = action === 'approved' ? await validateRoommateIssuer(tx, row, row.tenantId ?? undefined) : await roommateIssuer(tx, row.id);
      if (issuer && action === 'approved') {
        await lockTenant(tx, row.tenantId!);
        const active = await tx.tenancy.findFirst({ where: { tenantId: row.tenantId!, endedAt: null }, select: { id: true } });
        check(!active, 409, 'INVITATION_ALREADY_LINKED', 'Người được mời đang lưu trú ở một phòng.');
      }
      const changed = await tx.tenantInvitation.updateMany({ where: { id: row.id,
        status: { in: action === 'revoked' ? ['open','pending'] : ['pending'] },
        ...(action === 'approved' && { expiresAt: { gt: new Date() } }) }, data: { status: action } });
      check(changed.count, 409, 'INVITATION_CHANGED', 'Mã đã hết hạn hoặc đã được xử lý.');
      if (action === 'approved') {
        // Read the claimant after the conditional update acquires the invitation lock.
        const claimed = await tx.tenantInvitation.findUniqueOrThrow({ where: { id: row.id } });
        check(claimed.tenantId, 409, 'NO_APPLICANT', 'Chưa có người nhận mã.');
        await tx.tenancy.create({ data: { roomId: row.roomId, tenantId: claimed.tenantId, invitationId: row.id } });
        await tx.room.update({ where: { id: row.roomId }, data: { currentOccupantsCount: occupied + 1, status: 'occupied', listed: false } });
        await invalidateRoomListings(tx, row.roomId);
      }
      await audit(tx, actor.id, row.id, action, reason);
      if (issuer) {
        const applicant = row.tenantId ? await tx.user.findUnique({ where: { tenantId: row.tenantId }, select: { id: true } }) : null;
        const message = action === 'approved' ? 'Chủ trọ đã xác nhận yêu cầu vào ở.'
          : action === 'rejected' ? reason || 'Chủ trọ đã từ chối yêu cầu vào ở.' : 'Mã mời vào ở đã được thu hồi.';
        for (const userId of new Set([issuer.actorId, applicant?.id].filter((value): value is string => !!value))) {
          await notify(tx, { userId, eventKey: 'roommate:' + row.id + ':' + action, type: 'rental_request',
            title: 'Yêu cầu ở cùng đã được cập nhật', body: message, route: '/auth/invitation' });
        }
      }
      return { id: row.id, status: action };
    });
    res.json({ data });
  });
  r.get('/me', async (req, res) => {
    const applicant = tenantId(res.locals.actor);
    const data = await db.tenancy.findMany({ where: { tenantId: applicant }, select: {
      id: true, startedAt: true, endedAt: true, room: { select: roomInfo } },
      orderBy: [{ startedAt: 'desc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)) });
    res.json({ data });
  });
  r.get('/me/invitations', async (req, res) => {
    const applicant = tenantId(res.locals.actor);
    res.json({ data: await db.tenantInvitation.findMany({ where: { tenantId: applicant },
      select: { id: true, status: true, expiresAt: true, room: { select: roomInfo } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)) }) });
  });
  r.post('/residents/:id/end', hostOnly, async (req, res) => {
    const actor = res.locals.actor, residencyId = id.parse(req.params.id);
    await db.$transaction(async tx => {
      const row = await tx.tenancy.findFirst({ where: { id: residencyId, room: { property: { ownerId: actor.id } } } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy người ở.');
      await lockRoom(tx, row.roomId);
      const active = await tx.tenancy.findFirst({ where: { id: row.id, endedAt: null } });
      check(active, 409, 'ENDED', 'Người thuê đã chuyển đi.');
      const contract = roomRentalBilling() ? null : await tx.contract.findFirst({ where: { roomId: row.roomId, tenantId: row.tenantId, active: true } });
      check(!contract, 409, 'ACTIVE_CONTRACT', 'Hãy xử lý hợp đồng đang đứng tên trước khi kết thúc việc ở.');
      await releaseResident(tx, row.roomId, row.tenantId);
      await tx.auditLog.create({ data: { actorId: actor.id, entityId: row.id, entityType: 'Tenancy', action: 'tenancy.ended' } });
    });
    res.status(204).end();
  });
  r.get('/rooms/:id/residents', async (req, res) => {
    const roomId = id.parse(req.params.id);
    const actor = res.locals.actor;
    if (actor.role === 'host') await ownedRoom(db, actor, roomId);
    else {
      const applicant = tenantId(actor);
      const active = await db.tenancy.findFirst({ where: { roomId, tenantId: applicant, endedAt: null }, select: { id: true } });
      check(active, 404, 'NOT_FOUND', 'Bạn không có quyền xem danh sách người ở phòng này.');
    }
    res.json({ data: await db.tenancy.findMany({ where: { roomId, endedAt: null }, select: {
      id: true, tenant: { select: { id: true, fullName: true, ...(actor.role === 'host' ? { phone: true } : {}) } } },
      orderBy: { id: 'asc' }, ...paging(pageQuery.parse(req.query)) }) });
  });
  return r;
}
