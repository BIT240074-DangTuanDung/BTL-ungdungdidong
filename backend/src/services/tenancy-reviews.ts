import { Prisma, type PrismaClient } from '@prisma/client';
import { businessDay, contractDay } from './contract-terms';
import { check } from '../utils/errors';

export const reviewContent = { rating: true, comment: true } as const;
export const legacyReviewFields = {
  ...reviewContent, id: true, contractId: true, roomId: true, tenantId: true,
  hiddenAt: true, moderationReason: true, createdAt: true, updatedAt: true,
} as const;

export async function tenancyReviewSchema(db: PrismaClient | Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT to_regclass('public."Review_tenancyId_key"') IS NOT NULL AS ready
  `;
  return row?.ready === true;
}

export const tenancyReviewsAvailable = (db: PrismaClient) =>
  process.env.TENANCY_REVIEWS_ENABLED === 'true' ? tenancyReviewSchema(db) : false;

export async function reviewStay(tx: Prisma.TransactionClient, roomId: string, tenantId: string, now: Date) {
  const stay = await tx.tenancy.findFirst({
    where: { roomId, tenantId, startedAt: { lte: now }, endedAt: null },
    select: { id: true, startedAt: true },
  });
  check(stay, 404, 'ROOM_MEMBERSHIP_REQUIRED', 'Bạn cần đang lưu trú tại phòng này để gửi đánh giá.');
  return stay;
}

export function existingStayReview(tx: Prisma.TransactionClient, roomId: string, tenantId: string,
  stay: { id: string; startedAt: Date; endedAt?: Date | null }, now: Date) {
  // Legacy reviews retain their original links. A reviewed contract that
  // overlaps the stay counts once even when the old row has no tenancy ID.
  return tx.review.findFirst({
    where: { roomId, tenantId, OR: [
      { tenancyId: stay.id },
      { tenancyId: null, contract: {
        startDate: { lte: new Date(businessDay(stay.endedAt ?? now)) },
        OR: [{ endDate: null }, { endDate: { gte: new Date(businessDay(stay.startedAt)) } }],
      } },
    ] },
    select: reviewContent,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
}

export function linkedReviewContract(tx: Prisma.TransactionClient, roomId: string, tenantId: string, now: Date) {
  const today = new Date(businessDay(now));
  return tx.contract.findFirst({
    where: { roomId, tenantId, active: true, startDate: { lte: today },
      OR: [{ endDate: null }, { endDate: { gte: today } }],
    },
    select: { id: true },
    orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
  });
}

export function staysOverlappingContract(tx: Prisma.TransactionClient,
  contract: { roomId: string; tenantId: string; startDate: Date; endDate: Date | null }, now: Date) {
  const start = new Date(contractDay(contract.startDate) + 'T00:00:00+07:00');
  const end = new Date((contract.endDate ? contractDay(contract.endDate) : businessDay(now)) + 'T00:00:00+07:00');
  end.setUTCDate(end.getUTCDate() + 1);
  return tx.tenancy.findMany({
    where: { roomId: contract.roomId, tenantId: contract.tenantId,
      startedAt: { lt: end, lte: now }, OR: [{ endedAt: null }, { endedAt: { gt: start } }],
    },
    select: { id: true, startedAt: true, endedAt: true },
  });
}
