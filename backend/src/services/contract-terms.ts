import { createHash } from 'node:crypto';
import { Prisma, type Contract, type ContractVersion, type ContractHandover } from '@prisma/client';
import type { Actor } from '../middlewares/auth';
import type { z } from 'zod';
import { contractTermsBody } from '../validators/contract-terms';
import { check } from '../utils/errors';
import { lockRoom, privateScope, type Db } from './access';
import { notify } from './notifications';

export const termsEnabled = () => process.env.CONTRACT_TERMS_MODE === 'enabled';
export const termsReadable = () => termsEnabled() || process.env.CONTRACT_TERMS_MODE === 'read-only';
export const termsEnrolled = 'contract.terms.enrolled';
export const contractDay = (date: Date) => date.toISOString().slice(0, 10);
export const businessDay = (at = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(at);
type TermsInput = z.infer<typeof contractTermsBody>;
export type ContractSnapshot = {
  schema: 1;
  landlord: { name: string; address: string };
  tenant: { name: string; address: string };
  room: { code: string; property: string; address: string };
  startDate: string;
  endDate: string | null;
  billing: { rent: string; deposit: string; electricity: string; water: string; cycle: 'MONTHLY' };
  clauses: Omit<TermsInput, 'landlordAddress' | 'tenantAddress' | 'documentRef'>;
  documentRef: string;
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])]));
  }
  return value;
}

export const contentHash = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export const contractParty = (actor: Actor) => actor.role === 'host' ? 'HOST' : 'TENANT';

export function requireTermsWrite() {
  check(termsEnabled(), 409, 'CONTRACT_TERMS_READ_ONLY', 'Chức năng ghi nhận điều khoản đang tạm dừng.');
}

export function contractAudit(tx: Prisma.TransactionClient, actorId: string, contractId: string, action: string,
  details: Prisma.InputJsonObject = {}) {
  return tx.auditLog.create({ data: { actorId, entityId: contractId, entityType: 'Contract', action, details } });
}

export async function hasContractTerms(db: Db, contractId: string) {
  // This marker lives in the established schema so old mutation paths remain guarded even in read-only mode.
  return !!await db.auditLog.findFirst({
    where: { entityId: contractId, entityType: 'Contract', action: termsEnrolled }, select: { id: true },
  });
}

export async function requireLegacyContract(tx: Prisma.TransactionClient, contractId: string) {
  check(!await hasContractTerms(tx, contractId), 409, 'VERSIONED_CONTRACT',
    'Hợp đồng này được xử lý qua phiên bản điều khoản và biên bản bàn giao.');
}

export async function findContract(db: Db, contractId: string, actor: Actor) {
  check(actor.role === 'host' || (actor.role === 'tenant' && actor.tenantId),
    403, 'FORBIDDEN', 'Bạn không có quyền truy cập hợp đồng.');
  const row = await db.contract.findFirst({ where: { id: contractId, ...privateScope(actor) }, include: {
    room: { select: { code: true, status: true, currentOccupantsCount: true, electricityRate: true, waterRate: true,
      property: { select: { ownerId: true, name: true, address: true, owner: { select: { fullName: true } } } } } },
    tenant: { select: { fullName: true, user: { select: { id: true } } } },
  } });
  check(row, 404, 'NOT_FOUND', 'Không tìm thấy hợp đồng.');
  return row;
}

type ContractContext = Awaited<ReturnType<typeof findContract>>;
export const latestTerms = (db: Db, contractId: string) => db.contractVersion.findFirst({
  where: { contractId }, orderBy: { number: 'desc' },
});

export function requireVersionOwner(contract: ContractContext, current: ContractVersion | null) {
  check(!current || current.ownerId === contract.room.property.ownerId, 404, 'NOT_FOUND', 'Không tìm thấy hồ sơ hợp đồng.');
}

