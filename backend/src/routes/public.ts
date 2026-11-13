import { Prisma, PrismaClient } from "@prisma/client";
import { Router } from "express";
import { check } from "../utils/errors";
import * as v from "../validators";
import { publicRoomScope, publicRoomDtos } from '../services/marketplace';

const publicRoom = {
  id: true,
  propertyId: true,
  type: true,
  code: true,
  floor: true,
  area: true,
  price: true,
  electricityRate: true,
  waterRate: true,
  status: true,
  amenities: true,
  description: true,
  listed: true,
  maxOccupants: true,
  currentOccupantsCount: true,
  images: true,
} as const;

export function publicRoutes(db: PrismaClient) {
  const r = Router();

  r.get("/properties", async (req, res) => {
    const q = v.pageQuery.parse(req.query);
    const data = await db.property.findMany({
      where: { rooms: { some: publicRoomScope() } },
      ...v.paging(q),
      orderBy: { id: "asc" },
      select: { id: true, name: true, address: true },
    });
    res.json({ data });
  });

  r.get("/rooms", async (req, res) => {
    const q = v.roomQuery.parse(req.query);
    check(
      !q.minPrice || !q.maxPrice || new Prisma.Decimal(q.minPrice).lte(q.maxPrice),
      400,
      "VALIDATION_ERROR",
      "Invalid price range.",
    );
    const where: Prisma.RoomWhereInput = {
      ...publicRoomScope(),
      propertyId: q.propertyId,
      type: q.type,
      ...(q.q
        ? {
            OR: [
              { code: { contains: q.q, mode: "insensitive" } },
              { description: { contains: q.q, mode: "insensitive" } },
            ],
          }
        : {}),
      price: { gte: q.minPrice, lte: q.maxPrice },
    };
    const data = await db.room.findMany({
      where,
      ...v.paging(q),
      orderBy: { id: "asc" },
      select: publicRoom,
    });
    res.json({ data: await publicRoomDtos(db, data) });
  });

  r.get("/rooms/:id", async (req, res) => {
    const data = await db.room.findFirst({
      where: { id: v.id.parse(req.params.id), ...publicRoomScope() },
      select: publicRoom,
    });
    check(data, 404, "NOT_FOUND", "Room not found.");
    const [visible] = await publicRoomDtos(db, [data]);
    check(visible, 404, 'NOT_FOUND', 'Tin đã ngừng hiển thị.');
    res.json({ data: visible });
  });

  r.get("/rooms/:id/reviews", async (req, res) => {
    const roomId = v.id.parse(req.params.id);
    const room = await db.room.findFirst({ where: { id: roomId, ...publicRoomScope() }, select: { id: true } });
    check(room, 404, "NOT_FOUND", "Room not found.");
    const q = v.pageQuery.parse(req.query);
    const data = await db.review.findMany({ where: { roomId, hiddenAt: null }, ...v.paging(q), orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: { id: true, roomId: true, rating: true, comment: true, createdAt: true } });
    res.json({ data: data.map(review => ({ ...review, tenant: { fullName: 'Người đã thuê phòng' } })) });
  });

  return r;
}
