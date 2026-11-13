import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Actor } from "../middlewares/auth";
import { check } from "../utils/errors";
import { contractBody, invoiceBody } from "../validators";
import { lockRoom, ownedRoom } from "./access";
import { invalidateRoomListings, marketplaceEnabled, requireApprovedLandlord } from './marketplace';
export const transactionOptions = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
};
function defaultInvoiceDueDate(period: string) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, 5));
}
// Call after locking the room. Keep other residents, including unlinked legacy occupants.
export async function releaseResident(tx: Prisma.TransactionClient, roomId: string, tenantId: string) {
  await tx.tenancy.updateMany({ where: { roomId, tenantId, endedAt: null }, data: { endedAt: new Date() } });
  const remaining = await tx.tenancy.count({ where: { roomId, endedAt: null } });
  const room = await tx.room.findUniqueOrThrow({ where: { id: roomId }, select: { currentOccupantsCount: true } });
  const count = Math.max(remaining, room.currentOccupantsCount - 1);
  await tx.room.update({ where: { id: roomId }, data: {
    currentOccupantsCount: count, status: count ? 'occupied' : 'vacant', listed: false,
  } });
}
export async function createContract(
  db: PrismaClient,
  actor: Actor,
  input: z.infer<typeof contractBody>,
) {
  return db.$transaction(async (tx) => {
    if (marketplaceEnabled()) await requireApprovedLandlord(tx, actor);
    await lockRoom(tx, input.roomId);
    const room = await ownedRoom(tx, actor, input.roomId);
    await invalidateRoomListings(tx, room.id);
    const existingTenancy = await tx.tenancy.findFirst({ where: { roomId: room.id, tenantId: input.tenantId, endedAt: null } });
    check(["vacant", "reserved"].includes(room.status) || (room.status === 'occupied' && existingTenancy));
    // An accepted inquiry is the consent/ownership bridge for a new tenant.
    const tenant = await tx.tenant.findFirst({
      where: {
        id: input.tenantId,
        OR: [
          { user: null, landlordLinks: { some: { ownerId: actor.id, archivedAt: null } } },
          {
            contracts: { some: { room: { property: { ownerId: actor.id } } } },
          },
          { tenancies: { some: { roomId: room.id, endedAt: null } } },
          {
            user: {
              inquiries: { some: { roomId: room.id, status: "accepted" } },
            },
          },
        ],
      },
    });
    check(
      tenant,
      404,
      "NOT_FOUND",
      "Eligible tenant not found. Accept their inquiry first.",
    );
    if (room.status === "reserved") {
      const reservation = await tx.inquiry.findFirst({
        where: {
          roomId: room.id,
          status: "accepted",
          user: { tenantId: tenant.id },
        },
      });
      check(
        reservation,
        409,
        "CONFLICT",
        "Room is reserved for another tenant.",
      );
    }
    const contract = await tx.contract.create({
      data: {
        ...input,
        // Deposit collection is paused. Keep the legacy column at zero for compatibility.
        deposit: "0",
        startDate: new Date(input.startDate),
        endDate: input.endDate ? new Date(input.endDate) : null,
      },
    });
    if (existingTenancy) {
      await tx.tenancy.update({ where: { id: existingTenancy.id }, data: { startedAt: contract.startDate } });
    } else {
      await tx.tenancy.create({ data: { roomId: room.id, tenantId: tenant.id, startedAt: contract.startDate } });
    }
    const occupants = await tx.tenancy.count({ where: { roomId: room.id, endedAt: null } });
    await tx.room.update({
      where: { id: room.id },
      data: { status: "occupied", listed: false, currentOccupantsCount: Math.max(room.currentOccupantsCount, occupants) },
    });
    return contract;
  }, transactionOptions);
}
export async function endContract(
  db: PrismaClient,
  actor: Actor,
  contractId: string,
  endDate: string,
) {
  return db.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id: contractId, room: { property: { ownerId: actor.id } } },
    });
    check(
      actor.role === "host" && contract,
      404,
      "NOT_FOUND",
      "Contract not found.",
    );
    await lockRoom(tx, contract.roomId);
    check(
      contract.active &&
        endDate > contract.startDate.toISOString().slice(0, 10),
      409,
      "CONFLICT",
      "Contract is closed or end date is invalid.",
    );
    const changed = await tx.contract.updateMany({
      where: { id: contractId, active: true },
      data: { active: false, endDate: new Date(endDate) },
    });
    check(changed.count === 1);
    await tx.rentalRequest.updateMany({ where: { contractId, status: "pending" }, data: { status: "cancelled" } });
    await releaseResident(tx, contract.roomId, contract.tenantId);
    await tx.inquiry.updateMany({
      where: {
        roomId: contract.roomId,
        status: "accepted",
        user: { tenantId: contract.tenantId },
      },
      data: { status: "cancelled" },
    });
    return tx.contract.findUniqueOrThrow({ where: { id: contractId } });
  }, transactionOptions);
}
export function invoiceTotal(i: {
  rent: Prisma.Decimal;
  electricityNew: Prisma.Decimal;
  electricityOld: Prisma.Decimal;
  electricityRate: Prisma.Decimal;
  waterNew: Prisma.Decimal;
  waterOld: Prisma.Decimal;
  waterRate: Prisma.Decimal;
  other: Prisma.Decimal;
}) {
  return i.rent
    .add(i.electricityNew.sub(i.electricityOld).mul(i.electricityRate))
    .add(i.waterNew.sub(i.waterOld).mul(i.waterRate))
    .add(i.other)
    .toFixed(2);
}
export async function createInvoice(
  db: PrismaClient,
  actor: Actor,
  input: z.infer<typeof invoiceBody>,
) {
  return db.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: {
        id: input.contractId,
        room: { property: { ownerId: actor.id } },
      },
      include: { room: true },
    });
    check(
      actor.role === "host" && contract,
      404,
      "NOT_FOUND",
      "Contract not found.",
    );
    await lockRoom(tx, contract.roomId);
    const start = contract.startDate.toISOString().slice(0, 7),
      end = contract.endDate?.toISOString().slice(0, 7);
    check(
      input.period >= start && (!end || input.period <= end),
      409,
      "INVALID_PERIOD",
      "Period must fall within the contract.",
    );
    const invoice = await tx.invoice.create({
      data: {
        ...input,
        dueDate: input.dueDate ? new Date(input.dueDate) : defaultInvoiceDueDate(input.period),
        roomId: contract.roomId,
        tenantId: contract.tenantId,
        rent: contract.monthlyRent,
        electricityRate: contract.room.electricityRate,
        waterRate: contract.room.waterRate,
      },
    });
    return { ...invoice, total: invoiceTotal(invoice) };
  }, transactionOptions);
}
