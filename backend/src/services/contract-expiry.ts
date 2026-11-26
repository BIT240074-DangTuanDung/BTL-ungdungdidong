import type { PrismaClient } from "@prisma/client";
import { lockRoom } from "./access";
import { notify } from "./notifications";
import { releaseResident, transactionOptions } from "./rental";
import { hasContractTerms } from "./contract-terms";

/** Close contracts whose end date has passed, preserving a pending renewal for host review. */
export async function closeExpiredContracts(db: PrismaClient, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const expired = await db.contract.findMany({
    where: {
      active: true,
      endDate: { lte: today },
      rentalRequests: { none: { status: "pending", type: "renewal" } },
    },
    select: { id: true, roomId: true, tenantId: true },
    orderBy: { endDate: "asc" },
    take: 100,
  });

  let closed = 0;
  for (const contract of expired) {
    const changed = await db.$transaction(async (tx) => {
      await lockRoom(tx, contract.roomId);
      if (await hasContractTerms(tx, contract.id)) return false;
      const result = await tx.contract.updateMany({
        where: { id: contract.id, active: true, endDate: { lte: today }, rentalRequests: { none: { status: "pending", type: "renewal" } } },
        data: { active: false },
      });
      if (result.count !== 1) return false;

      await releaseResident(tx, contract.roomId, contract.tenantId);
      await tx.inquiry.updateMany({ where: { roomId: contract.roomId, status: "accepted", user: { tenantId: contract.tenantId } }, data: { status: "cancelled" } });
      await tx.rentalRequest.updateMany({ where: { contractId: contract.id, status: "pending" }, data: { status: "cancelled" } });
      const tenant = await tx.tenant.findUnique({ where: { id: contract.tenantId }, select: { user: { select: { id: true } } } });
      if (tenant?.user) await notify(tx, {
        userId: tenant.user.id,
        eventKey: `contract:${contract.id}:expired`,
        type: "contract",
        title: "Hợp đồng đã kết thúc",
        body: "Hợp đồng đã hết hạn. Vui lòng liên hệ chủ trọ nếu cần hỗ trợ.",
        route: "/contracts",
      });
      return true;
    }, transactionOptions);
    if (changed) closed += 1;
  }
  return closed;
}
