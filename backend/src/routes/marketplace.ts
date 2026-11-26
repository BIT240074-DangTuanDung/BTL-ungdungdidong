import { createHash } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { authenticate } from '../middlewares/auth';
import type { SessionStore } from '../services/sessions';
import { lockRoom, ownedRoom } from '../services/access';
import {
  publishedListingScope,
  publicListingSelect,
  requireApprovedLandlord,
  listingSource,
} from '../services/marketplace';
import { check } from '../utils/errors';
import { id, money, pageQuery, paging } from '../validators';
import { notify } from '../services/notifications';
import { receivedByMonth } from '../services/revenue';
import { bestPromotionForListing, campaignsEnabled, homeListingCampaigns, publicAdvertisement, publicCampaigns, publicPropertyScope } from '../services/campaigns';
import { publicReferralPrograms, referralsEnabled } from '../services/referrals';

const editBody = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().min(10).max(5000),
    price: money,
  })
  .strict();
const listingSave = editBody.extend({ images: z.array(z.string().max(2048)).max(20).optional(), submit: z.boolean().default(false) });
const versionBody = z.object({ version: z.number().int().positive() }).strict();
const decisionBody = versionBody
  .extend({
    status: z.enum(['PUBLISHED', 'REJECTED', 'HIDDEN']),
    reason: z.string().trim().min(3).max(2000),
  })
  .strict();
const listingDecisionTitles = {
  PUBLISHED: 'Tin đăng đã được phê duyệt',
  REJECTED: 'Tin đăng đã bị từ chối',
  HIDDEN: 'Tin đăng đã bị ẩn',
};

const listingSort = z.enum(['newest', 'price_asc', 'price_desc']);
const landlordDirectoryQuery = pageQuery.extend({ cursor: z.string().max(240).optional() });
const landlordDirectoryCursor = z.object({ approvedAt: z.iso.datetime(), userId: id }).strict();

function afterListing(cursor: string, scope: string, sort: z.infer<typeof listingSort>): Prisma.RoomListingWhereInput {
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    // Invalid tokens are handled by the same validation as a mismatched filter.
  }
  const parsed = z.object({ scope: z.literal(scope), id, key: sort === 'newest' ? z.iso.datetime() : money }).safeParse(payload);
  check(parsed.success, 400, 'INVALID_CURSOR', 'Mốc phân trang không hợp lệ. Vui lòng tải lại từ đầu.');
  const afterId = { id: { gt: parsed.data.id } };
  if (sort === 'newest') {
    const publishedAt = new Date(parsed.data.key);
    return { OR: [{ publishedAt: { lt: publishedAt } }, { publishedAt, ...afterId }] };
  }
  const price = parsed.data.key;
  return { OR: [{ price: sort === 'price_asc' ? { gt: price } : { lt: price } }, { price, ...afterId }] };
}