export async function lockedContract(tx: Prisma.TransactionClient, contractId: string, actor: Actor) {
  const row = await findContract(tx, contractId, actor);
  await lockRoom(tx, row.roomId);
  const contract = await findContract(tx, contractId, actor);
  const current = await latestTerms(tx, contract.id);
  requireVersionOwner(contract, current);
  return { contract, current };
}

export function requireCurrent(current: ContractVersion | null, versionId: string) {
  check(current && current.id === versionId, 409, 'STALE_CONTRACT_VERSION', 'Phiên bản hợp đồng đã thay đổi. Hãy tải lại.');
  return current;
}

export async function notifyContractParty(tx: Prisma.TransactionClient, contract: ContractContext, actor: Actor,
  eventKey: string, title: string, body: string) {
  const userId = actor.role === 'host' ? contract.tenant.user?.id : contract.room.property.ownerId;
  if (userId) await notify(tx, { userId, eventKey, title, body, type: 'contract', route: '/contract/' + contract.id });
}

export async function publishInitialTerms(tx: Prisma.TransactionClient, contractId: string, actor: Actor, input: TermsInput) {
  requireTermsWrite();
  const contract = await findContract(tx, contractId, actor);
  check(actor.role === 'host', 403, 'FORBIDDEN', 'Chỉ chủ trọ được phát hành bản đầu.');
  const { landlordAddress, tenantAddress, documentRef, ...clauses } = input;
  const content: ContractSnapshot = {
    schema: 1,
    landlord: { name: contract.room.property.owner.fullName, address: landlordAddress },
    tenant: { name: contract.tenant.fullName, address: tenantAddress },
    room: { code: contract.room.code, property: contract.room.property.name, address: contract.room.property.address },
    startDate: contractDay(contract.startDate), endDate: contract.endDate && contractDay(contract.endDate),
    billing: { rent: contract.monthlyRent.toString(), deposit: contract.deposit.toString(),
      electricity: contract.room.electricityRate.toString(), water: contract.room.waterRate.toString(), cycle: 'MONTHLY' },
    clauses, documentRef,
  };
  const first = await tx.contractVersion.findUnique({ where: { contractId_number: { contractId, number: 1 } } });
  if (first) {
    const original = first.content as unknown as ContractSnapshot;
    check(contentHash({ landlordAddress, tenantAddress, documentRef, ...clauses }) === contentHash({
      landlordAddress: original.landlord.address, tenantAddress: original.tenant.address,
      documentRef: original.documentRef, ...original.clauses,
    }), 409, 'TERMS_ALREADY_PUBLISHED', 'Hợp đồng đã có phiên bản. Hãy gửi đề nghị thay đổi.');
    return first;
  }
  check(contract.active, 409, 'CONTRACT_ENDED', 'Hợp đồng đã kết thúc.');
  const version = await addContractVersion(tx, contract, null, content);
  await contractAudit(tx, actor.id, contractId, termsEnrolled, { versionId: version.id });
  await notifyContractParty(tx, contract, actor, `contract:${contractId}:version:1`,
    'Điều khoản hợp đồng đã được phát hành', 'Hãy mở hợp đồng để đọc và xác nhận đã nhận nội dung.');
  return version;
}

export function addContractVersion(tx: Prisma.TransactionClient, contract: Pick<ContractContext, 'id' | 'room'>,
  prior: ContractVersion | null, snapshot: ContractSnapshot) {
  return tx.contractVersion.create({ data: {
    contractId: contract.id, ownerId: contract.room.property.ownerId,
    number: (prior?.number ?? 0) + 1, content: snapshot, contentHash: contentHash(snapshot),
  } });
}

export async function recordEndDate(tx: Prisma.TransactionClient, contract: Contract, actorId: string, endOn: string, reason: string) {
  const newEndDate = new Date(endOn);
  if (contract.endDate?.getTime() === newEndDate.getTime()) return;
  await tx.contractAmendment.create({ data: { contractId: contract.id, actorId, previousEndDate: contract.endDate,
    newEndDate, reason } });
}

