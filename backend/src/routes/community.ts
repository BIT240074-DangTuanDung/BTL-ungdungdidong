import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { check } from "../utils/errors";
import { id, pageQuery, paging } from "../validators";
import { notify } from "../services/notifications";
import { publicRoomScope, listingSource } from '../services/marketplace';

export function communityRoutes(db: PrismaClient) {
  const r = Router();
  r.get('/me/reviews/:contractId', async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === 'tenant' && actor.tenantId, 403, 'FORBIDDEN', 'Chỉ người thuê được xem đánh giá của mình.');
    const contractId = id.parse(req.params.contractId);
    const contract = await db.contract.findFirst({ where: { id: contractId, tenantId: actor.tenantId, active: false, endDate: { not: null } } });
    check(contract, 404, 'NOT_FOUND', 'Không tìm thấy hợp đồng đã kết thúc.');
    res.json({ data: await db.review.findFirst({ where: { contractId, tenantId: actor.tenantId }, select: { rating: true, comment: true } }) });
  });
  r.post("/reviews", async (req, res) => {
    const actor = res.locals.actor;
    check(actor.role === "tenant" && actor.tenantId, 403, "FORBIDDEN", "Only tenants can review a rental.");
    const input = z.object({ contractId: id, rating: z.number().int().min(1).max(5), comment: z.string().trim().max(3000).default("") }).strict().parse(req.body);
    const contract = await db.contract.findFirst({ where: { id: input.contractId, tenantId: actor.tenantId, active: false, endDate: { not: null } } });
    check(contract, 409, "REVIEW_NOT_ELIGIBLE", "A review is available after your rental contract has ended.");
    const data = await db.review.create({ data: { ...input, roomId: contract.roomId, tenantId: contract.tenantId } });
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
  r.get("/my-reports", async (req, res) => {
    const q = pageQuery.parse(req.query);
    res.json({ data: await db.violationReport.findMany({ where: { reporterId: res.locals.actor.id }, ...paging(q), orderBy: [{ createdAt: "desc" }, { id: "asc" }] }) });
  });
  return r;
}
