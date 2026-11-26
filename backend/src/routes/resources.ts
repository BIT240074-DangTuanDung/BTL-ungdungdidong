import { Router } from "express";
import { rateLimit } from 'express-rate-limit';
import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { hostOnly } from "../middlewares/auth";
import { ApiError, check } from "../utils/errors";
import * as v from "../validators";
import {
  lockRoom,
  ownedRoom,
  privateScope,
  tenantScope,
  roomScope,
} from "../services/access";
import {
  createContract,
  endContract,
  createInvoice,
  invoiceTotal,
  transactionOptions,
  releaseResident,
} from "../services/rental";
import { notify } from "../services/notifications";
import { syncRoomDetails } from '../services/room-details';
import { publicRoomScope, publicRoomDtos, listingSource, marketplaceEnabled, requireApprovedLandlord, invalidateRoomListings } from '../services/marketplace';
import { bestPromotionForListing, campaignBillingEnabled, campaignsEnabled, isNewPromotionTenant, promotionSummary, validatePublicPromotion, verifyPromotionAtReservation } from '../services/campaigns';
import { cancelUncommittedReferrals, claimReferral, referralAudit, referralSettlementEnabled, verifyAfterReceipt } from '../services/referrals';
import { hasContractTerms, requireLegacyContract, termsReadable } from '../services/contract-terms';
import { landlordFinance, financeInvoices } from '../services/revenue';
import { createExpense, deleteExpense, expenseCreate, expenseDelete, expenseRepairs, expenseUpdate, listExpenses, updateExpense } from '../services/operating-expenses';
import { createWithReplay } from '../services/request-replay';
import { activationForContracts, contractActivation } from '../services/tenancy-activation';
import { confirmRoomRental, createRentalInvoice, rentalInvoiceContext, roomRentalBilling } from '../services/room-rentals';
const todayStart = () => { const value = new Date(); value.setUTCHours(0, 0, 0, 0); return value; };
const contractAcknowledged = "contract.acknowledged";
const contractRelations = {
  room: { select: { code: true, property: { select: { id: true, name: true, address: true } } } },
  tenant: { select: { fullName: true } },
} satisfies Prisma.ContractInclude;