export function agreedEnd(contract: Contract, agreed: { proposal: Prisma.JsonValue } | null) {
  return agreed ? (agreed.proposal as { endOn: string }).endOn : contract.endDate && contractDay(contract.endDate);
}

export async function closeAfterHandover(tx: Prisma.TransactionClient, contract: ContractContext, current: ContractVersion,
  handover: ContractHandover, actor: Actor) {
  const accepted = await tx.contractChangeRequest.findFirst({ where: { contractId: contract.id, kind: 'TERMINATION', status: 'ACCEPTED' } });
  const endOn = agreedEnd(contract, accepted);
  check(endOn && endOn <= contractDay(handover.actualOn) && endOn <= businessDay() &&
    handover.changeId === (accepted?.id ?? null),
    409, 'HANDOVER_DATE_CHANGED', 'Ngày kết thúc hoặc thỏa thuận đã đổi. Hãy lập lại biên bản.');
  const ended = await tx.tenancy.updateMany({
    where: { id: handover.tenancyId, roomId: contract.roomId, tenantId: contract.tenantId, endedAt: null },
    data: { endedAt: new Date() },
  });
  check(ended.count === 1, 409, 'TENANCY_CHANGED', 'Lưu trú đã thay đổi. Hãy tải lại hồ sơ.');
  await tx.contract.update({ where: { id: contract.id }, data: { active: false, endDate: new Date(endOn) } });
  const occupants = await tx.tenancy.count({ where: { roomId: contract.roomId, endedAt: null } });
  const count = Math.max(occupants, contract.room.currentOccupantsCount - 1);
  await tx.room.update({ where: { id: contract.roomId }, data: {
    currentOccupantsCount: count, status: contract.room.status === 'maintenance' ? 'maintenance' : count ? 'occupied' : 'vacant',
    listed: false,
  } });
  await tx.rentalRequest.updateMany({ where: { contractId: contract.id, status: 'pending' }, data: { status: 'cancelled' } });
  await tx.inquiry.updateMany({ where: { roomId: contract.roomId, status: 'accepted', user: { tenantId: contract.tenantId } },
    data: { status: 'cancelled' } });
  const pending = await tx.contractChangeRequest.findFirst({ where: { contractId: contract.id, status: 'PENDING' }, select: { id: true } });
  if (pending) {
    await tx.contractChangeRequest.update({ where: { id: pending.id }, data: { status: 'CANCELLED', revision: { increment: 1 },
      decidedById: actor.id, decidedAt: new Date(), decisionNote: 'Hợp đồng đã kết thúc sau bàn giao.' } });
    await contractAudit(tx, actor.id, contract.id, 'contract.change.cancelled', { changeId: pending.id });
  }
  if (accepted) {
    const reason = (accepted.proposal as { reason: string }).reason;
    await recordEndDate(tx, contract, actor.id, endOn, reason);
    const snapshot = current.content as unknown as ContractSnapshot;
    const version = await addContractVersion(tx, contract, current, { ...snapshot, endDate: endOn,
      documentRef: accepted.documentRef ?? snapshot.documentRef });
    await tx.contractChangeRequest.update({ where: { id: accepted.id },
      data: { status: 'APPLIED', appliedAt: new Date(), revision: { increment: 1 } } });
    await contractAudit(tx, actor.id, contract.id, 'contract.change.applied', { changeId: accepted.id, versionId: version.id });
  }
  await contractAudit(tx, actor.id, contract.id, 'contract.ended', {
    handoverId: handover.id, endOn, handedOverOn: contractDay(handover.actualOn),
  });
  await notifyContractParty(tx, contract, actor, `contract:${contract.id}:ended`,
    'Đã bàn giao và kết thúc hợp đồng', 'Bạn vẫn có thể xem các hóa đơn và chứng từ của hợp đồng.');
}