export function marketplaceRoutes(db: PrismaClient, sessions: SessionStore) {
  const r = Router();
  const publicInquiryLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Bạn đã gửi nhiều yêu cầu. Hãy thử lại sau ít phút.' } },
  });
  r.get('/public/amenities', async (req, res) => {
    const data = await db.amenity.findMany({
      where: {
        active: true,
        rooms: {
          some: { room: { listings: { some: publishedListingScope() } } },
        },
      },
      ...paging(pageQuery.parse(req.query)),
      select: { code: true, name: true },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
    });
    res.json({ data });
  });
  r.get('/public/landlords', async (req, res) => {
    const { page, limit, cursor } = landlordDirectoryQuery.parse(req.query);
    let after = Prisma.empty;
    if (cursor) {
      let value: unknown;
      try {
        value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      } catch {
        // Malformed cursors receive the same response as other invalid cursors.
      }
      const parsed = landlordDirectoryCursor.safeParse(value);
      check(parsed.success && page === 1, 400, 'INVALID_CURSOR', 'Mốc phân trang không hợp lệ. Vui lòng tải lại danh sách.');
      const approvedAt = new Date(parsed.data.approvedAt);
      after = Prisma.sql`WHERE "approvedAt" < ${approvedAt}
        OR ("approvedAt" = ${approvedAt} AND "userId" > ${parsed.data.userId}::uuid)`;
    }
    // Profile edits also change updatedAt. Use the latest approval event instead.
    const rows = await db.$queryRaw<{ userId: string; displayName: string; approvedAt: Date }[]>`
      SELECT "userId", "displayName", "approvedAt"
      FROM (
        SELECT profile."userId", profile."displayName", COALESCE(approval."createdAt", profile."createdAt") AS "approvedAt"
        FROM "LandlordProfile" profile
        JOIN "User" account ON account.id = profile."userId"
        LEFT JOIN LATERAL (
          SELECT "createdAt" FROM "AuditLog"
          WHERE "entityType" = 'LandlordProfile' AND "entityId" = profile."userId" AND action = 'landlord.APPROVED'
          ORDER BY "createdAt" DESC LIMIT 1
        ) approval ON true
        WHERE profile.status = 'APPROVED' AND account.role = 'host' AND NOT account.disabled
      ) directory
      ${after}
      ORDER BY "approvedAt" DESC, "userId" ASC
      LIMIT ${limit + 1} OFFSET ${cursor ? 0 : (page - 1) * limit}
    `;
    const hasMore = rows.length > limit;
    const visible = rows.slice(0, limit);
    const last = visible.at(-1);
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({ approvedAt: last.approvedAt, userId: last.userId })).toString('base64url')
      : null;
    res.json({ data: visible.map(({ userId, displayName }) => ({ userId, displayName })), pagination: { page, limit, hasMore, nextCursor } });
  });
  r.get('/public/landlords/:id/listings', async (req, res) => {
    const landlordId = id.parse(req.params.id);
    const data = await db.roomListing.findMany({
      where: {
        AND: [
          publishedListingScope(),
          { room: { property: { ownerId: landlordId } } },
        ],
      },
      select: publicListingSelect,
      ...paging(pageQuery.parse(req.query)),
      orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
    });
    res.json({ data });
  });
  r.get('/public/listing-campaigns', async (req, res) => {
    res.json({ data: await homeListingCampaigns(db, new Date(), req.query.propertyAds === '1') });
  });
  r.get('/public/advertisements/:id', async (req, res) => {
    const data = await publicAdvertisement(db, id.parse(req.params.id));
    check(data, 404, 'ADVERTISEMENT_UNAVAILABLE', 'Quảng cáo đã ngừng hiển thị.');
    res.json({ data });
  });
  r.get('/public/properties/:id', async (req, res) => {
    const property = await db.property.findFirst({ where: { ...publicPropertyScope(), id: id.parse(req.params.id) },
      select: { id: true, name: true, address: true, owner: { select: { landlordProfile: { select: { publicPhone: true } } } } } });
    check(property, 404, 'NOT_FOUND', 'Khu trọ hiện chưa công khai.');
    res.json({ data: { id: property.id, name: property.name, address: property.address,
      publicPhone: property.owner.landlordProfile?.publicPhone ?? null } });
  });
  r.get('/public/properties/:id/reviews', async (req, res) => {
    const propertyId = id.parse(req.params.id);
    const q = pageQuery.parse(req.query);
    const where = { hiddenAt: null, room: { propertyId, property: publicPropertyScope() } };
    const [entries, summary] = await db.$transaction([
      db.review.findMany({ where, ...paging(q), orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { id: true, rating: true, comment: true } }),
      db.review.aggregate({ where, _avg: { rating: true }, _count: true }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    res.json({ data: { entries, average: summary._avg.rating, count: summary._count, hasMore: q.page * q.limit < summary._count } });
  });

  r.get('/public/listings', async (req, res) => {
    const q = pageQuery
      .extend({
        q: z.string().trim().max(100).optional(),
        location: z.string().trim().max(200).optional(),
        minPrice: money.optional(),
        maxPrice: money.optional(),
        minArea: z.coerce.number().positive().optional(),
        maxArea: z.coerce.number().positive().optional(),
        minOccupants: z.coerce.number().int().min(1).max(100).optional(),
        landlordId: id.optional(),
        propertyId: id.optional(),
        amenity: z.string().trim().max(200).optional(),
        sort: listingSort.default('newest'),
        cursor: z.string().regex(/^[A-Za-z0-9_-]*$/).max(256).optional(),
      })
      .parse(req.query);
    check(
      !q.minPrice ||
        !q.maxPrice ||
        new Prisma.Decimal(q.minPrice).lte(q.maxPrice),
      400,
      'INVALID_RANGE',
      'Khoảng giá không hợp lệ.',
    );
    check(
      !q.minArea || !q.maxArea || q.minArea <= q.maxArea,
      400,
      'INVALID_RANGE',
      'Khoảng diện tích không hợp lệ.',
    );
    const keyword = { contains: q.q, mode: 'insensitive' as const };
    const where: Prisma.RoomListingWhereInput = {
      AND: [
        publishedListingScope(),
        {
          address: q.location ? { contains: q.location, mode: 'insensitive' } : undefined,
          price: { gte: q.minPrice, lte: q.maxPrice },
          area: { gte: q.minArea, lte: q.maxArea },
          room: q.landlordId || q.propertyId || q.minOccupants
            ? {
                propertyId: q.propertyId,
                ...(q.landlordId ? { property: { ownerId: q.landlordId } } : {}),
                ...(q.minOccupants ? { maxOccupants: { gte: q.minOccupants } } : {}),
              }
            : undefined,
          ...(q.amenity ? { amenities: { has: q.amenity } } : {}),
          ...(q.q
            ? {
                OR: [
                  { title: keyword }, { description: keyword }, { address: keyword },
                  { room: { code: keyword } },
                  { room: { property: { name: keyword } } },
                ],
              }
            : {}),
        },
      ],
    };
    const orderBy: Prisma.RoomListingOrderByWithRelationInput[] = q.sort === 'newest'
      ? [{ publishedAt: 'desc' }, { id: 'asc' }]
      : [{ price: q.sort === 'price_asc' ? 'asc' : 'desc' }, { id: 'asc' }];
    const { cursor, page, limit, ...filters } = q;
    if (cursor !== undefined) {
      check(page === 1, 400, 'INVALID_CURSOR', 'Không thể dùng đồng thời mốc phân trang và số trang khác 1.');
      const scope = createHash('sha256').update(JSON.stringify(filters)).digest('base64url');
      // Compare captured values so the last listing need not still be public.
      const rows = await db.roomListing.findMany({
        where: cursor ? { AND: [where, afterListing(cursor, scope, q.sort)] } : where,
        orderBy,
        take: limit + 1,
        select: publicListingSelect,
      });
      const data = rows.slice(0, limit);
      const hasMore = rows.length > limit;
      const last = data.at(-1);
      const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({
        scope,
        id: last.id,
        // RoomListing_valid_values requires publishedAt for PUBLISHED rows.
        key: q.sort === 'newest' ? last.publishedAt!.toISOString() : last.price.toFixed(),
      })).toString('base64url') : null;
      res.json({ data, pagination: { limit, hasMore, nextCursor } });
      return;
    }
    const [data, total] = await Promise.all([
      db.roomListing.findMany({
        where,
        ...paging({ page, limit }),
        orderBy,
        select: publicListingSelect,
      }),
      db.roomListing.count({ where }),
    ]);
    res.json({
      data,
      pagination: {
        page,
        limit,
        total,
        hasMore: q.page * q.limit < total,
      },
    });
  });
  r.get('/public/listings/:id', async (req, res) => {
    const now = new Date();
    const data = await db.roomListing.findFirst({
      where: {
        AND: [{ id: id.parse(req.params.id) }, publishedListingScope(now)],
      },
      select: publicListingSelect,
    });
    check(data, 404, 'NOT_FOUND', 'Không tìm thấy tin đăng.');
    const campaigns = campaignsEnabled() ? await publicCampaigns(db, data, now) : undefined;
    const referralPrograms = referralsEnabled()
      ? await publicReferralPrograms(db, data.roomId, data.room.propertyId, data.room.property.owner.id, now)
      : undefined;
    res.json({ data: { ...data, campaigns, referralPrograms } });
  });
  r.post('/public/inquiries', publicInquiryLimit, async (req, res) => {
    const input = z.object({
      roomId: id,
      listingId: id,
      name: z.string().trim().min(2).max(200),
      phone: z.string().trim().min(7).max(30),
      message: z.string().trim().max(2000).default(''),
    }).strict().parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      const room = await tx.room.findFirst({
        where: {
          id: input.roomId,
          status: 'vacant',
          listings: {
            some: {
              id: input.listingId,
              status: 'PUBLISHED',
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
          },
          property: {
            owner: { disabled: false, landlordProfile: { status: 'APPROVED' } },
          },
        },
        include: { property: { select: { ownerId: true } } },
      });
      check(room, 409, 'ROOM_UNAVAILABLE', 'Phòng vừa ngừng nhận yêu cầu. Hãy tải lại tin đăng.');
      const listingId = await listingSource(tx, input.roomId, input.listingId);
      check(listingId, 409, 'LISTING_UNAVAILABLE', 'Tin đăng không còn hoạt động.');
      const inquiry = await tx.inquiry.create({
        data: { roomId: input.roomId, listingId, name: input.name, phone: input.phone, message: input.message },
      });
      await notify(tx, {
        userId: room.property.ownerId,
        eventKey: `inquiry:${inquiry.id}:created`,
        type: 'inquiry',
        title: 'Yêu cầu thuê mới',
        body: `${inquiry.name} (${inquiry.phone}) muốn thuê phòng ${room.code} và mong được liên hệ sắp xếp lịch xem.`,
        route: '/requests',
      });
      return inquiry;
    });
    res.status(201).json({ data });
  });
  r.get('/public/landlords/:id', async (req, res) => {
    const data = await db.landlordProfile.findFirst({
      where: {
        userId: id.parse(req.params.id),
        status: 'APPROVED',
        user: { disabled: false, role: 'host' },
      },
      select: {
        userId: true,
        displayName: true,
        bio: true,
        publicPhone: true,
        createdAt: true,
      },
    });
    check(data, 404, 'NOT_FOUND', 'Không tìm thấy chủ trọ.');
    res.json({ data });
  });
  r.use(authenticate(db, sessions));
  r.get('/listings/:id/promotion-quote', async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === 'tenant' && actor.tenantId, 403, 'TENANT_REQUIRED', 'Chỉ người thuê có thể xác nhận ưu đãi.');
    res.json({ data: await bestPromotionForListing(db, id.parse(req.params.id), actor.tenantId) });
  });
  r.post('/listings/:id/contact', async (req, res) => {
    const actor = res.locals.actor;
    check(
      actor.role === 'tenant' || actor.role === 'viewer',
      403,
      'FORBIDDEN',
      'Cần tài khoản người thuê.',
    );
    z.object({ sharePhone: z.literal(true) })
      .strict()
      .parse(req.body);
    const listingId = id.parse(req.params.id);
    const listing = await db.roomListing.findFirst({
      where: { ...publishedListingScope(), id: listingId },
      select: {
        title: true,
        room: { select: { property: { select: { ownerId: true } } } },
      },
    });
    check(listing, 404, 'NOT_FOUND', 'Tin đã ngừng hiển thị.');
    const sender = await db.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { fullName: true, phone: true },
    });
    const day = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const sent = await db.notification.createMany({
      data: [
        {
          userId: listing.room.property.ownerId,
          eventKey: `contact:${listingId}:${actor.id}:${day}`,
          type: 'listing_contact',
          title: 'Khách muốn trao đổi về phòng',
          body: `${sender.fullName} muốn được gọi lại ở số ${sender.phone} về tin “${listing.title}”.`,
          route: '/notifications',
        },
      ],
      skipDuplicates: true,
    });
    check(
      sent.count === 1,
      409,
      'ALREADY_SENT',
      'Hôm nay bạn đã gửi lời nhắn cho tin này.',
    );
    res.status(201).json({ data: { sent: true } });
  });
  r.get('/landlord/statistics', async (_req, res) => {
    check(
      res.locals.actor.role === 'host',
      403,
      'FORBIDDEN',
      'Chỉ chủ trọ được truy cập.',
    );
    res.json({ data: await receivedByMonth(db, res.locals.actor.id) });
  });
  r.get('/me/landlord-profile', async (_req, res) => {
    res.json({
      data: await db.landlordProfile.findUnique({
        where: { userId: res.locals.actor.id },
      }),
    });
  });
  r.patch('/me/landlord-profile', async (req, res) => {
    const body = z
      .object({
        displayName: z.string().trim().min(1).max(200),
        bio: z.string().max(2000),
        publicPhone: z.string().trim().max(30).nullable(),
      })
      .strict()
      .parse(req.body);
    const actor = res.locals.actor;
    check(
      actor.role !== 'admin',
      403,
      'FORBIDDEN',
      'Tài khoản quản trị không đăng ký chủ trọ.',
    );
    const changed = await db.landlordProfile.updateMany({
      where: { userId: actor.id, status: { not: 'SUSPENDED' } },
      data: { ...body, version: { increment: 1 } },
    });
    check(
      changed.count,
      403,
      'PROFILE_UNAVAILABLE',
      'Hãy gửi hồ sơ đăng ký hoặc kiểm tra trạng thái đình chỉ.',
    );
    res.json({
      data: await db.landlordProfile.findUniqueOrThrow({
        where: { userId: actor.id },
      }),
    });
  });
  r.get('/landlord/listings', async (req, res) => {
    check(
      res.locals.actor.role === 'host',
      403,
      'FORBIDDEN',
      'Chỉ chủ trọ được truy cập.',
    );
    const page = pageQuery.parse({
      page: req.query.page,
      limit: req.query.limit,
    });
    const status = z
      .enum([
        'DRAFT',
        'PENDING_REVIEW',
        'PUBLISHED',
        'REJECTED',
        'HIDDEN',
        'EXPIRED',
      ])
      .optional()
      .parse(req.query.status);
    res.json({
      data: await db.roomListing.findMany({
        where: { room: { property: { ownerId: res.locals.actor.id } }, status },
        ...paging(page),
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      }),
    });
  });
  r.get('/landlord/listings/:id', async (req, res) => {
    check(
      res.locals.actor.role === 'host',
      403,
      'FORBIDDEN',
      'Chỉ chủ trọ được truy cập.',
    );
    const listing = await db.roomListing.findFirst({
      where: {
        id: id.parse(req.params.id),
        room: { property: { ownerId: res.locals.actor.id } },
      },
    });
    check(listing, 404, 'NOT_FOUND', 'Không tìm thấy tin.');
    res.json({ data: listing });
  });
  r.post('/landlord/listings', async (req, res) => {
    const { submit, images: selected, ...body } = listingSave.extend({ roomId: id }).strict().parse(req.body);
    const result = await db.$transaction(async (tx) => {
      await requireApprovedLandlord(tx, res.locals.actor);
      await lockRoom(tx, body.roomId);
      const room = await ownedRoom(tx, res.locals.actor, body.roomId);
      check(!submit || room.status === 'vacant', 409, 'ROOM_UNAVAILABLE', 'Chỉ phòng trống mới có thể gửi duyệt.');
      const images = selected ?? room.images;
      check(images.every(uri => room.images.includes(uri)), 400, 'INVALID_LISTING_IMAGES', 'Chỉ chọn ảnh thuộc phòng đã chọn.');
      // Same-room requests serialize on the room lock. Reuse an unchanged draft
      // or pending submission when the owner retries the create request.
      const existing = await tx.roomListing.findFirst({
        where: { ...body, ...(selected && { images: { equals: images } }), status: { in: ['DRAFT', 'PENDING_REVIEW'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      if (existing) {
        const data = submit && existing.status === 'DRAFT'
          ? await tx.roomListing.update({ where: { id: existing.id }, data: {
            images, status: 'PENDING_REVIEW', submittedAt: new Date(), version: { increment: 1 },
          } })
          : existing;
        return { data, status: 200 };
      }
      const property = await tx.property.findUniqueOrThrow({
        where: { id: room.propertyId },
        select: { address: true },
      });
      const data = await tx.roomListing.create({
        data: {
          ...body,
          address: property.address,
          area: room.area,
          images,
          amenities: room.amenities,
          ...(submit && { status: 'PENDING_REVIEW', submittedAt: new Date() }),
        },
      });
      return { data, status: 201 };
    });
    res.status(result.status).json({ data: result.data });
  });
  r.patch('/landlord/listings/:id', async (req, res) => {
    const listingId = id.parse(req.params.id),
      body = listingSave
        .extend({ version: z.number().int().positive() })
        .strict()
        .parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await requireApprovedLandlord(tx, res.locals.actor);
      const listing = await tx.roomListing.findFirst({
        where: {
          id: listingId,
          room: { property: { ownerId: res.locals.actor.id } },
        },
      });
      check(listing, 404, 'NOT_FOUND', 'Không tìm thấy tin.');
      await lockRoom(tx, listing.roomId);
      const room = await ownedRoom(tx, res.locals.actor, listing.roomId);
      check(!body.submit || room.status === 'vacant', 409, 'ROOM_UNAVAILABLE', 'Chỉ phòng trống mới có thể gửi duyệt.');
      const images = body.images ?? room.images;
      check(images.every(uri => room.images.includes(uri)), 400, 'INVALID_LISTING_IMAGES', 'Chỉ chọn ảnh thuộc phòng đã chọn.');
      const property = await tx.property.findUniqueOrThrow({
        where: { id: room.propertyId },
        select: { address: true },
      });
      const updated = await tx.roomListing.updateMany({
        where: { id: listingId, version: body.version },
        data: {
          title: body.title,
          description: body.description,
          price: body.price,
          address: property.address,
          area: room.area,
          images,
          amenities: room.amenities,
          status: body.submit ? 'PENDING_REVIEW' : 'DRAFT',
          submittedAt: body.submit ? new Date() : null,
          publishedAt: null,
          version: { increment: 1 },
        },
      });
      check(
        updated.count === 1,
        409,
        'STALE_VERSION',
        'Tin đã thay đổi. Hãy tải lại.',
      );
      return tx.roomListing.findUniqueOrThrow({ where: { id: listingId } });
    });
    res.json({ data });
  });
  r.post('/landlord/listings/:id/submit', async (req, res) => {
    const listingId = id.parse(req.params.id),
      body = versionBody.parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await requireApprovedLandlord(tx, res.locals.actor);
      const listing = await tx.roomListing.findFirst({
        where: {
          id: listingId,
          room: { property: { ownerId: res.locals.actor.id } },
        },
      });
      check(listing, 404, 'NOT_FOUND', 'Không tìm thấy tin.');
      await lockRoom(tx, listing.roomId);
      const room = await ownedRoom(tx, res.locals.actor, listing.roomId);
      check(
        room.status === 'vacant',
        409,
        'ROOM_UNAVAILABLE',
        'Phòng chưa sẵn sàng cho thuê.',
      );
      editBody.parse({
        title: listing.title,
        description: listing.description,
        price: listing.price.toString(),
      });
      const property = await tx.property.findUniqueOrThrow({
        where: { id: room.propertyId },
        select: { address: true },
      });
      const updated = await tx.roomListing.updateMany({
        where: {
          id: listingId,
          version: body.version,
          status: { in: ['DRAFT', 'REJECTED'] },
        },
        data: {
          status: 'PENDING_REVIEW',
          submittedAt: new Date(),
          version: { increment: 1 },
          address: property.address,
          area: room.area,
          images: listing.images.filter(uri => room.images.includes(uri)),
          amenities: room.amenities,
        },
      });
      check(
        updated.count === 1,
        409,
        'CONFLICT',
        'Tin đã thay đổi hoặc chưa sẵn sàng gửi duyệt.',
      );
      return tx.roomListing.findUniqueOrThrow({ where: { id: listingId } });
    });
    res.json({ data });
  });
  r.post('/landlord/listings/:id/withdraw', async (req, res) => {
    const listingId = id.parse(req.params.id),
      body = versionBody.parse(req.body);
    check(
      res.locals.actor.role === 'host',
      403,
      'FORBIDDEN',
      'Chỉ chủ trọ được truy cập.',
    );
    const result = await db.roomListing.updateMany({
      where: {
        id: listingId,
        version: body.version,
        room: { property: { ownerId: res.locals.actor.id } },
        status: { in: ['PUBLISHED', 'PENDING_REVIEW'] },
      },
      data: {
        status: 'HIDDEN',
        version: { increment: 1 },
        decisionNote: 'Chủ trọ gỡ tin.',
      },
    });
    check(
      result.count === 1,
      409,
      'CONFLICT',
      'Tin không khả dụng hoặc đã thay đổi.',
    );
    res.status(204).end();
  });
  r.get('/landlord/listings/:id/history', async (req, res) => {
    const listing = await db.roomListing.findFirst({
      where: {
        id: id.parse(req.params.id),
        room: { property: { ownerId: res.locals.actor.id } },
      },
    });
    check(
      res.locals.actor.role === 'host' && listing,
      404,
      'NOT_FOUND',
      'Không tìm thấy tin.',
    );
    res.json({
      data: await db.listingDecision.findMany({
        where: { listingId: listing.id },
        ...paging(pageQuery.parse(req.query)),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    });
  });
  r.use('/admin', (_req, res, next) => {
    check(
      res.locals.actor.role === 'admin',
      403,
      'FORBIDDEN',
      'Chỉ quản trị viên được truy cập.',
    );
    next();
  });
  r.get('/admin/statistics', async (_req, res) => {
    res.json({ data: await receivedByMonth(db) });
  });
  r.get('/admin/listings', async (req, res) => {
    const q = pageQuery
      .extend({
        status: z
          .enum([
            'DRAFT',
            'PENDING_REVIEW',
            'PUBLISHED',
            'REJECTED',
            'HIDDEN',
            'EXPIRED',
          ])
          .optional(),
        q: z.string().trim().max(100).optional(),
      })
      .parse(req.query);
    const where = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { OR: [
        { title: { contains: q.q, mode: 'insensitive' as const } },
        { address: { contains: q.q, mode: 'insensitive' as const } },
        { room: { code: { contains: q.q, mode: 'insensitive' as const } } },
        { room: { property: { owner: { fullName: { contains: q.q, mode: 'insensitive' as const } } } } },
      ] } : {}),
    };
    const [data, total] = await Promise.all([
      db.roomListing.findMany({
        where,
        ...paging(q),
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        include: {
          room: {
            select: {
              code: true,
              maxOccupants: true,
              property: { select: { name: true, ownerId: true, owner: { select: { fullName: true, username: true } } } },
            },
          },
        },
      }),
      db.roomListing.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.get('/admin/listings/:id', async (req, res) => {
    const data = await db.roomListing.findUnique({
      where: { id: id.parse(req.params.id) },
      select: { id: true, status: true, version: true },
    });
    check(data, 404, 'NOT_FOUND', 'Không tìm thấy tin.');
    res.json({ data });
  });
  r.get('/admin/listings/:id/history', async (req, res) => {
    const listingId = id.parse(req.params.id);
    const q = pageQuery.parse(req.query);
    const listing = await db.roomListing.findUnique({ where: { id: listingId }, select: { id: true } });
    check(listing, 404, 'NOT_FOUND', 'Không tìm thấy tin.');
    const where = { listingId };
    const [data, total] = await Promise.all([
      db.listingDecision.findMany({
        where,
        ...paging(q),
        orderBy: [{ version: 'desc' }, { id: 'asc' }],
        select: {
          id: true, status: true, reason: true, version: true, createdAt: true,
          actor: { select: { id: true, fullName: true, username: true } },
        },
      }),
      db.listingDecision.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.post('/admin/listings/:id/decision', async (req, res) => {
    const listingId = id.parse(req.params.id),
      body = decisionBody.parse(req.body);
    const data = await db.$transaction(async (tx) => {
      const listing = await tx.roomListing.findUnique({
        where: { id: listingId },
        include: { room: { select: { property: { select: { ownerId: true } } } } },
      });
      check(listing, 404, 'NOT_FOUND', 'Không tìm thấy tin.');
      await lockRoom(tx, listing.roomId);
      if (body.status === 'PUBLISHED') {
        await tx.roomListing.updateMany({
          where: {
            roomId: listing.roomId,
            status: 'PUBLISHED',
            expiresAt: { lte: new Date() },
          },
          data: { status: 'EXPIRED', version: { increment: 1 } },
        });
        const owner = await tx.user.findUniqueOrThrow({
          where: { id: listing.room.property.ownerId },
          include: { landlordProfile: true },
        });
        check(
          !owner.disabled && owner.landlordProfile?.status === 'APPROVED',
          409,
          'LANDLORD_NOT_APPROVED',
          'Chủ trọ chưa đủ điều kiện.',
        );
        const room = await tx.room.findUniqueOrThrow({
          where: { id: listing.roomId },
        });
        check(
          room.status === 'vacant',
          409,
          'ROOM_UNAVAILABLE',
          'Phòng không còn trống.',
        );
      }
      const changed = await tx.roomListing.updateMany({
        where: {
          id: listingId,
          version: body.version,
          status: body.status === 'HIDDEN' ? 'PUBLISHED' : 'PENDING_REVIEW',
        },
        data: {
          status: body.status,
          decisionNote: body.reason,
          version: { increment: 1 },
          ...(body.status === 'PUBLISHED'
            ? {
                publishedAt: new Date(),
                expiresAt: new Date(Date.now() + 30 * 86400000),
              }
            : {}),
        },
      });
      check(
        changed.count === 1,
        409,
        'STALE_VERSION',
        'Tin đã thay đổi hoặc đã được xử lý.',
      );
      const snapshot = {
        id: listing.id,
        roomId: listing.roomId,
        title: listing.title,
        description: listing.description,
        price: listing.price,
        address: listing.address,
        area: listing.area,
        images: listing.images,
        amenities: listing.amenities,
        version: listing.version,
      };
      await tx.listingDecision.create({
        data: {
          listingId,
          actorId: res.locals.actor.id,
          version: body.version,
          status: body.status,
          reason: body.reason,
          snapshot: JSON.parse(JSON.stringify(snapshot)),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: res.locals.actor.id,
          action: `listing.${body.status}`,
          entityType: 'RoomListing',
          entityId: listingId,
          details: { version: body.version, reason: body.reason },
        },
      });
      await notify(tx, {
        userId: listing.room.property.ownerId,
        eventKey: `listing:${listingId}:${body.version}`,
        type: 'listing',
        title: listingDecisionTitles[body.status],
        body: body.reason,
        route: '/landlord-listings',
      });
      return tx.roomListing.findUniqueOrThrow({ where: { id: listingId } });
    });
    res.json({ data });
  });
  r.get('/admin/landlords', async (req, res) => {
    const q = pageQuery.extend({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(), q: z.string().trim().max(100).optional() }).parse(req.query);
    const where = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { user: { OR: [ { fullName: { contains: q.q, mode: 'insensitive' as const } }, { username: { contains: q.q, mode: 'insensitive' as const } }, { phone: { contains: q.q } } ] } } : {}),
    };
    const [data, total] = await Promise.all([
      db.landlordProfile.findMany({
        ...paging(q),
        where,
        orderBy: [{ updatedAt: 'desc' }, { userId: 'asc' }],
        include: { user: { select: { id: true, username: true, fullName: true, phone: true, email: true, disabled: true, createdAt: true } } },
      }),
      db.landlordProfile.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.post('/admin/landlords/:id/status', async (req, res) => {
    const userId = id.parse(req.params.id);
    const body = z
      .object({
        status: z.enum(['APPROVED', 'REJECTED', 'SUSPENDED']),
        reason: z.string().trim().min(3).max(2000),
        version: z.number().int().positive(),
      })
      .strict()
      .parse(req.body);
    check(
      userId !== res.locals.actor.id,
      409,
      'SELF_REVIEW',
      'Không tự xét duyệt hồ sơ.',
    );
    const data = await db.$transaction(async (tx) => {
      const from =
        body.status === 'SUSPENDED'
          ? (['APPROVED'] as const)
          : body.status === 'REJECTED'
            ? (['PENDING'] as const)
            : (['PENDING', 'SUSPENDED', 'REJECTED'] as const);
      const changed = await tx.landlordProfile.updateMany({
        where: { userId, version: body.version, status: { in: [...from] } },
        data: {
          status: body.status,
          statusReason: body.reason,
          version: { increment: 1 },
        },
      });
      check(changed.count === 1, 409, 'CONFLICT', 'Hồ sơ đã thay đổi.');
      if (body.status === 'APPROVED')
        await tx.user.update({ where: { id: userId }, data: { role: 'host' } });
      if (body.status !== 'SUSPENDED')
        await tx.hostApplication.updateMany({
          where: { userId, status: 'pending' },
          data: {
            status: body.status === 'APPROVED' ? 'approved' : 'rejected',
            decisionNote: body.reason,
            reviewedAt: new Date(),
            reviewedById: res.locals.actor.id,
          },
        });
      await notify(tx, {
        userId,
        eventKey: `landlord:${userId}:${body.version}`,
        type: 'host_application',
        title: 'Hồ sơ chủ trọ đã được cập nhật',
        body: body.reason,
        route: '/account',
      });
      await tx.auditLog.create({
        data: {
          actorId: res.locals.actor.id,
          action: `landlord.${body.status}`,
          entityType: 'LandlordProfile',
          entityId: userId,
          details: { reason: body.reason },
        },
      });
      return tx.landlordProfile.findUniqueOrThrow({ where: { userId } });
    });
    res.json({ data });
  });
  r.get('/admin/audit-logs', async (req, res) => {
    const q = pageQuery.extend({ entityId: id.optional(), action: z.string().trim().max(100).optional(), entityType: z.string().trim().max(100).optional(), q: z.string().trim().max(100).optional() }).parse(req.query);
    const where = {
      entityId: q.entityId,
      action: q.action ? { contains: q.action, mode: 'insensitive' as const } : undefined,
      entityType: q.entityType ? { contains: q.entityType, mode: 'insensitive' as const } : undefined,
      ...(q.q ? { OR: [
        { action: { contains: q.q, mode: 'insensitive' as const } },
        { entityType: { contains: q.q, mode: 'insensitive' as const } },
        ...(id.safeParse(q.q).success ? [{ entityId: q.q }] : []),
        { actor: { fullName: { contains: q.q, mode: 'insensitive' as const } } },
        { actor: { username: { contains: q.q, mode: 'insensitive' as const } } },
      ] } : {}),
    };
    const [data, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        ...paging(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: { actor: { select: { id: true, username: true, fullName: true } } },
      }),
      db.auditLog.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.get('/admin/statistics/overview', async (_req, res) => {
    const [users, landlords, tenants, properties, rooms, occupiedRooms, activeContracts, invoices, pendingListings, openReports, revenue] = await Promise.all([
      db.user.count(),
      db.landlordProfile.count({ where: { status: 'APPROVED' } }),
      db.tenant.count(),
      db.property.count(),
      db.room.count(),
      db.room.count({ where: { status: 'occupied' } }),
      db.contract.count({ where: { active: true } }),
      db.invoice.count(),
      db.roomListing.count({ where: { status: 'PENDING_REVIEW' } }),
      db.violationReport.count({ where: { status: { in: ['pending', 'investigating'] } } }),
      receivedByMonth(db),
    ]);
    res.json({ data: { users, landlords, tenants, properties, rooms, occupiedRooms, activeContracts, invoices, pendingListings, openReports, revenue } });
  });
  r.get('/admin/dashboard', async (_req, res) => {
    const [
      users,
      landlords,
      pendingLandlords,
      tenants,
      properties,
      rooms,
      occupiedRooms,
      activeContracts,
      publishedListings,
      pendingListings,
      openReports,
    ] = await Promise.all([
      db.user.count(),
      db.landlordProfile.count({ where: { status: 'APPROVED' } }),
      db.landlordProfile.count({ where: { status: 'PENDING' } }),
      db.tenant.count(),
      db.property.count(),
      db.room.count(),
      db.room.count({ where: { status: 'occupied' } }),
      db.contract.count({ where: { active: true } }),
      db.roomListing.count({ where: publishedListingScope() }),
      db.roomListing.count({ where: { status: 'PENDING_REVIEW' } }),
      db.violationReport.count({
        where: { status: { in: ['pending', 'investigating'] } },
      }),
    ]);
    res.json({
      data: {
        users,
        landlords,
        pendingLandlords,
        tenants,
        properties,
        rooms,
        occupiedRooms,
        activeContracts,
        publishedListings,
        pendingListings,
        openReports,
      },
    });
  });
  return r;
}
