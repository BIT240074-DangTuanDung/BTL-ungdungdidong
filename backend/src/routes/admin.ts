import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { check } from "../utils/errors";
import { publicUser, lockRoom } from "../services/access";
import { id, pageQuery, paging } from "../validators";
import { notify } from "../services/notifications";
import { invalidateRoomListings } from '../services/marketplace';
import { accountDeletionEnabled, assessAccountDeletion, deleteAccount } from '../services/account-deletion';
import { legacyReviewFields } from '../services/tenancy-reviews';

export function adminRoutes(db: PrismaClient) {
  const r = Router();
  r.use((_req, res, next) => {
    check(res.locals.actor.role === "admin", 403, "FORBIDDEN", "Chỉ quản trị viên được truy cập.");
    next();
  });
  r.get("/users", async (req, res) => {
    const q = pageQuery.extend({
      q: z.string().trim().max(100).optional(),
      role: z.enum(["admin", "host", "tenant", "viewer"]).optional(),
      disabled: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
    }).parse(req.query);
    const where = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.disabled !== undefined ? { disabled: q.disabled } : {}),
      ...(q.q ? { OR: [
        { username: { contains: q.q, mode: "insensitive" as const } },
        { fullName: { contains: q.q, mode: "insensitive" as const } },
        { phone: { contains: q.q } },
      ] } : {}),
    };
    const [data, total] = await Promise.all([
      db.user.findMany({ ...paging(q), where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: publicUser }),
      db.user.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.get("/tenants", async (req, res) => {
    const q = pageQuery.extend({ q: z.string().trim().max(100).optional(), account: z.enum(["linked", "unlinked"]).optional() }).parse(req.query);
    const where = {
      ...(q.account === "linked" ? { user: { isNot: null } } : {}),
      ...(q.account === "unlinked" ? { user: { is: null } } : {}),
      ...(q.q ? { OR: [ { fullName: { contains: q.q, mode: "insensitive" as const } }, { phone: { contains: q.q } }, { idNumber: { contains: q.q, mode: "insensitive" as const } } ] } : {}),
    };
    const [data, total] = await Promise.all([
      db.tenant.findMany({ ...paging(q), where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], include: { user: { select: { id: true, username: true, disabled: true } }, landlordLinks: { where: { archivedAt: null }, select: { owner: { select: { id: true, fullName: true, username: true } } } }, _count: { select: { contracts: true, rentalRequests: true } } } }),
      db.tenant.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  const deletionLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Quá nhiều lần xác nhận xóa. Vui lòng thử lại sau.' } },
  });
  r.get('/users/:id/deletion-check', async (req, res) => {
    check(accountDeletionEnabled(), 404, 'NOT_FOUND', 'Chức năng xóa tài khoản chưa khả dụng.');
    const { account, blockers } = await db.$transaction(tx => assessAccountDeletion(tx, id.parse(req.params.id)));
    res.json({ data: { account, blockers, eligible: blockers.length === 0 } });
  });
  r.delete('/users/:id', deletionLimit, async (req, res) => {
    check(accountDeletionEnabled(), 404, 'NOT_FOUND', 'Chức năng xóa tài khoản chưa khả dụng.');
    const input = z.object({
      password: z.string().min(1).max(128),
      reason: z.string().trim().min(3).max(500),
      confirmation: z.literal('XÓA'),
    }).strict().parse(req.body);
    await deleteAccount(db, res.locals.actor.id, id.parse(req.params.id), input);
    res.json({ data: { deleted: true } });
  });
  r.patch("/users/:id", async (req, res) => {
    const target = id.parse(req.params.id);
    const body = z.object({ disabled: z.boolean(), reason: z.string().trim().min(3).max(2000).optional() }).strict().parse(req.body);
    check(target !== res.locals.actor.id, 409, "SELF_LOCK", "Không thể khóa chính mình.");
    const user = await db.user.findUnique({ where: { id: target } });
    check(user, 404, "NOT_FOUND", "Không tìm thấy tài khoản.");
    check(user.role !== "admin", 409, "ADMIN_PROTECTED", "Không thể khóa tài khoản quản trị.");
    const data = await db.$transaction(async tx => {
      const updated = await tx.user.update({ where: { id: target }, data: { disabled: body.disabled }, select: publicUser });
      if (body.disabled) await tx.authSession.updateMany({
        where: { userId: target, revokedAt: null }, data: { revokedAt: new Date() },
      });
      await tx.auditLog.create({ data: { actorId: res.locals.actor.id, action: body.disabled ? 'user.disabled' : 'user.enabled', entityType: 'User', entityId: target, details: { reason: body.reason ?? 'Không có ghi chú.' } } });
      return updated;
    });
    res.json({ data });
  });
  r.get("/properties", async (req, res) => { res.json({ data: await db.property.findMany({ ...paging(pageQuery.parse(req.query)), orderBy: { id: "asc" } }) }); });
  r.get("/rooms", async (req, res) => {
    const q = pageQuery.extend({
      q: z.string().trim().max(100).optional(),
      status: z.enum(["vacant", "occupied", "reserved", "maintenance"]).optional(),
      ownerId: id.optional(),
    }).parse(req.query);
    const where = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.ownerId ? { property: { ownerId: q.ownerId } } : {}),
      ...(q.q ? { OR: [
        { code: { contains: q.q, mode: "insensitive" as const } },
        { description: { contains: q.q, mode: "insensitive" as const } },
        { property: { name: { contains: q.q, mode: "insensitive" as const } } },
        { property: { owner: { fullName: { contains: q.q, mode: "insensitive" as const } } } },
      ] } : {}),
    };
    const [data, total] = await Promise.all([
      db.room.findMany({ ...paging(q), where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], include: { property: { select: { id: true, name: true, address: true, owner: { select: { id: true, fullName: true, username: true, disabled: true } } } } } }),
      db.room.count({ where }),
    ]);
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.get("/contracts", async (req, res) => { res.json({ data: await db.contract.findMany({ ...paging(pageQuery.parse(req.query)), orderBy: { id: "asc" } }) }); });
  r.get("/invoices", async (req, res) => { res.json({ data: await db.invoice.findMany({ ...paging(pageQuery.parse(req.query)), orderBy: { id: "asc" } }) }); });
  r.get("/reports", async (req, res) => {
    const q = pageQuery.extend({ status: z.enum(["pending", "investigating", "resolved", "dismissed"]).optional(), q: z.string().trim().max(100).optional() }).parse(req.query);
    const where = { ...(q.status ? { status: q.status } : {}), ...(q.q ? { OR: [ { reason: { contains: q.q, mode: "insensitive" as const } }, { room: { code: { contains: q.q, mode: "insensitive" as const } } }, { reporter: { fullName: { contains: q.q, mode: "insensitive" as const } } } ] } : {}) };
    const [data, total] = await Promise.all([
      db.violationReport.findMany({ ...paging(q), where, orderBy: [{ status: "asc" }, { createdAt: "asc" }, { id: "asc" }], include: { reporter: { select: { id: true, username: true, fullName: true } }, room: { select: { id: true, code: true, description: true, property: { select: { name: true, ownerId: true, owner: { select: { fullName: true, username: true } } } } } } } }),
      db.violationReport.count({ where }),
    ]);
    const links = data.length ? await db.auditLog.findMany({ where: { entityType: 'ViolationReport', action: 'report.review',
      entityId: { in: data.map(row => row.id) } }, select: { entityId: true, details: true } }) : [];
    const ids = new Map(links.flatMap(({ entityId, details }) => {
      const review = details && typeof details === 'object' && !Array.isArray(details) ? id.safeParse(details.reviewId) : undefined;
      return review?.success ? [[entityId, review.data] as const] : [];
    }));
    const reviews = ids.size ? await db.review.findMany({ where: { id: { in: [...ids.values()] } },
      select: { id: true, rating: true, comment: true, hiddenAt: true } }) : [];
    const byId = new Map(reviews.map(review => [review.id, review]));
    res.json({ data: data.map(row => ({ ...row, review: byId.get(ids.get(row.id) ?? '') ?? null })),
      pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
  });
  r.patch("/reports/:id", async (req, res) => {
    const reportId = id.parse(req.params.id);
    const body = z.object({ status: z.enum(["investigating", "resolved", "dismissed"]), resolutionNote: z.string().trim().max(2000).default("") }).strict().parse(req.body);
    const item = await db.violationReport.findUnique({ where: { id: reportId } });
    check(item, 404, "NOT_FOUND", "Không tìm thấy báo cáo.");
    const data = await db.$transaction(async tx => {
      const closed = body.status === 'resolved' || body.status === 'dismissed';
      check(!closed || body.resolutionNote.length >= 3, 400, 'REASON_REQUIRED', 'Nhập kết quả xử lý báo cáo.');
      const changed = await tx.violationReport.updateMany({ where: { id: reportId, status: { in: closed ? ['pending', 'investigating'] : ['pending'] } }, data: { ...body, resolvedById: closed ? res.locals.actor.id : null, resolvedAt: closed ? new Date() : null } });
      check(changed.count === 1, 409, 'CONFLICT', 'Báo cáo đã được xử lý. Vui lòng tải lại.');
      const updated = await tx.violationReport.findUniqueOrThrow({ where: { id: reportId } });
      await notify(tx, { userId: item.reporterId, eventKey: `report:${reportId}:${body.status}`, type: "report", title: "Báo cáo được xử lý", body: body.resolutionNote || `Báo cáo hiện ở trạng thái ${body.status}.`, route: "/notifications" });
      await tx.auditLog.create({ data: { actorId: res.locals.actor.id, action: `report.${body.status}`, entityType: "ViolationReport", entityId: reportId, details: { status: body.status } } });
      return updated;
    });
    res.json({ data });
  });
  r.get("/reviews", async (req, res) => { res.json({ data: await db.review.findMany({ ...paging(pageQuery.parse(req.query)), orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: { ...legacyReviewFields, tenant: { select: { fullName: true } }, room: { select: { code: true } } } }) }); });
  r.patch("/reviews/:id", async (req, res) => {
    const reviewId = id.parse(req.params.id);
    const body = z.object({ hidden: z.boolean(), moderationReason: z.string().trim().max(1000).default("") }).strict().parse(req.body);
    const review = await db.review.findUnique({ where: { id: reviewId }, select: { id: true } });
    check(review, 404, "NOT_FOUND", "Không tìm thấy đánh giá.");
    const data = await db.$transaction(async tx => {
      const updated = await tx.review.update({ where: { id: reviewId }, data: { hiddenAt: body.hidden ? new Date() : null, moderationReason: body.hidden ? body.moderationReason : null }, select: legacyReviewFields });
      await tx.auditLog.create({ data: { actorId: res.locals.actor.id, action: body.hidden ? "review.hidden" : "review.restored", entityType: "Review", entityId: reviewId, details: { hidden: body.hidden } } });
      return updated;
    });
    res.json({ data });
  });
  r.patch("/rooms/:id", async (req, res) => {
    const roomId = id.parse(req.params.id);
    const body = z.object({ listed: z.boolean() }).strict().parse(req.body);
    check(!body.listed, 409, 'REVIEW_REQUIRED', 'Hãy duyệt tin đăng qua quy trình kiểm duyệt.');
    const room = await db.$transaction(async tx => {
      await lockRoom(tx, roomId);
      const existing = await tx.room.findUnique({ where: { id: roomId } });
      check(existing, 404, "NOT_FOUND", "Không tìm thấy phòng.");
      await invalidateRoomListings(tx, roomId);
      const updated = await tx.room.update({ where: { id: roomId }, data: body });
      await tx.auditLog.create({ data: { actorId: res.locals.actor.id, action: "room.unlisted", entityType: "Room", entityId: roomId, details: { listed: false } } });
      return updated;
    });
    res.json({ data: room });
  });
  return r;
}