async function contractsWithReceipt<T extends { id: string; tenantId: string }>(db: PrismaClient, rows: T[]) {
  if (!rows.length) return [];
  const entries = await db.auditLog.findMany({
    where: { entityType: "Contract", action: contractAcknowledged, entityId: { in: rows.map(row => row.id) } },
    orderBy: { createdAt: "asc" },
    select: { entityId: true, createdAt: true, actor: { select: { tenantId: true } } },
  });
  const receiptByContract = new Map<string, Date>();
  const tenantByContract = new Map(rows.map(row => [row.id, row.tenantId]));
  for (const entry of entries) {
    if (entry.actor.tenantId === tenantByContract.get(entry.entityId) && !receiptByContract.has(entry.entityId)) {
      receiptByContract.set(entry.entityId, entry.createdAt);
    }
  }
  return rows.map(row => ({ ...row, acknowledgedAt: receiptByContract.get(row.id) ?? null }));
}
// These two fields were added with empty defaults. Older databases can still serve reads.
async function readPropertyFields<T>(read: (select: Prisma.PropertySelect) => Promise<T>): Promise<T> {
  const select: Prisma.PropertySelect = { id: true, name: true, address: true, registeredRoomCount: true, description: true, amenities: true };
  for (;;) {
    try {
      return await read(select);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2022') throw error;
      const column = String(error.meta?.column ?? '').replace(/"/g, '').split('.');
      const field = column.pop();
      if (column.pop() !== 'Property' || (field !== 'description' && field !== 'amenities') || !select[field]) throw error;
      delete select[field];
    }
  }
}
function propertyWithDefaults<T extends object>(row: T) {
  return { description: '', amenities: [], ...row };
}
export function resourceRoutes(db: PrismaClient) {
  const r = Router();
  const referralAttempts = rateLimit({
    windowMs: 15 * 60_000, limit: 10,
    skip: req => req.body?.referralCode === undefined,
    keyGenerator: (_req, res) => res.locals.actor.id,
    message: { error: { code: 'REFERRAL_LIMIT', message: 'Bạn đã thử nhiều mã giới thiệu. Hãy thử lại sau.' } },
  });
  r.use(['/rental-requests'], (req, res, next) => {
    if (marketplaceEnabled() && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.status(405).json({ error: { code: 'OFFLINE_CONTRACTS', message: 'Hợp đồng được xử lý trực tiếp với chủ trọ.' } });
      return;
    }
    next();
  });
  r.get("/properties", async (req, res) => {
    const q = v.pageQuery.parse(req.query),
      a = res.locals.actor;
    const where: Prisma.PropertyWhereInput =
      a.role === "host"
        ? { ownerId: a.id }
        : { rooms: { some: publicRoomScope() } };
    res.json({
      data: (await readPropertyFields(select => db.property.findMany({
        where,
        ...v.paging(q),
        orderBy: { id: "asc" },
        select,
      }))).map(propertyWithDefaults),
    });
  });
  r.post(["/properties", "/properties/replay"], hostOnly, async (req, res) => {
    const actor = res.locals.actor;
    const key = req.get('Idempotency-Key');
    check(!/\/replay\/?$/i.test(req.path) || key, 400, 'INVALID_REQUEST_KEY', 'Cần mã thao tác để lưu khu trọ.');
    if (marketplaceEnabled()) await requireApprovedLandlord(db, actor);
    const input = v.propertyBody.parse(req.body);
    const property = { ...input, ownerId: actor.id };
    if (key !== undefined) {
      const { data, replayed } = await createWithReplay(db, {
        actorId: actor.id, operation: 'property.create', key, body: input,
        authorize: async tx => { if (marketplaceEnabled()) await requireApprovedLandlord(tx, actor); },
        write: tx => tx.property.create({ data: property }),
        read: (tx, id) => tx.property.findFirst({ where: { id, ownerId: actor.id } }),
      });
      res.setHeader('Idempotency-Replayed', String(replayed));
      res.status(201).json({ data });
      return;
    }
    res.status(201).json({ data: await db.property.create({ data: property }) });
  });
  r.get("/properties/:id", async (req, res) => {
    const id = v.id.parse(req.params.id),
      a = res.locals.actor;
    const data = await readPropertyFields(select => db.property.findFirst({
      where: {
        id,
        ...(a.role === "host"
          ? { ownerId: a.id }
          : { rooms: { some: publicRoomScope() } }),
      },
      select,
    }));
    check(data, 404, "NOT_FOUND", "Property not found.");
    res.json({ data: propertyWithDefaults(data) });
  });
  r.patch("/properties/:id", hostOnly, async (req, res) => {
    const id = v.id.parse(req.params.id),
      input = v.propertyBody
        .partial()
        .strict()
        .refine((x) => Object.keys(x).length > 0)
        .parse(req.body);
    const property = await db.$transaction(async tx => {
      if (marketplaceEnabled()) await requireApprovedLandlord(tx, res.locals.actor);
      const [existing] = await tx.$queryRaw<{ address: string }[]>`SELECT address FROM "Property" WHERE id = ${id}::uuid AND "ownerId" = ${res.locals.actor.id}::uuid FOR UPDATE`;
      check(existing, 404, "NOT_FOUND", "Property not found.");
      const updated = await tx.property.update({ where: { id }, data: input });
      if (input.address !== undefined && input.address !== existing.address) {
        const rooms = await tx.room.findMany({ where: { propertyId: id }, select: { id: true }, orderBy: { id: 'asc' } });
        for (const room of rooms) { await lockRoom(tx, room.id); await invalidateRoomListings(tx, room.id); }
      }
      return updated;
    });
    res.json({ data: property });
  });
  r.get("/rooms", async (req, res) => {
    const q = v.roomQuery.parse(req.query);
    check(
      !q.minPrice ||
        !q.maxPrice ||
        new Prisma.Decimal(q.minPrice).lte(q.maxPrice),
      400,
      "VALIDATION_ERROR",
      "Invalid price range.",
    );
    const where: Prisma.RoomWhereInput = {
      ...roomScope(res.locals.actor),
      propertyId: q.propertyId,
      type: q.type,
      ...(q.q
        ? {
            AND: [{ OR: [
              { code: { contains: q.q, mode: "insensitive" } },
              { description: { contains: q.q, mode: "insensitive" } },
            ] }],
          }
        : {}),
      price: { gte: q.minPrice, lte: q.maxPrice },
    };
    const data = await db.room.findMany({
        where,
        ...v.paging(q),
        orderBy: { id: "asc" },
      });
    res.json({ data: res.locals.actor.role === 'host' ? data : await publicRoomDtos(db, data) });
  });
  r.get("/rooms/:id", async (req, res) => {
    const a = res.locals.actor,
      id = v.id.parse(req.params.id);
    const data = await db.room.findFirst({
      where: {
        id,
        OR: [
          roomScope(a),
          ...(a.role === "tenant" && a.tenantId
            ? [{ contracts: { some: { tenantId: a.tenantId } } }]
            : []),
        ],
      },
    });
    check(data, 404, "NOT_FOUND", "Room not found.");
    if (a.role === 'host') { res.json({ data }); return; }
    const [visible] = await publicRoomDtos(db, [data]);
    if (visible) { res.json({ data: visible }); return; }
    const [contract, tenancy] = a.tenantId ? await Promise.all([
      db.contract.findFirst({ where: { roomId: id, tenantId: a.tenantId }, select: { id: true } }),
      db.tenancy.findFirst({ where: { roomId: id, tenantId: a.tenantId, endedAt: null }, select: { id: true } }),
    ]) : [null, null];
    check(contract || tenancy, 404, 'NOT_FOUND', 'Không tìm thấy phòng.');
    res.json({ data: { ...data, listed: false, moderationNote: undefined } });
  });
  r.post("/rooms", hostOnly, async (req, res) => {
    if (marketplaceEnabled()) await requireApprovedLandlord(db, res.locals.actor);
    const input = v.roomBody.parse(req.body);
    check(!input.images.some(uri=>uri.startsWith('/api/media/')),400,'INVALID_IMAGE','Hãy thêm ảnh sau khi tạo phòng.');
    const data = await db.$transaction(async tx => {
      const property = await tx.property.findFirst({
        where: { id: input.propertyId, ownerId: res.locals.actor.id },
        select: { id: true },
      });
      check(property, 404, "NOT_FOUND", "Không tìm thấy khu trọ thuộc tài khoản của bạn.");

      // Registration properties carry the account-wide room cap. Locking this row
      // serializes concurrent creates so parallel requests cannot exceed the cap.
      const limitProperty = await tx.property.findFirst({
        where: { ownerId: res.locals.actor.id, registeredRoomCount: { gt: 0 } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, registeredRoomCount: true },
      });
      if (limitProperty) {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "Property" WHERE id = ${limitProperty.id}::uuid FOR UPDATE`);
        const existingRooms = await tx.room.count({ where: { property: { ownerId: res.locals.actor.id } } });
        check(existingRooms < limitProperty.registeredRoomCount, 409, 'ROOM_LIMIT_REACHED', `Đã đạt giới hạn ${limitProperty.registeredRoomCount} phòng đã đăng ký.`);
      }
      if (marketplaceEnabled()) await requireApprovedLandlord(tx, res.locals.actor);
      const room = await tx.room.create({ data: { ...input, deposit: "0", listed: false } }).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const fields = error.meta?.target;
          if (Array.isArray(fields) && fields.includes('propertyId') && fields.includes('code')) {
            throw new ApiError(409, 'ROOM_CODE_TAKEN', 'Tên hoặc mã phòng đã có trong khu trọ này.');
          }
        }
        throw error;
      });
      if (marketplaceEnabled()) await syncRoomDetails(tx, room);
      return room;
    });
    res.status(201).json({ data });
  });
  r.patch("/rooms/:id", hostOnly, async (req, res) => {
    const id = v.id.parse(req.params.id),
      input = v.roomPatch.parse(req.body),
      a = res.locals.actor;
    const data = await db.$transaction(async (tx) => {
      if (marketplaceEnabled()) await requireApprovedLandlord(tx, a);
      await lockRoom(tx, id);
      const room = await ownedRoom(tx, a, id);
      check(input.listed !== true, 409, 'REVIEW_REQUIRED', 'Hãy tạo tin và gửi Admin duyệt trước khi xuất bản.');
      await invalidateRoomListings(tx, id);
      check(
        !input.maxOccupants || input.maxOccupants >= room.currentOccupantsCount,
      );
      check(!input.images?.some(uri=>uri.startsWith('/api/media/') && !room.images.includes(uri)),400,'INVALID_IMAGE','Ảnh không thuộc phòng này.');
      const updated = await tx.room.update({ where: { id }, data: { ...input, ...(input.deposit !== undefined ? { deposit: "0" } : {}) } });
      if (marketplaceEnabled() && (input.images || input.amenities)) await syncRoomDetails(tx, updated);
      return updated;
    }, transactionOptions);
    res.json({ data });
  });
  r.patch("/rooms/:id/status", hostOnly, async (req, res) => {
    const id = v.id.parse(req.params.id),
      { status } = z
        .object({ status: z.enum(["vacant", "maintenance"]), listed: z.boolean().optional() })
        .strict()
        .parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockRoom(tx, id);
      const room = await ownedRoom(tx, res.locals.actor, id);
      await invalidateRoomListings(tx, id);
      check(
        ["vacant", "maintenance"].includes(room.status),
        409,
        "CONFLICT",
        "End contract or resolve reservation first.",
      );
      return tx.room.update({
        where: { id },
        data: { status, listed: false },
      });
    }, transactionOptions);
    res.json({ data });
  });
  r.patch("/rooms/:id/occupants", hostOnly, async (req, res) => {
    const id = v.id.parse(req.params.id);
    const { count } = z.object({ count: z.number().int().min(1).max(100) }).strict().parse(req.body);
    const data = await db.$transaction(async (tx) => {
      await lockRoom(tx, id);
      const room = await ownedRoom(tx, res.locals.actor, id);
      check(room.status === "occupied", 409, "CONFLICT", "Chỉ phòng đang thuê mới cập nhật được số người đang ở.");
      check(count <= room.maxOccupants, 400, "VALIDATION_ERROR", "Số người ở vượt quá sức chứa của phòng.");
      check(count >= await tx.tenancy.count({ where: { roomId: id, endedAt: null } }), 409, "CONFLICT", "Số người ở phải bao gồm những người đã được xác nhận.");
      return tx.room.update({ where: { id }, data: { currentOccupantsCount: count } });
    }, transactionOptions);
    res.json({ data });
  });
  r.delete("/rooms/:id", hostOnly, async (req, res) => {
    const id = v.id.parse(req.params.id);
    await db.$transaction(async (tx) => {
      await lockRoom(tx, id);
      const room = await ownedRoom(tx, res.locals.actor, id);
      check(room.status === "vacant");
      await tx.room.delete({ where: { id } });
    }, transactionOptions);
    res.status(204).end();
  });

  r.get("/viewings", async (req, res) => {
    const q = v.pageQuery.parse(req.query);
    const actor = res.locals.actor;
    check(actor.role !== "admin", 403, "FORBIDDEN", "Viewing access is not available for admins.");
    const where: Prisma.ViewingWhereInput = actor.role === "host"
      ? { room: { property: { ownerId: actor.id } } }
      : { userId: actor.id };
    const data = await db.viewing.findMany({
      where,
      ...v.paging(q),
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      include: { user: { select: { fullName: true, phone: true } }, room: { select: { code: true } }, listing: { select: { title: true } } },
    });
    res.json({ data: data.map(({ user, ...item }) => ({ ...item, name: user.fullName, phone: user.phone })) });
  });
  r.post("/viewings", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" || actor.role === "viewer", 403, "FORBIDDEN", "Tenant or viewer account required.");
    const input = z.object({
      roomId: v.id,
      listingId: v.id.optional(),
      scheduledAt: z.string().datetime({ offset: true }),
      note: z.string().max(2000).default(""),
    }).strict().parse(req.body);
    const scheduledAt = new Date(input.scheduledAt);
    check(scheduledAt.getTime() > Date.now(), 400, "INVALID_DATE", "Viewing time must be in the future.");
    const data = await db.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      const room = await tx.room.findFirst({ where: { id: input.roomId, ...publicRoomScope() }, include: { property: { select: { ownerId: true } } } });
      check(room, 409, "CONFLICT", "Room is not available for viewing.");
      const existing = await tx.viewing.findFirst({
        where: { roomId: input.roomId, userId: actor.id, status: { in: ["pending", "confirmed"] } },
      });
      check(!existing, 409, "CONFLICT", "An active viewing already exists for this room.");
      const viewing = await tx.viewing.create({
        data: { roomId: input.roomId, listingId: await listingSource(tx, input.roomId, input.listingId), userId: actor.id, scheduledAt, note: input.note },
        include: { user: { select: { fullName: true, phone: true } } },
      });
      await notify(tx, { userId: room.property.ownerId, eventKey: `viewing:${viewing.id}:created`, type: "viewing", title: "Có lịch xem phòng mới", body: `Khách thuê đã đặt lịch xem phòng ${room.code}.`, route: "/viewings" });
      return viewing;
    }, transactionOptions);
    const { user, ...item } = data;
    res.status(201).json({ data: { ...item, name: user.fullName, phone: user.phone } });
  });
  r.patch("/viewings/:id/status", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role !== "admin", 403, "FORBIDDEN", "Viewing access is not available for admins.");
    const id = v.id.parse(req.params.id);
    const { status } = z.object({ status: z.enum(["confirmed", "completed", "cancelled"]) }).strict().parse(req.body);
    const data = await db.$transaction(async (tx) => {
      const item = await tx.viewing.findFirst({
        where: {
          id,
          ...(actor.role === "host" ? { room: { property: { ownerId: actor.id } } } : { userId: actor.id }),
        },
        include: { room: { include: { property: { select: { ownerId: true } } } } },
      });
      check(item, 404, "NOT_FOUND", "Viewing not found.");
      if (status === "cancelled") {
        check(["pending", "confirmed"].includes(item.status), 409, "CONFLICT", "Viewing cannot be cancelled in its current state.");
      } else if (status === "confirmed") {
        check(actor.role === "host", 403, "FORBIDDEN", "Only the room owner can confirm a viewing.");
        check(item.status === "pending", 409, "CONFLICT", "Only a pending viewing can be confirmed.");
      } else {
        check(actor.role === "host", 403, "FORBIDDEN", "Only the room owner can complete a viewing.");
        check(item.status === "confirmed" && item.scheduledAt.getTime() <= Date.now(), 409, "CONFLICT", "A viewing can be completed after its scheduled time.");
      }
      const updated = await tx.viewing.update({
        where: { id },
        data: { status, ...(status === "cancelled" ? { cancelledAt: new Date() } : {}), ...(status === "completed" ? { completedAt: new Date() } : {}) },
        include: { user: { select: { fullName: true, phone: true } } },
      });
      await notify(tx, { userId: item.userId, eventKey: `viewing:${id}:${status}`, type: "viewing", title: "Lịch xem phòng được cập nhật", body: `Lịch xem phòng ${item.room.code} hiện ở trạng thái ${status}.`, route: "/viewings" });
      return updated;
    }, transactionOptions);
    const { user, ...item } = data;
    res.json({ data: { ...item, name: user.fullName, phone: user.phone } });
  });

  r.get("/tenants", hostOnly, async (req, res) => {
    const q = v.pageQuery.parse(req.query),
      ownerId = res.locals.actor.id;
    const tenants = await db.tenant.findMany({
      where: tenantScope(ownerId), ...v.paging(q), orderBy: { id: 'asc' },
      select: {
        id: true, fullName: true, phone: true, idNumber: true,
        landlordLinks: { where: { ownerId, archivedAt: null }, select: { note: true } },
        tenancies: {
          where: { room: { property: { ownerId } } },
          orderBy: [{ endedAt: { sort: 'desc', nulls: 'first' } }, { startedAt: 'desc' }, { id: 'asc' }],
          take: 1,
          select: { startedAt: true, endedAt: true, room: { select: {
            id: true, code: true, property: { select: { name: true } },
            tenancies: { where: { endedAt: null }, select: { tenant: { select: { id: true, fullName: true } } },
              orderBy: { startedAt: 'asc' } },
          } } },
        },
      },
    });
    res.json({ data: tenants.map(({ landlordLinks, tenancies, ...person }) => {
      const stay = tenancies[0];
      return { ...person, note: landlordLinks[0]?.note ?? '', stay: stay ? {
        roomId: stay.room.id, roomCode: stay.room.code, propertyName: stay.room.property.name,
        startedAt: stay.startedAt, endedAt: stay.endedAt,
        roommates: stay.endedAt ? [] : stay.room.tenancies.filter(row => row.tenant.id !== person.id).map(row => row.tenant.fullName),
      } : null };
    }) });
  });
  r.post('/tenants', hostOnly, async (req, res) => {
    const body = z.object({ fullName: v.text, phone: v.phone, idNumber: z.string().trim().max(40).default(''), note: z.string().trim().max(2000).default('') }).strict().parse(req.body);
    const person = await db.$transaction(async tx => {
      if (marketplaceEnabled()) await requireApprovedLandlord(tx, res.locals.actor);
      return tx.tenant.create({ data: { fullName: body.fullName, phone: body.phone, idNumber: body.idNumber || null, landlordLinks: { create: { ownerId: res.locals.actor.id, note: body.note } } }, select: { id: true, fullName: true, phone: true, idNumber: true } });
    });
    res.status(201).json({ data: { ...person, note: body.note } });
  });
  r.patch('/tenants/:id/note', hostOnly, async (req, res) => {
    const tenantId = v.id.parse(req.params.id), ownerId = res.locals.actor.id;
    const { note } = z.object({ note: z.string().trim().max(2000) }).strict().parse(req.body);
    await db.$transaction(async tx => {
      const tenant = await tx.tenant.findFirst({ where: { id: tenantId, ...tenantScope(ownerId) }, select: { id: true } });
      check(tenant, 404, 'NOT_FOUND', 'Không tìm thấy khách thuê.');
      await tx.landlordTenant.upsert({ where: { ownerId_tenantId: { ownerId, tenantId } }, create: { ownerId, tenantId, note }, update: { note, archivedAt: null } });
    });
    res.status(204).end();
  });
  r.get("/contracts", async (req, res) => {
    const q = v.pageQuery.extend({
      status: z.enum(["active", "ended"]).optional(),
      details: z.literal("1").optional(),
    }).parse(req.query);
    const actor = res.locals.actor;
    if (q.details) check(actor.role === "host" || (actor.role === "tenant" && actor.tenantId), 403, "FORBIDDEN", "Bạn không có quyền xem hợp đồng.");
    const where = {
      ...privateScope(actor),
      ...(q.status ? { active: q.status === "active" } : {}),
    };
    if (q.details) {
      const query = { where, ...v.paging(q),
        orderBy: [{ startDate: "desc" }, { id: "asc" }], include: {
          ...contractRelations, ...(campaignBillingEnabled() ? { promotion: { select: promotionSummary } } : {}),
        } } satisfies Prisma.ContractFindManyArgs;
      if (!termsReadable()) {
        const rows = await db.contract.findMany(query);
        res.json({ data: await contractsWithReceipt(db, await activationForContracts(db, rows)) });
        return;
      }
      const rows = await db.contract.findMany({ ...query, include: { ...query.include, versions: {
        ...(actor.role === 'host' ? { where: { ownerId: actor.id } } : {}), orderBy: { number: 'desc' }, take: 1,
        select: { number: true, receipts: { select: { receivedAt: true } } },
      } } });
      const data = await contractsWithReceipt(db, await activationForContracts(db, rows));
      res.json({ data: data.map(({ versions, ...contract }) => {
        const version = versions?.[0];
        return { ...contract, ...(version ? { currentVersion: { number: version.number, receivedAt: version.receipts[0]?.receivedAt ?? null } } : {}) };
      }) });
      return;
    }
    res.json({
      data: await activationForContracts(db, await db.contract.findMany({
        where,
        ...v.paging(q),
        orderBy: { id: "asc" },
        ...(campaignBillingEnabled() ? { include: { promotion: { select: promotionSummary } } } : {}),
      })),
    });
  });
  r.get("/contracts/:id", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "host" || (actor.role === "tenant" && actor.tenantId), 403, "FORBIDDEN", "Bạn không có quyền xem hợp đồng.");
    const data = await db.contract.findFirst({
      where: {
        id: v.id.parse(req.params.id),
        ...privateScope(actor),
      },
      include: { ...contractRelations, ...(campaignBillingEnabled() ? { promotion: { select: promotionSummary } } : {}) },
    });
    check(data, 404, "NOT_FOUND", "Không tìm thấy hợp đồng.");
    const [detail] = await contractsWithReceipt(db, await activationForContracts(db, [data]));
    res.json({ data: { ...detail, termsAvailable: termsReadable(), versioned: await hasContractTerms(db, data.id) } });
  });
  r.get("/contracts/:id/acknowledgment", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" && actor.tenantId, 403, "TENANT_REQUIRED", "Chỉ người thuê được xác nhận hợp đồng.");
    const id = v.id.parse(req.params.id);
    const contract = await db.contract.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true } });
    check(contract, 404, "NOT_FOUND", "Không tìm thấy hợp đồng.");
    const entry = await db.auditLog.findFirst({
      where: { actorId: actor.id, entityType: "Contract", entityId: id, action: contractAcknowledged },
      orderBy: { createdAt: "asc" }, select: { createdAt: true },
    });
    res.json({ data: { acknowledgedAt: entry?.createdAt ?? null } });
  });
  r.post("/contracts/:id/acknowledgment", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" && actor.tenantId, 403, "TENANT_REQUIRED", "Chỉ người thuê được xác nhận hợp đồng.");
    const id = v.id.parse(req.params.id);
    const where = { id, tenantId: actor.tenantId };
    const data = await db.$transaction(async tx => {
      const reference = await tx.contract.findFirst({ where, select: { roomId: true } });
      check(reference, 404, "NOT_FOUND", "Không tìm thấy hợp đồng.");
      await lockRoom(tx, reference.roomId);
      const contract = await tx.contract.findFirst({
        where, select: { active: true, room: { select: { code: true, property: { select: { ownerId: true } } } } },
      });
      check(contract, 404, "NOT_FOUND", "Không tìm thấy hợp đồng.");
      await requireLegacyContract(tx, id);
      const event = { actorId: actor.id, entityType: "Contract", entityId: id, action: contractAcknowledged };
      const existing = await tx.auditLog.findFirst({ where: event, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
      if (existing) return { acknowledgedAt: existing.createdAt };
      check(contract.active, 409, "CONTRACT_ENDED", "Hợp đồng đã kết thúc.");
      const saved = await tx.auditLog.create({ data: event, select: { createdAt: true } });
      await tx.notification.upsert({
        where: { userId_eventKey: { userId: contract.room.property.ownerId, eventKey: `contract:${id}:acknowledged` } },
        create: {
          userId: contract.room.property.ownerId, eventKey: `contract:${id}:acknowledged`,
          type: "contract", title: "Người thuê đã nhận hợp đồng",
          body: `Người thuê đã xác nhận nhận hợp đồng phòng ${contract.room.code}.`, route: "/contracts",
        },
        update: {},
      });
      return { acknowledgedAt: saved.createdAt };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    res.json({ data });
  });
  r.post("/contracts", hostOnly, async (req, res) => {
    const data = await createContract(
          db,
          res.locals.actor,
          v.contractBody.parse(req.body),
        );
    const tenant = await db.tenant.findUnique({ where: { id: data.tenantId }, select: { user: { select: { id: true } } } });
    if (tenant?.user) await notify(db, { userId: tenant.user.id, eventKey: `contract:${data.id}:created`, type: "contract", title: "Hợp đồng thuê đã được lập", body: `Hợp đồng cho phòng ${data.roomId} đã được tạo.`, route: "/contracts" });
    res.status(201).json({ data });
  });
  r.get("/rental-requests", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "host" || actor.role === "tenant", 403, "FORBIDDEN", "Rental request access is not available for this role.");
    const q = v.pageQuery.parse(req.query);
    const data = await db.rentalRequest.findMany({
      where: actor.role === "host" ? { contract: { room: { property: { ownerId: actor.id } } } } : { tenantId: actor.tenantId ?? "00000000-0000-0000-0000-000000000000" },
      ...v.paging(q), orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      include: { contract: { select: { id: true, roomId: true, active: true, endDate: true, room: { select: { code: true } } } }, tenant: { select: { fullName: true } } },
    });
    res.json({ data });
  });
  r.post("/rental-requests", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" && actor.tenantId, 403, "FORBIDDEN", "Tenant account required.");
    const input = z.object({ contractId: v.id, type: z.enum(["renewal", "move_out"]), requestedEndDate: v.date, reason: z.string().trim().max(2000).default("") }).strict().parse(req.body);
    const requestedDate = new Date(input.requestedEndDate + "T00:00:00.000Z");
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    check(requestedDate >= today, 400, "INVALID_DATE", "Requested contract date cannot be in the past.");
    const data = await db.$transaction(async tx => {
      const found = await tx.contract.findFirst({ where: { id: input.contractId, tenantId: actor.tenantId! }, select: { roomId: true } });
      check(found, 404, "NOT_FOUND", "Contract not found.");
      await lockRoom(tx, found.roomId);
      const contract = await tx.contract.findFirst({ where: { id: input.contractId, tenantId: actor.tenantId!, active: true }, include: { room: { include: { property: { select: { ownerId: true } } } } } });
      check(contract, 404, "NOT_FOUND", "Active contract not found.");
      await requireLegacyContract(tx, contract.id);
      const currentEnd = contract.endDate?.toISOString().slice(0, 10);
      check(input.requestedEndDate > contract.startDate.toISOString().slice(0, 10), 400, "INVALID_DATE", "Requested date must be after the contract start.");
      if (input.type === "renewal") check(!currentEnd || input.requestedEndDate > currentEnd, 400, "INVALID_DATE", "A renewal date must extend the current contract.");
      const pending = await tx.rentalRequest.findFirst({ where: { contractId: contract.id, status: "pending" } });
      check(!pending, 409, "REQUEST_PENDING", "There is already a pending request for this contract.");
      const request = await tx.rentalRequest.create({ data: { ...input, tenantId: actor.tenantId! } });
      await notify(tx, { userId: contract.room.property.ownerId, eventKey: `rental-request:${request.id}:created`, type: "rental_request", title: "Yêu cầu hợp đồng mới", body: input.type === "renewal" ? `Người thuê xin gia hạn tới ${input.requestedEndDate}.` : `Người thuê xin kết thúc hợp đồng ngày ${input.requestedEndDate}.`, route: "/contracts" });
      return request;
    }, transactionOptions);
    res.status(201).json({ data });
  });
  r.patch("/rental-requests/:id", async (req, res) => {
    const actor = res.locals.actor;
    const id = v.id.parse(req.params.id);
    const { status, decisionNote } = z.object({ status: z.enum(["accepted", "rejected", "cancelled"]), decisionNote: z.string().trim().max(2000).default("") }).strict().parse(req.body);
    check(actor.role === "host" || (actor.role === "tenant" && status === "cancelled"), 403, "FORBIDDEN", "Action not allowed.");
    const data = await db.$transaction(async tx => {
      const item = await tx.rentalRequest.findFirst({ where: { id, ...(actor.role === "host" ? { contract: { room: { property: { ownerId: actor.id } } } } : { tenantId: actor.tenantId ?? "00000000-0000-0000-0000-000000000000" }) }, include: { contract: { include: { room: { include: { property: { select: { ownerId: true } } } } } }, tenant: { select: { user: { select: { id: true } } } } } });
      check(item, 404, "NOT_FOUND", "Rental request not found.");
      check(item.status === "pending", 409, "CONFLICT", "Only a pending request can be changed.");
      if (status === "cancelled") return tx.rentalRequest.update({ where: { id }, data: { status } });
      await lockRoom(tx, item.contract.roomId);
      if (status === "accepted") {
        await requireLegacyContract(tx, item.contractId);
        if (item.type === "renewal") check(item.requestedEndDate.getTime() > todayStart().getTime(), 409, "REQUEST_EXPIRED", "The requested renewal date has passed. Ask the tenant to submit a new date.");
        const current = await tx.contract.findUniqueOrThrow({ where: { id: item.contractId } });
        check(current.active, 409, "CONFLICT", "The contract is already closed.");
        const immediateMoveOut = item.type === "move_out" && item.requestedEndDate.getTime() <= todayStart().getTime();
        await tx.contract.update({ where: { id: current.id }, data: { endDate: item.requestedEndDate, ...(immediateMoveOut ? { active: false } : {}) } });
        if (current.endDate?.getTime() !== item.requestedEndDate.getTime()) {
          await tx.contractAmendment.create({ data: { contractId: current.id, actorId: actor.id, previousEndDate: current.endDate, newEndDate: item.requestedEndDate, reason: item.reason || (item.type === "renewal" ? "Gia hạn theo yêu cầu người thuê" : "Kết thúc theo yêu cầu người thuê") } });
        }
        if (immediateMoveOut) await releaseResident(tx, item.contract.roomId, item.tenantId);
      }
      const updated = await tx.rentalRequest.update({ where: { id }, data: { status, decisionNote, reviewedById: actor.id, reviewedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: `rental_request.${status}`, entityType: "RentalRequest", entityId: id, details: { type: item.type, contractId: item.contractId } } });
      if (item.tenant.user) await notify(tx, { userId: item.tenant.user.id, eventKey: `rental-request:${id}:${status}`, type: "rental_request", title: "Yêu cầu hợp đồng được cập nhật", body: decisionNote || (status === "accepted" ? `Ngày kết thúc hợp đồng: ${item.requestedEndDate.toISOString().slice(0, 10)}.` : "Yêu cầu chưa được chấp nhận."), route: "/contracts" });
      return updated;
    }, transactionOptions);
    res.json({ data });
  });
  r.post("/contracts/:id/end", hostOnly, async (req, res) => {
    const { endDate, reason } = z.object({
      endDate: v.date,
      reason: z.string().trim().min(3, "Nhập lý do kết thúc hợp đồng.").max(2000),
    }).strict().parse(req.body);
    res.json({
      data: await endContract(
        db,
        res.locals.actor,
        v.id.parse(req.params.id),
        endDate,
        reason,
      ),
    });
  });
  const financeFilters = {
    month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).optional(),
    year: z.string().regex(/^[1-9]\d{3}$/).optional(),
    propertyId: v.id.optional(), roomId: v.id.optional(),
  };
  const singleFinancePeriod = ({ month, year }: { month?: string; year?: string }) => !!month !== !!year;
  async function checkFinanceScope(ownerId: string, scope: { propertyId?: string; roomId?: string }) {
    if (scope.roomId) {
      check(await db.room.findFirst({ where: { id: scope.roomId, property: { id: scope.propertyId, ownerId } }, select: { id: true } }),
        404, 'NOT_FOUND', 'Không tìm thấy phòng trong khu trọ bạn quản lý.');
    } else if (scope.propertyId) {
      check(await db.property.findFirst({ where: { id: scope.propertyId, ownerId }, select: { id: true } }),
        404, 'NOT_FOUND', 'Không tìm thấy khu trọ bạn quản lý.');
    }
  }
  r.get('/landlord/finance', hostOnly, async (req, res) => {
    const scope = z.strictObject(financeFilters).refine(singleFinancePeriod, 'Chọn đúng một tháng hoặc năm.').parse(req.query);
    await checkFinanceScope(res.locals.actor.id, scope);
    res.json({ data: await landlordFinance(db, res.locals.actor.id, scope) });
  });
  r.get('/landlord/finance/invoices', hostOnly, async (req, res) => {
    const { view, page, ...scope } = z.strictObject({ ...financeFilters, view: z.enum(['billed', 'received']),
      page: z.coerce.number().int().min(1).max(10000).default(1) }).refine(singleFinancePeriod, 'Chọn đúng một tháng hoặc năm.').parse(req.query);
    await checkFinanceScope(res.locals.actor.id, scope);
    res.json({ data: await financeInvoices(db, res.locals.actor.id, scope, view, page) });
  });
  const expensePage = z.coerce.number().int().min(1).max(10000).default(1);
  r.get('/landlord/finance/expenses', hostOnly, async (req, res) => {
    const { page, ...scope } = z.strictObject({ ...financeFilters, page: expensePage })
      .refine(singleFinancePeriod, 'Chọn đúng một tháng hoặc năm.').parse(req.query);
    await checkFinanceScope(res.locals.actor.id, scope);
    res.json({ data: await listExpenses(db, res.locals.actor.id, scope, page) });
  });
  r.get('/landlord/finance/expense-repairs', hostOnly, async (req, res) => {
    const { roomId, page } = z.strictObject({ roomId: v.id, page: expensePage }).parse(req.query);
    res.json({ data: await expenseRepairs(db, res.locals.actor.id, roomId, page) });
  });
  r.post('/landlord/finance/expenses', hostOnly, async (req, res) => {
    res.status(201).json({ data: await createExpense(db, res.locals.actor.id, expenseCreate.parse(req.body)) });
  });
  r.patch('/landlord/finance/expenses/:id', hostOnly, async (req, res) => {
    res.json({ data: await updateExpense(db, res.locals.actor.id, v.id.parse(req.params.id), expenseUpdate.parse(req.body)) });
  });
  r.delete('/landlord/finance/expenses/:id', hostOnly, async (req, res) => {
    const { version } = expenseDelete.parse(req.body);
    await deleteExpense(db, res.locals.actor.id, v.id.parse(req.params.id), version);
    res.status(204).end();
  });
  r.get("/invoices", async (req, res) => {
    const q = z
      .object({
        ...v.pagination,
        status: z.enum(["paid", "unpaid", "overdue"]).optional(),
      })
      .strict()
      .parse(req.query);
    const data = await db.invoice.findMany({
      where: { ...privateScope(res.locals.actor), status: q.status },
      ...v.paging(q),
      orderBy: { id: "asc" },
      ...(campaignBillingEnabled() ? { include: { promotion: { select: {
        originalRent: true, discountAmount: true, application: { select: { title: true } },
      } } } } : {}),
    });
    res.json({ data: data.map((i) => ({ ...i, total: invoiceTotal(i) })) });
  });
  r.get('/rooms/:id/invoice-context', hostOnly, async (req, res) => {
    const roomId = v.id.parse(req.params.id);
    const room = await db.room.findFirst({
      where: { id: roomId, property: { ownerId: res.locals.actor.id } }, select: { id: true },
    });
    check(room, 404, 'NOT_FOUND', 'Không tìm thấy phòng thuộc khu trọ của bạn.');
    if (roomRentalBilling()) {
      res.json({ data: await rentalInvoiceContext(db, roomId) });
      return;
    }
    const row = await db.contract.findFirst({
      where: { roomId, active: true, room: { property: { ownerId: res.locals.actor.id } } },
      ...(campaignBillingEnabled() ? { include: { promotion: { select: promotionSummary } } } : {}),
    });
    const contract = row ? (await activationForContracts(db, [row]))[0] : null;
    res.json({ data: { contract, activation: contract?.activation ?? contractActivation() } });
  });
  r.post('/rooms/:id/rental', hostOnly, async (req, res) => {
    check(roomRentalBilling(), 404, 'NOT_FOUND', 'Chưa bật hồ sơ thuê phòng.');
    res.json({ data: await confirmRoomRental(db, res.locals.actor, v.id.parse(req.params.id), v.roomRentalBody.parse(req.body)) });
  });
  r.get("/payments", async (req, res) => {
    const q = v.pageQuery.parse(req.query);
    const data = await db.payment.findMany({
      where: { invoice: privateScope(res.locals.actor) },
      ...v.paging(q),
      orderBy: [{ confirmedAt: "desc" }, { id: "asc" }],
      include: {
        invoice: { select: { id: true, roomId: true, tenantId: true, period: true } },
        recordedBy: { select: { fullName: true } },
      },
    });
    res.json({ data });
  });
  r.get("/invoices/:id", async (req, res) => {
    const data = await db.invoice.findFirst({
      where: {
        id: v.id.parse(req.params.id),
        ...privateScope(res.locals.actor),
      },
      ...(campaignBillingEnabled() ? { include: { promotion: { select: {
        originalRent: true, discountAmount: true, application: { select: { title: true } },
      } } } } : {}),
    });
    check(data, 404, "NOT_FOUND", "Invoice not found.");
    res.json({ data: { ...data, total: invoiceTotal(data) } });
  });
  r.get('/invoices/:id/late-payment-reason', async (req, res) => {
    const actor = res.locals.actor, invoiceId = v.id.parse(req.params.id);
    check(actor.role === 'host' || actor.role === 'tenant', 403, 'FORBIDDEN', 'Chỉ chủ trọ hoặc người thuê được xem lý do quá hạn.');
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId, ...privateScope(actor) }, select: { id: true } });
    check(invoice, 404, 'NOT_FOUND', 'Không tìm thấy hóa đơn.');
    res.json({ data: await db.invoiceLatePaymentReason.findUnique({ where: { invoiceId }, include: { reviewer: { select: { fullName: true } } } }) });
  });
  r.get('/invoices/:id/payment-report', async (req, res) => {
    const actor = res.locals.actor, invoiceId = v.id.parse(req.params.id);
    check(actor.role === 'host' || actor.role === 'tenant', 403, 'FORBIDDEN', 'Chỉ chủ trọ hoặc người thuê được xem đối chiếu thanh toán.');
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId, ...privateScope(actor) }, select: { id: true } });
    check(invoice, 404, 'NOT_FOUND', 'Không tìm thấy hóa đơn.');
    const data = await db.payment.findFirst({ where: { invoiceId, ...(actor.role === 'tenant' ? { recordedById: actor.id } : {}) }, orderBy: { createdAt: 'desc' } });
    res.json({ data });
  });
  r.post('/invoices/:id/payment-report', async (req, res) => {
    const actor = res.locals.actor, tenantId = actor.tenantId;
    check(actor.role === 'tenant' && typeof tenantId === 'string', 403, 'TENANT_REQUIRED', 'Chỉ người thuê được báo đã thanh toán.');
    const linkedTenantId = tenantId as string;
    const invoiceId = v.id.parse(req.params.id);
    const input = z.object({ idempotencyKey: z.string().trim().min(8).max(100), note: z.string().trim().max(1000).default('') }).strict().parse(req.body ?? {});
    const data = await db.$transaction(async tx => {
      const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId: linkedTenantId } });
      check(invoice, 404, 'NOT_FOUND', 'Không tìm thấy hóa đơn của bạn.');
      await lockRoom(tx, invoice.roomId);
      const currentInvoice = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId: linkedTenantId } });
      check(currentInvoice, 404, 'NOT_FOUND', 'Không tìm thấy hóa đơn của bạn.');
      check(currentInvoice.status !== 'paid', 409, 'ALREADY_PAID', 'Hóa đơn đã được chủ trọ xác nhận đã thu.');
      const retry = await tx.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (retry) {
        check(retry.invoiceId === invoiceId && retry.recordedById === actor.id, 409, 'IDEMPOTENCY_CONFLICT', 'Mã yêu cầu đã được dùng cho một báo cáo khác.');
        check(retry.status === 'pending', 409, 'PAYMENT_REPORT_REJECTED', 'Báo cáo trước đã bị từ chối. Hãy làm mới trạng thái trước khi gửi lại.');
        return retry;
      }
      const prior = await tx.payment.findFirst({ where: { invoiceId, status: 'pending' } });
      check(!prior, 409, 'PAYMENT_REPORT_PENDING', 'Bạn đã gửi báo cáo thanh toán này và đang chờ chủ trọ xác nhận.');
      const data = await tx.payment.create({ data: {
        invoiceId, recordedById: actor.id, idempotencyKey: input.idempotencyKey,
        amount: invoiceTotal(currentInvoice), method: 'cash', status: 'pending', note: input.note,
      } });
      const owner = await tx.room.findUnique({ where: { id: invoice.roomId }, select: { property: { select: { ownerId: true } } } });
      await notify(tx, { userId: owner!.property.ownerId, eventKey: `payment:${data.id}:reported`, type: 'payment', title: 'Người thuê báo đã trả tiền mặt', body: `Người thuê báo đã trả ${data.amount.toString()}đ cho hóa đơn kỳ ${invoice.period}. Hãy kiểm tra và xác nhận.`, route: '/payments' });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'payment.reported_by_tenant', entityType: 'Payment', entityId: data.id, details: { invoiceId, roomId: invoice.roomId } } });
      return data;
    }, transactionOptions);
    res.status(201).json({ data });
  });
  r.patch('/payments/:id/review', hostOnly, async (req, res) => {
    const actor = res.locals.actor, paymentId = v.id.parse(req.params.id);
    const { status, decisionNote } = z.object({ status: z.enum(['confirmed', 'rejected']), decisionNote: z.string().trim().max(1000).default('') }).strict().parse(req.body ?? {});
    const data = await db.$transaction(async tx => {
      const payment = await tx.payment.findFirst({ where: { id: paymentId, invoice: { room: { property: { ownerId: actor.id } } } }, include: { invoice: { select: { id: true, roomId: true, period: true, status: true } }, recordedBy: { select: { id: true, fullName: true } } } });
      check(payment, 404, 'NOT_FOUND', 'Không tìm thấy báo cáo thanh toán.');
      await lockRoom(tx, payment.invoice.roomId);
      check(payment.status === 'pending', 409, 'CONFLICT', 'Báo cáo này đã được xử lý.');
      const reviewedAt = new Date();
      if (status === 'confirmed') {
        check(payment.invoice.status !== 'paid', 409, 'ALREADY_PAID', 'Hóa đơn đã được thanh toán.');
        const changed = await tx.invoice.updateMany({ where: { id: payment.invoice.id, status: { not: 'paid' } }, data: { status: 'paid', paidAt: reviewedAt } });
        check(changed.count === 1, 409, 'CONFLICT', 'Không thể cập nhật trạng thái hóa đơn.');
      }
      const updated = await tx.payment.update({ where: { id: payment.id, status: 'pending' }, data: { status, confirmedAt: status === 'confirmed' ? reviewedAt : null, ...(decisionNote ? { note: `${payment.note}${payment.note ? '\n' : ''}Phản hồi chủ trọ: ${decisionNote}`.slice(0, 1000) } : {}) } }).catch(error => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
          throw new ApiError(409, 'CONFLICT', 'Báo cáo này đã được xử lý.');
        }
        throw error;
      });
      await notify(tx, { userId: payment.recordedBy.id, eventKey: `payment:${payment.id}:${status}`, type: 'payment', title: status === 'confirmed' ? 'Chủ trọ đã xác nhận thanh toán' : 'Chủ trọ chưa xác nhận thanh toán', body: decisionNote || (status === 'confirmed' ? `Khoản tiền mặt ${payment.amount.toString()}đ cho hóa đơn kỳ ${payment.invoice.period} đã được xác nhận.` : `Báo cáo thanh toán hóa đơn kỳ ${payment.invoice.period} bị từ chối. Hãy liên hệ chủ trọ để đối chiếu.`), route: '/payments' });
      await tx.auditLog.create({ data: { actorId: actor.id, action: `payment.report.${status}`, entityType: 'Payment', entityId: payment.id, details: { invoiceId: payment.invoice.id, decisionNote } } });
      return updated;
    }, transactionOptions);
    if (status === 'confirmed' && referralSettlementEnabled()) await verifyAfterReceipt(db, data.invoiceId, actor.id);
    res.json({ data });
  });
  r.post('/invoices/:id/late-payment-reason', async (req, res) => {
    const actor = res.locals.actor, tenantId = actor.tenantId;
    check(actor.role === 'tenant' && tenantId, 403, 'TENANT_REQUIRED', 'Chỉ người thuê đăng nhập mới được gửi lý do.');
    const invoiceId = v.id.parse(req.params.id), { reason } = z.object({ reason: z.string().trim().min(10).max(1500) }).strict().parse(req.body);
    const data = await db.$transaction(async tx => {
      const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId }, include: { room: { include: { property: { select: { ownerId: true } } } } } });
      check(invoice, 404, 'NOT_FOUND', 'Không tìm thấy hóa đơn.');
      await lockRoom(tx, invoice.roomId);
      check(invoice.status !== 'paid' && invoice.dueDate < todayStart(), 409, 'NOT_LATE', 'Chỉ có thể giải trình hóa đơn chưa thanh toán đã quá hạn.');
      const billingRelationship = roomRentalBilling() || (invoice.contractId && await tx.contract.findFirst({ where: { id: invoice.contractId, roomId: invoice.roomId, tenantId, active: true }, select: { id: true } }));
      const stay = await tx.tenancy.findFirst({ where: { roomId: invoice.roomId, tenantId, endedAt: null }, select: { id: true } });
      check(billingRelationship && stay, 409, 'STAY_ENDED', 'Lưu trú đã kết thúc nên không thể gửi lý do quá hạn.');
      check(!(await tx.invoiceLatePaymentReason.findUnique({ where: { invoiceId } })), 409, 'REASON_EXISTS', 'Đã gửi lý do cho hóa đơn này.');
      const explanation = await tx.invoiceLatePaymentReason.create({ data: { invoiceId, tenantId, reason } });
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { fullName: true } });
      await notify(tx, { userId: invoice.room.property.ownerId, eventKey: `late-payment-reason:${invoiceId}:submitted`, type: 'invoice', title: 'Người thuê đã giải trình hóa đơn', body: `${tenant.fullName} đã gửi lý do quá hạn cho hóa đơn kỳ ${invoice.period}, phòng ${invoice.room.code}. Hãy xem xét lý do.`, route: `/invoice/${invoiceId}` });
      return explanation;
    }, transactionOptions);
    res.status(201).json({ data });
  });
  r.patch('/invoices/:id/late-payment-reason', hostOnly, async (req, res) => {
    const actor = res.locals.actor, invoiceId = v.id.parse(req.params.id);
    const { status, decisionNote } = z.object({ status: z.enum(['accepted', 'rejected']), decisionNote: z.string().trim().max(1000).default('') }).strict().parse(req.body);
    const data = await db.$transaction(async tx => {
      const explanation = await tx.invoiceLatePaymentReason.findFirst({ where: { invoiceId, invoice: { room: { property: { ownerId: actor.id } } } }, include: { invoice: { select: { id: true, roomId: true, period: true, status: true, room: { select: { code: true } } } }, tenant: { select: { fullName: true, user: { select: { id: true } } } } } });
      check(explanation, 404, 'NOT_FOUND', 'Không tìm thấy lý do quá hạn.');
      await lockRoom(tx, explanation.invoice.roomId);
      check(explanation.status === 'pending', 409, 'CONFLICT', 'Lý do này đã được xem xét.');
      const updated = await tx.invoiceLatePaymentReason.update({ where: { id: explanation.id }, data: { status, reviewedById: actor.id, reviewedAt: new Date(), decisionNote } });
      if (explanation.tenant.user) await notify(tx, { userId: explanation.tenant.user.id, eventKey: `late-payment-reason:${invoiceId}:${status}`, type: 'invoice', title: status === 'accepted' ? 'Lý do quá hạn được chấp nhận' : 'Lý do quá hạn bị từ chối', body: decisionNote || (status === 'accepted' ? `Chủ trọ đã chấp nhận lý do cho hóa đơn ${explanation.invoice.period}, phòng ${explanation.invoice.room.code}.` : `Chủ trọ chưa chấp nhận lý do cho hóa đơn ${explanation.invoice.period}, phòng ${explanation.invoice.room.code}.`), route: `/invoice/${invoiceId}` });
      await tx.auditLog.create({ data: { actorId: actor.id, action: `late_payment_reason.${status}`, entityType: 'InvoiceLatePaymentReason', entityId: explanation.id, details: { invoiceId } } });
      return updated;
    }, transactionOptions);
    res.json({ data });
  });
  r.post(["/invoices", "/invoices/retry-safe"], hostOnly, async (req, res) => {
    const data = roomRentalBilling()
      ? await createRentalInvoice(db, res.locals.actor, v.rentalInvoiceBody.parse(req.body))
      : await createInvoice(
          db,
          res.locals.actor,
          v.invoiceBody.parse(req.body),
          /\/retry-safe\/?$/i.test(req.path),
        );
    const tenant = await db.tenant.findUnique({ where: { id: data.tenantId }, select: { user: { select: { id: true } } } });
    if (tenant?.user) await notify(db, { userId: tenant.user.id, eventKey: `invoice:${data.id}:created`, type: "invoice", title: "Hóa đơn mới", body: `Hóa đơn kỳ ${data.period} đã được tạo.`, route: `/invoice/${data.id}` });
    res.status(201).json({ data });
  });
  r.post("/invoices/:id/pay", hostOnly, async (req, res) => {
    const input = z.object({
      method: z.literal("cash"),
      idempotencyKey: z.string().trim().min(8).max(100),
      reference: z.string().trim().max(200).default(""),
      note: z.string().trim().max(1000).default(""),
    }).strict().parse(req.body ?? {});
    const id = v.id.parse(req.params.id);
    const data = await db.$transaction(async (tx) => {
      const prior = await tx.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (prior) {
        check(prior.invoiceId === id, 409, "IDEMPOTENCY_CONFLICT", "Payment key was used for another invoice.");
        const accessible = await tx.invoice.findFirst({ where: { id, ...privateScope(res.locals.actor) } });
        check(accessible, 404, "NOT_FOUND", "Invoice not found.");
        return prior;
      }
      const invoice = await tx.invoice.findFirst({
        where: { id, ...privateScope(res.locals.actor) },
      });
      check(invoice, 404, "NOT_FOUND", "Invoice not found.");
      await lockRoom(tx, invoice.roomId);
      const currentInvoice = await tx.invoice.findFirst({ where: { id, ...privateScope(res.locals.actor) } });
      check(currentInvoice, 404, "NOT_FOUND", "Invoice not found.");
      check(currentInvoice.status !== "paid", 409, "CONFLICT", "Invoice is already paid.");
      const pendingReport = await tx.payment.findFirst({ where: { invoiceId: id, status: "pending" } });
      check(!pendingReport, 409, "PAYMENT_REPORT_PENDING", "Người thuê đã báo thanh toán; hãy xử lý báo cáo trong Lịch sử thanh toán.");
      const confirmedAt = new Date();
      const payment = await tx.payment.create({ data: {
        invoiceId: id,
        recordedById: res.locals.actor.id,
        idempotencyKey: input.idempotencyKey,
        amount: invoiceTotal(currentInvoice),
        method: input.method,
        status: "confirmed",
        reference: input.reference || null,
        note: input.note,
        confirmedAt,
      } });
      const changed = await tx.invoice.updateMany({
        where: { id, status: { not: "paid" } },
        data: { status: "paid", paidAt: confirmedAt },
      });
      check(changed.count === 1, 409, "CONFLICT", "Invoice is already paid.");
      return payment;
    }, transactionOptions);
    if (referralSettlementEnabled()) await verifyAfterReceipt(db, id, res.locals.actor.id);
    res.json({ data });
  });
  r.patch("/invoices/:id/status", hostOnly, async (req, res) => {
    const id = v.id.parse(req.params.id),
      { status } = z
        .object({ status: z.enum(["unpaid", "overdue"]) })
        .strict()
        .parse(req.body);
    const result = await db.invoice.updateMany({
      where: { id, ...privateScope(res.locals.actor), status: { not: "paid" } },
      data: { status },
    });
    check(
      result.count,
      409,
      "CONFLICT",
      "Invoice unavailable or already paid.",
    );
    res.status(204).end();
  });
  r.get("/inquiries", async (req, res) => {
    const q = v.pageQuery.parse(req.query),
      a = res.locals.actor;
    res.json({
      data: await db.inquiry.findMany({
        include: { user: { select: { tenantId: true } }, room: { select: { code: true } }, listing: { select: { title: true } },
          ...(campaignBillingEnabled() ? { promotion: { select: promotionSummary } } : {}),
        },
        where:
          a.role === "host"
            ? { room: { property: { ownerId: a.id } } }
            : { userId: a.id },
        ...v.paging(q),
        orderBy: { id: "asc" },
      }),
    });
  });
  r.post("/inquiries", referralAttempts, async (req, res) => {
    const a = res.locals.actor,
      { promotion, promotionConfirmed, referralCode, ...input } = v.inquiryBody.parse(req.body);
    check(
      a.role === "tenant" || a.role === "viewer",
      403,
      "FORBIDDEN",
      "Tenant or viewer account required.",
    );
    if (promotion || promotionConfirmed) {
      check(a.role === 'tenant' && a.tenantId, 403, 'TENANT_REQUIRED', 'Đăng nhập tài khoản người thuê để chọn ưu đãi.');
      check(!promotion || campaignBillingEnabled(), 409, 'CAMPAIGNS_UNAVAILABLE', 'Ưu đãi đang tạm ngừng. Vui lòng tải lại tin.');
      check(!promotionConfirmed || !referralCode, 409, 'REFERRALS_UNAVAILABLE', 'Chương trình giới thiệu đang tạm ngừng.');
    }
    if (referralCode) {
      check(a.role === 'tenant' && a.tenantId, 403, 'TENANT_REQUIRED', 'Đăng nhập tài khoản người thuê để dùng mã giới thiệu.');
      check(referralSettlementEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Chương trình giới thiệu đang tạm ngừng.');
    }
    const { inquiry, reused } = await db.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      if (promotionConfirmed || promotion || referralCode) {
        const existing = await tx.inquiry.findFirst({
          where: { userId: a.id, roomId: input.roomId, status: { in: ['new', 'contacted', 'accepted'] }, ...(!promotionConfirmed && { OR: [
            ...(promotion ? [{ promotion: { isNot: null } }] : []),
            ...(referralCode ? [{ referral: { is: { status: { not: 'CANCELLED' as const } } } }] : []),
          ] }) },
        });
        if (existing) {
          const priorPromotion = (campaignBillingEnabled() || promotionConfirmed) ? await tx.promotionApplication.findUnique({
            where: { inquiryId: existing.id }, select: { campaignId: true, approvedVersion: true, originalRent: true,
              discountPeriods: true, discountAmount: true },
          }) : null;
          const priorReferral = referralSettlementEnabled() ? await tx.referral.findUnique({
            where: { inquiryId: existing.id }, select: { code: { select: { code: true } } },
          }) : null;
          check(existing.listingId === input.listingId &&
            (promotion ? priorPromotion?.campaignId === promotion.campaignId && priorPromotion.approvedVersion === promotion.approvedVersion &&
              priorPromotion.originalRent.eq(promotion.originalRent) &&
              (!promotionConfirmed || (priorPromotion.discountPeriods === promotion.discountPeriods &&
                promotion.discountAmount && priorPromotion.discountAmount.eq(promotion.discountAmount))) : !priorPromotion) &&
            priorReferral?.code.code === referralCode,
            409, 'INQUIRY_TERMS_CHANGED', 'Bạn đã có yêu cầu với ưu đãi hoặc mã khác cho phòng này.');
          return { inquiry: existing, reused: true };
        }
        if (promotion) check(campaignsEnabled(), 409, 'CAMPAIGNS_UNAVAILABLE', 'Ưu đãi đang tạm ngừng nhận lượt áp dụng mới.');
      }
      const room = await tx.room.findFirst({
        where: { id: input.roomId, ...publicRoomScope() },
        include: { property: { select: { ownerId: true } } },
      });
      check(room, 409, "CONFLICT", "Room is not available.");
      const user = await tx.user.findUniqueOrThrow({ where: { id: a.id } });
      const listingId = await listingSource(tx, input.roomId, input.listingId);
      if (promotionConfirmed && listingId) {
        const { promotion: best } = await bestPromotionForListing(tx, listingId, a.tenantId!);
        check(best ? promotion?.campaignId === best.id && promotion.approvedVersion === best.approvedVersion &&
          best.originalRent.eq(promotion.originalRent) && promotion.discountPeriods === best.discountPeriods &&
          promotion.discountAmount && best.discountAmount?.eq(promotion.discountAmount) : !promotion,
          409, 'PROMOTION_CHANGED', 'Ưu đãi đã thay đổi. Hãy tải lại để xác nhận mức giảm mới.');
      }
      const quote = promotion && listingId && await validatePublicPromotion(tx, { ...promotion, roomId: room.id, listingId });
      check(!promotion || quote, 409, 'PROMOTION_UNAVAILABLE', 'Ưu đãi không còn hiệu lực.');
      check(!promotion || (quote && quote.originalRent.eq(promotion.originalRent)), 409, 'PROMOTION_PRICE_CHANGED', 'Giá thuê đã thay đổi. Vui lòng tải lại ưu đãi.');
      check(!quote || promotionConfirmed || quote.discountPeriods === 1, 409, 'PROMOTION_QUOTE_REQUIRED',
        'Ưu đãi nhiều kỳ cần xác nhận trên phiên bản ứng dụng mới.');
      if (quote && !promotionConfirmed) {
        check(await isNewPromotionTenant(tx, a.tenantId!, quote.ownerId), 409, 'PROMOTION_TENANT_NOT_ELIGIBLE',
          'Ưu đãi này chỉ dành cho người thuê mới của chủ trọ.');
      }
      const referral = referralCode ? await claimReferral(tx, { code: referralCode, tenantId: a.tenantId!,
        roomId: room.id, propertyId: room.propertyId, ownerId: room.property.ownerId }) : null;
      const inquiry = await tx.inquiry.create({
        data: {
          ...input,
          listingId,
          userId: a.id,
          name: input.name ?? user.fullName,
          phone: input.phone ?? user.phone,
        },
      });
      if (promotion && quote) await tx.promotionApplication.create({
        data: { campaignId: promotion.campaignId, approvedVersion: promotion.approvedVersion, inquiryId: inquiry.id, title: quote.title,
          originalRent: quote.originalRent, discountAmount: quote.discountAmount, discountPeriods: quote.discountPeriods,
          conditionsSnapshot: quote.conditions },
      });
      if (referral) {
        const created = await tx.referral.create({ data: { ...referral, inquiryId: inquiry.id } });
        await referralAudit(tx, a.id, 'recorded', 'Referral', created.id, { inquiryId: inquiry.id, programId: referral.programId });
      }
      await notify(tx, { userId: room.property.ownerId, eventKey: `inquiry:${inquiry.id}:created`, type: "inquiry", title: "Yêu cầu thuê mới", body: `${inquiry.name} (${inquiry.phone}) muốn thuê phòng ${room.code} và hẹn lịch xem.`, route: "/requests" });
      return { inquiry, reused: false };
    }, (promotion || promotionConfirmed || referralCode) ? { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted } : transactionOptions);
    res.status(reused ? 200 : 201).json({ data: inquiry });
  });
  r.patch("/inquiries/:id/status", async (req, res) => {
    const a = res.locals.actor,
      id = v.id.parse(req.params.id);
    const { status } = z
      .object({
        status: z.enum(["contacted", "accepted", "rejected", "cancelled"]),
      })
      .strict()
      .parse(req.body);
    const data = await db.$transaction(async (tx) => {
      const item = await tx.inquiry.findFirst({
        where: {
          id,
          ...(a.role === "host"
            ? { room: { property: { ownerId: a.id } } }
            : { userId: a.id }),
        },
      });
      check(item, 404, "NOT_FOUND", "Inquiry not found.");
      check(
        a.role === "host" ? status !== "cancelled" : status === "cancelled",
        403,
        "FORBIDDEN",
        "Action not allowed.",
      );
      if (status === 'accepted' && marketplaceEnabled()) await requireApprovedLandlord(tx, a);
      await lockRoom(tx, item.roomId);
      const current = await tx.inquiry.findUniqueOrThrow({ where: { id } });
      check(
        ["new", "contacted"].includes(current.status) ||
          (current.status === "accepted" && status === "cancelled"),
      );
      if (status === "accepted") {
        const room = await ownedRoom(tx, a, item.roomId);
        if (current.listingId) await listingSource(tx, room.id, current.listingId);
        await verifyPromotionAtReservation(tx, current);
        await invalidateRoomListings(tx, room.id);
        check(room.status === "vacant");
        await tx.room.update({
          where: { id: room.id },
          data: { status: "reserved", listed: false },
        });
        const competing = { roomId: room.id, id: { not: id }, status: { in: ['new','contacted'] } } satisfies Prisma.InquiryWhereInput;
        await cancelUncommittedReferrals(tx, a.id, competing, 'Phòng đã được giữ cho yêu cầu khác.');
        await tx.inquiry.updateMany({ where: competing, data: { status: "rejected" } });
      }
      if (current.status === "accepted" && status === "cancelled") {
        const room = await tx.room.findUniqueOrThrow({
          where: { id: item.roomId },
        });
        check(
          room.status === "reserved",
          409,
          "CONFLICT",
          "Phòng đã được xác nhận cho thuê hoặc không còn giữ chỗ.",
        );
        await tx.room.update({
          where: { id: room.id },
          data: { status: "vacant", listed: false },
        });
      }
      if (status === 'cancelled' || status === 'rejected') {
        await cancelUncommittedReferrals(tx, a.id, { id }, 'Yêu cầu thuê đã đóng trước khi lập hợp đồng.');
      }
      const updated = await tx.inquiry.update({ where: { id }, data: { status } });
      if (item.userId) await notify(tx, { userId: item.userId, eventKey: `inquiry:${id}:${status}`, type: "inquiry", title: "Yêu cầu thuê được cập nhật", body: `Yêu cầu cho phòng ${item.roomId} hiện ở trạng thái ${status}.`, route: "/requests" });
      return updated;
    }, transactionOptions);
    res.json({ data });
  });
  r.get("/repairs", async (req, res) => {
    const q = v.pageQuery.parse(req.query);
    res.json({
      data: await db.repairRequest.findMany({
        where: privateScope(res.locals.actor),
        ...v.paging(q),
        orderBy: { id: "asc" },
      }),
    });
  });
  r.post("/repairs", async (req, res) => {
    const a = res.locals.actor,
      input = v.repairBody.parse(req.body);
    check(
      a.role === "tenant" && a.tenantId,
      403,
      "FORBIDDEN",
      "Tenant account required.",
    );
    const tenantId = a.tenantId;
    const data = await db.$transaction(async (tx) => {
      await lockRoom(tx, input.roomId);
      const contract = roomRentalBilling() ? null : await tx.contract.findFirst({
        where: { roomId: input.roomId, tenantId, active: true },
        include: { room: { include: { property: { select: { ownerId: true } } } } },
      });
      const occupiedRoom = (await tx.tenancy.findFirst({
        where: { roomId: input.roomId, tenantId, endedAt: null, startedAt: { lte: new Date() } },
        include: { room: { include: { property: { select: { ownerId: true } } } } },
      }))?.room ?? contract?.room;
      check(occupiedRoom, 404, "ROOM_MEMBERSHIP_REQUIRED", "Bạn cần đang ở phòng này để gửi yêu cầu sửa chữa.");
      const repair = await tx.repairRequest.create({
        data: { ...input, tenantId },
      });
      await notify(tx, { userId: occupiedRoom.property.ownerId, eventKey: `repair:${repair.id}:created`, type: "repair", title: "Báo sửa chữa mới", body: `Người thuê gửi yêu cầu sửa chữa phòng ${occupiedRoom.code}.`, route: "/repairs" });
      return repair;
    }, transactionOptions);
    res.status(201).json({ data });
  });
  r.patch("/repairs/:id/status", async (req, res) => {
    const a = res.locals.actor,
      id = v.id.parse(req.params.id);
    const { status } = z
      .object({ status: z.enum(["in_progress", "completed", "cancelled"]) })
      .strict()
      .parse(req.body);
    check(
      a.role === "host" || status === "cancelled",
      403,
      "FORBIDDEN",
      "Action not allowed.",
    );
    const allowed =
      status === "in_progress"
        ? ["pending"]
        : status === "completed"
          ? ["in_progress"]
          : ["pending"];
    const repair = await db.repairRequest.findFirst({ where: { id, ...privateScope(a) }, include: { tenant: { include: { user: { select: { id: true } } } } } });
    check(repair, 404, "NOT_FOUND", "Repair request not found.");
    const result = await db.repairRequest.updateMany({
      where: {
        id,
        ...privateScope(a),
        status: { in: allowed as ("pending" | "in_progress")[] },
      },
      data: { status },
    });
    check(
      result.count,
      409,
      "CONFLICT",
      "Repair unavailable or invalid transition.",
    );
    if (repair.tenant.user) await notify(db, { userId: repair.tenant.user.id, eventKey: `repair:${id}:${status}`, type: "repair", title: "Yêu cầu sửa chữa được cập nhật", body: `Trạng thái yêu cầu sửa chữa: ${status}.`, route: "/repairs" });
    res.status(204).end();
  });
  r.get("/favorites", async (req, res) => {
    const q = v.pageQuery.parse(req.query);
    res.json({
      data: await db.favorite.findMany({
        where: {
          userId: res.locals.actor.id,
          room: publicRoomScope(),
        },
        include: { room: true },
        ...v.paging(q),
        orderBy: { id: "asc" },
      }),
    });
  });
  r.get("/notifications", async (req, res) => {
    const q = v.pageQuery.parse(req.query);
    const userId = res.locals.actor.id;
    const visible = { userId, ...(roomRentalBilling() ? { NOT: { OR: [
      { type: 'contract' }, { route: { startsWith: '/contract' } }, { eventKey: { startsWith: 'rental-request:' } },
    ] } } : {}) } satisfies Prisma.NotificationWhereInput;
    const [data, unread] = await Promise.all([
      db.notification.findMany({ where: visible, ...v.paging(q), orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
      db.notification.count({ where: { ...visible, readAt: null } }),
    ]);
    res.json({ data, unread });
  });
  r.patch("/notifications/read-all", async (_req, res) => {
    await db.notification.updateMany({ where: { userId: res.locals.actor.id, readAt: null }, data: { readAt: new Date() } });
    res.status(204).end();
  });
  r.patch("/notifications/:id/read", async (req, res) => {
    const id = v.id.parse(req.params.id);
    const result = await db.notification.updateMany({ where: { id, userId: res.locals.actor.id, readAt: null }, data: { readAt: new Date() } });
    check(result.count, 404, "NOT_FOUND", "Notification not found.");
    res.status(204).end();
  });
  r.put("/favorites/:id", async (req, res) => {
    const roomId = v.id.parse(req.params.id),
      userId = res.locals.actor.id;
    const room = await db.room.findFirst({
      where: { id: roomId, ...publicRoomScope() },
    });
    check(room, 404, "NOT_FOUND", "Listed room not found.");
    res.json({
      data: await db.favorite.upsert({
        where: { userId_roomId: { userId, roomId } },
        create: { userId, roomId },
        update: {},
      }),
    });
  });
  r.delete("/favorites/:id", async (req, res) => {
    await db.favorite.deleteMany({
      where: { roomId: v.id.parse(req.params.id), userId: res.locals.actor.id },
    });
    res.status(204).end();
  });
  return r;
}
