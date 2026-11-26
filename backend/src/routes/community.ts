import { Router } from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { check } from "../utils/errors";
import { id, pageQuery, paging } from "../validators";
import { notify } from "../services/notifications";
import { publicRoomScope, listingSource } from '../services/marketplace';
import { publicPropertyScope } from '../services/campaigns';
import { lockRoom } from '../services/access';
import { businessDay, contractDay } from '../services/contract-terms';
import { existingStayReview, legacyReviewFields, reviewContent, staysOverlappingContract, tenancyReviewSchema } from '../services/tenancy-reviews';

async function reviewableContract(db: Prisma.TransactionClient, contractId: string, tenantId: string) {
  const contract = await db.contract.findFirst({ where: { id: contractId, tenantId } });
  if (!contract) return null;
  const today = businessDay();
  if (!contract.active) return contract.endDate && contractDay(contract.endDate) <= today ? contract : null;
  if (contractDay(contract.startDate) > today || (contract.endDate && contractDay(contract.endDate) < today)) return null;
  const stay = await db.tenancy.findFirst({ where: { roomId: contract.roomId, tenantId, endedAt: null, startedAt: { lte: new Date() } }, select: { id: true } });
  return stay ? contract : null;
}

export function communityRoutes(db: PrismaClient) {
  const r = Router();
  r.get('/me/reviews/:contractId', async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === 'tenant' && actor.tenantId, 403, 'FORBIDDEN', 'Chỉ người thuê được xem đánh giá của mình.');
    const contractId = id.parse(req.params.contractId);
    const tenantId = actor.tenantId;
    const data = await db.$transaction(async tx => {
      const existing = await tx.review.findFirst({ where: { contractId, tenantId }, select: reviewContent });
      if (existing) return existing;
      const contract = await reviewableContract(tx, contractId, tenantId);
      check(contract, 404, 'NOT_FOUND', 'Hợp đồng chưa đủ điều kiện đánh giá.');
      if (await tenancyReviewSchema(tx)) {
        const now = new Date();
        for (const stay of await staysOverlappingContract(tx, contract, now)) {
          const review = await existingStayReview(tx, contract.roomId, tenantId, stay, now);
          if (review) return review;
        }
      }
      return null;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    res.json({ data });
  });
  r.post("/reviews", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" && actor.tenantId, 403, "FORBIDDEN", "Only tenants can review a rental.");
    const input = z.object({ contractId: id, rating: z.number().int().min(1).max(5), comment: z.string().trim().max(3000).default("") }).strict().parse(req.body);
    const tenantId = actor.tenantId;
    const data = await db.$transaction(async tx => {
      const entry = await tx.contract.findFirst({ where: { id: input.contractId, tenantId }, select: { roomId: true } });
      check(entry, 409, 'REVIEW_NOT_ELIGIBLE', 'Bạn chưa đủ điều kiện đánh giá phòng này.');
      await lockRoom(tx, entry.roomId);
      const contract = await reviewableContract(tx, input.contractId, tenantId);
      check(contract?.roomId === entry.roomId, 409, 'REVIEW_NOT_ELIGIBLE', 'Bạn chưa đủ điều kiện đánh giá phòng này.');
      const existing = await tx.review.findUnique({ where: { contractId: input.contractId }, select: { id: true } });
      check(!existing, 409, 'REVIEW_ALREADY_SUBMITTED', 'Bạn đã gửi đánh giá cho hợp đồng này.');
      let tenancyId: string | undefined;
      if (await tenancyReviewSchema(tx)) {
        const now = new Date();
        const stays = await staysOverlappingContract(tx, contract, now);
        for (const stay of stays) {
          check(!await existingStayReview(tx, entry.roomId, tenantId, stay, now), 409,
            'REVIEW_ALREADY_SUBMITTED', 'Bạn đã gửi đánh giá cho lượt lưu trú này.');
        }
        if (stays.length === 1) tenancyId = stays[0].id;
      }
      return tx.review.create({
        data: { ...input, roomId: entry.roomId, tenantId, ...(tenancyId && { tenancyId }) },
        select: legacyReviewFields,
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    res.status(201).json({ data });
  });
  r.post("/reports", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" || actor.role === "viewer", 403, "FORBIDDEN", "Only tenant or viewer accounts can report a listing.");
    const input = z.object({ roomId: id, listingId: id.optional(), reason: z.string().trim().min(5).max(2000) }).strict().parse(req.body);
    const room = await db.room.findFirst({ where: { id: input.roomId, ...publicRoomScope() }, include: { property: { select: { ownerId: true } } } });
    check(room, 404, "NOT_FOUND", "Listing not found.");
    const existing = await db.violationReport.findFirst({ where: { reporterId: actor.id, roomId: room.id, status: { in: ["pending", "investigating"] } } });
    check(!existing, 409, "REPORT_PENDING", "You already have an open report for this listing.");
    const data = await db.violationReport.create({ data: { reporterId: actor.id, roomId: room.id, listingId: await listingSource(db, room.id, input.listingId), reason: input.reason } });
    const admins = await db.user.findMany({ where: { role: "admin", disabled: false }, select: { id: true } });
    await Promise.all(admins.map(admin => notify(db, {
      userId: admin.id,
      eventKey: `report:${data.id}:created`,
      type: "report",
      title: "Có báo cáo tin đăng mới",
      body: `Tin phòng ${room.code} cần được quản trị viên xem xét.`,
      route: "/admin/moderation",
    })));
    res.status(201).json({ data });
  });
  r.post('/reviews/:id/report', async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === 'tenant' || actor.role === 'viewer', 403, 'FORBIDDEN', 'Chỉ người thuê hoặc người tìm phòng được báo cáo.');
    const reviewId = id.parse(req.params.id);
    const { reason } = z.strictObject({ reason: z.string().trim().min(5).max(2000) }).parse(req.body);
    const data = await db.$transaction(async tx => {
      const review = await tx.review.findFirst({ where: { id: reviewId, hiddenAt: null, room: { property: publicPropertyScope() } },
        select: { roomId: true } });
      check(review, 404, 'NOT_FOUND', 'Đánh giá không còn công khai.');
      await lockRoom(tx, review.roomId);
      const active = await tx.violationReport.findMany({ where: { reporterId: actor.id, roomId: review.roomId, status: { in: ['pending', 'investigating'] } },
        select: { id: true } });
      const previous = active.length && await tx.auditLog.findFirst({ where: { entityType: 'ViolationReport', action: 'report.review',
        entityId: { in: active.map(row => row.id) }, details: { path: ['reviewId'], equals: reviewId } }, select: { id: true } });
      check(!previous, 409, 'REPORT_PENDING', 'Bạn đã có báo cáo đang xử lý cho đánh giá này.');
      const report = await tx.violationReport.create({ data: { reporterId: actor.id, roomId: review.roomId, reason }, select: { id: true } });
      await tx.auditLog.create({ data: { actorId: actor.id, entityType: 'ViolationReport', entityId: report.id,
        action: 'report.review', details: { reviewId } } });
      return report;
    });
    res.status(201).json({ data });
  });
  r.get("/my-reports", async (req, res) => {
    const q = pageQuery.parse(req.query);
    res.json({ data: await db.violationReport.findMany({ where: { reporterId: res.locals.actor.id }, ...paging(q), orderBy: [{ createdAt: "desc" }, { id: "asc" }] }) });
  });
  return r;
}
