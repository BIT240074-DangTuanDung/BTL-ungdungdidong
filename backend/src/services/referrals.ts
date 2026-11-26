import { Prisma, type Referral, type ReferralProgram } from '@prisma/client';
import type { Db } from './access';
import { marketplaceEnabled, publishedListingScope } from './marketplace';
import { check } from '../utils/errors';
import { invoiceTotal } from '../utils/invoice-total';

export const referralSettlementEnabled = () => ['enabled', 'settlement'].includes(process.env.REFERRAL_MODE ?? '');
export const referralsEnabled = () => process.env.REFERRAL_INTAKE_ENABLED === 'true' &&
  process.env.REFERRAL_MODE === 'enabled' && marketplaceEnabled();
export const vietnamDay = (at = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
const decimal = Prisma.Decimal.clone({ precision: 32 });
const invalidCode = 'Mã giới thiệu không hợp lệ hoặc không còn áp dụng cho phòng này.';
const publicFields = { id: true, title: true, conditions: true, rateType: true, rateValue: true, endsAt: true } as const;
const notice = { status: 'APPROVED' as const, approvedVersion: { not: null } };

export function commissionAmount(type: 'FIXED' | 'PERCENT', value: Prisma.Decimal, rent: Prisma.Decimal) {
  const raw = type === 'PERCENT' ? new decimal(rent).mul(value).div(100) : value;
  return Prisma.Decimal.min(raw, rent).floor();
}

export function referralProgramActive(program: ReferralProgram, now = new Date()) {
  return program.status === 'APPROVED' && program.approvedVersion !== null &&
    program.startsAt <= now && now < program.endsAt;
}

export function lockReferralProgram(tx: Prisma.TransactionClient, id: string) {
  return tx.$queryRaw`SELECT id FROM "ReferralProgram" WHERE id = ${id}::uuid FOR UPDATE`;
}

export function lockReferral(tx: Prisma.TransactionClient, id: string) {
  return tx.$queryRaw`SELECT id FROM "Referral" WHERE id = ${id}::uuid FOR UPDATE`;
}

export function lockTenant(tx: Prisma.TransactionClient, id: string) {
  return tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${id}::uuid FOR UPDATE`;
}

export async function referralAudit(tx: Prisma.TransactionClient, actorId: string, action: string,
  entityType: 'Referral' | 'ReferralProgram' | 'ReferralCode', entityId: string, details: Prisma.InputJsonObject) {
  await tx.auditLog.create({ data: { actorId, action: 'referral.' + action, entityType, entityId, details } });
}

function approvedOwner(ownerId: string): Prisma.PropertyWhereInput {
  return { ownerId, owner: { disabled: false, landlordProfile: { status: 'APPROVED' } } };
}

export function eligibleProgramListing(program: Pick<ReferralProgram, 'ownerId' | 'roomId' | 'propertyId'>): Prisma.RoomListingWhereInput {
  return { roomId: program.roomId ?? undefined, AND: [
    publishedListingScope(), { room: { propertyId: program.propertyId, property: approvedOwner(program.ownerId) } },
  ] };
}

export async function publicReferralPrograms(db: Db, roomId: string, propertyId: string, ownerId: string, now: Date) {
  return db.referralProgram.findMany({ where: {
    ...notice, ownerId, propertyId, OR: [{ roomId: null }, { roomId }],
    startsAt: { lte: now }, endsAt: { gt: now },
  }, select: publicFields, orderBy: [{ endsAt: 'asc' }, { id: 'asc' }] });
}

export async function activeReferrer(db: Db, tenantId: string, ownerId: string) {
  const day = new Date(vietnamDay());
  return db.contract.findFirst({ where: {
    tenantId, active: true, startDate: { lte: day },
    OR: [{ endDate: null }, { endDate: { gte: day } }],
    tenant: { user: { is: { role: 'tenant', disabled: false } } },
    room: { property: approvedOwner(ownerId) },
  }, select: { id: true } });
}

type Target = { roomId: string; propertyId: string; ownerId: string };
function matchesTarget(program: ReferralProgram, target: Target) {
  return program.ownerId === target.ownerId && program.propertyId === target.propertyId &&
    (!program.roomId || program.roomId === target.roomId);
}

export async function claimReferral(tx: Prisma.TransactionClient, input: Target & { tenantId: string; code: string }) {
  check(referralsEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Chương trình giới thiệu đang tạm ngừng.');
  const preliminary = await tx.referralCode.findUnique({ where: { code: input.code }, select: { programId: true } });
  check(preliminary, 409, 'REFERRAL_CODE_INVALID', invalidCode);
  await lockTenant(tx, input.tenantId);
  await lockReferralProgram(tx, preliminary.programId);
  const code = await tx.referralCode.findUnique({ where: { code: input.code },
    include: { program: { include: { property: { select: { ownerId: true, owner: {
      select: { disabled: true, landlordProfile: { select: { status: true } } },
    } } } } } } });
  check(code && !code.revokedAt && code.referrerTenantId !== input.tenantId &&
    referralProgramActive(code.program) && matchesTarget(code.program, input) &&
    code.program.property.ownerId === input.ownerId && !code.program.property.owner.disabled &&
    code.program.property.owner.landlordProfile?.status === 'APPROVED' &&
    await activeReferrer(tx, code.referrerTenantId, input.ownerId), 409, 'REFERRAL_CODE_INVALID', invalidCode);
  const oldContract = await tx.contract.findFirst({ where: {
    tenantId: input.tenantId, room: { property: { ownerId: input.ownerId } },
  }, select: { id: true } });
  const existing = await tx.referral.findFirst({ where: {
    ownerId: input.ownerId, referredTenantId: input.tenantId,
    OR: [{ status: { not: 'CANCELLED' } }, { contractId: { not: null } }],
  }, select: { id: true } });
  check(!oldContract && !existing, 409, 'REFERRAL_CODE_INVALID', invalidCode);
  return { codeId: code.id, programId: code.programId, ownerId: input.ownerId, referredTenantId: input.tenantId,
    referrerTenantId: code.referrerTenantId, approvedVersion: code.program.approvedVersion!,
    title: code.program.title, rateType: code.program.rateType, rateValue: code.program.rateValue };
}

export async function cancelUncommittedReferrals(tx: Prisma.TransactionClient, actorId: string,
  inquiryWhere: Prisma.InquiryWhereInput, reason: string) {
  if (!referralSettlementEnabled()) return;
  const rows = await tx.referral.findMany({ where: { status: 'AWAITING_CONTRACT', contractId: null,
    inquiry: inquiryWhere }, select: { id: true } });
  for (const row of rows) {
    const changed = await tx.referral.updateMany({ where: { id: row.id, status: 'AWAITING_CONTRACT', contractId: null },
      data: { status: 'CANCELLED', version: { increment: 1 } } });
    if (changed.count) await referralAudit(tx, actorId, 'cancelled', 'Referral', row.id, { reason });
  }
}

export async function referralToCommit(tx: Prisma.TransactionClient, inquiryId: string, target: Target, actorId: string, tenantId: string) {
  if (!referralsEnabled()) return null;
  const referral = await tx.referral.findUnique({ where: { inquiryId } });
  if (!referral || referral.status !== 'AWAITING_CONTRACT') return null;
  await lockReferralProgram(tx, referral.programId);
  const program = await tx.referralProgram.findUniqueOrThrow({ where: { id: referral.programId } });
  const previous = await tx.contract.findFirst({ where: { tenantId, room: { property: { ownerId: actorId } } }, select: { id: true } });
  if (!matchesTarget(program, target) || referral.referredTenantId !== tenantId || previous ||
      !referralProgramActive(program) || program.approvedVersion !== referral.approvedVersion) {
    await cancelUncommittedReferrals(tx, actorId, { id: inquiryId }, 'Chương trình đã thay đổi hoặc lượt thuê không còn đủ điều kiện.');
    return null;
  }
  return { id: referral.id, endsAt: program.endsAt };
}

export async function verifyReferral(tx: Prisma.TransactionClient, current: Referral, actorId: string, now = new Date()) {
  if (current.status !== 'AWAITING_PAYMENT' || current.reviewRequired || !current.contractId) return current;
  const contract = await tx.contract.findUniqueOrThrow({ where: { id: current.contractId },
    select: { startDate: true, endDate: true, active: true, tenantId: true, room: { select: { property: { select: { ownerId: true } } } } } });
  const start = contract.startDate.toISOString().slice(0, 10);
  if (start > vietnamDay(now) || contract.tenantId !== current.referredTenantId || contract.room.property.ownerId !== current.ownerId) return current;
  const invoice = await tx.invoice.findFirst({ where: {
    contractId: current.contractId, period: start.slice(0, 7), status: 'paid', paidAt: { not: null },
  }, include: { payments: { where: { status: 'confirmed' }, orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }] } } });
  if (!invoice) return current;
  const payment = invoice.payments.find(item => item.confirmedAt && item.amount.eq(invoiceTotal(invoice)));
  if (!payment?.confirmedAt) return current;
  if (!contract.active && (!contract.endDate || start >= contract.endDate.toISOString().slice(0, 10) ||
      vietnamDay(payment.confirmedAt) > contract.endDate.toISOString().slice(0, 10))) return current;
  const amount = commissionAmount(current.rateType, current.rateValue, invoice.rent);
  if (!amount.gt(0)) {
    const cancelled = await tx.referral.update({ where: { id: current.id },
      data: { status: 'CANCELLED', version: { increment: 1 } } });
    await referralAudit(tx, actorId, 'cancelled', 'Referral', current.id, { reason: 'Không phát sinh hoa hồng sau khi làm tròn.', invoiceId: invoice.id });
    return cancelled;
  }
  const data = await tx.referral.update({ where: { id: current.id }, data: { status: 'ELIGIBLE', amount,
    rentBasis: invoice.rent, invoiceId: invoice.id, paymentId: payment.id, eligibleAt: now, version: { increment: 1 } } });
  await referralAudit(tx, actorId, 'eligible', 'Referral', current.id, { invoiceId: invoice.id, paymentId: payment.id,
    rentBasis: invoice.rent.toString(), amount: amount.toString() });
  return data;
}

// A referral bookkeeping failure must not undo the already-confirmed rent payment.
export async function verifyAfterReceipt(db: import('@prisma/client').PrismaClient, invoiceId: string, actorId: string) {
  if (!referralSettlementEnabled()) return;
  try {
    await db.$transaction(async tx => {
      const invoice = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { contractId: true } });
      if (!invoice?.contractId) return;
      const row = await tx.referral.findUnique({ where: { contractId: invoice.contractId }, select: { id: true } });
      if (!row) return;
      await lockReferral(tx, row.id);
      await verifyReferral(tx, await tx.referral.findUniqueOrThrow({ where: { id: row.id } }), actorId);
    });
  } catch { console.error('Referral verification deferred. Verify the referral from the host dashboard.'); }
}
