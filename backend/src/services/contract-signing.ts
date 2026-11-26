import { randomUUID } from 'node:crypto';
import { Prisma, type Contract, type ContractVersion, type PrismaClient } from '@prisma/client';
import type { Actor } from '../middlewares/auth';
import { ApiError, check } from '../utils/errors';
import { requireApprovedLandlord } from './marketplace';
import {
  businessDay, contentHash, contractAudit, contractDay, findContract, latestTerms, lockedContract, notifyContractParty,
} from './contract-terms';

type SigningContext = Awaited<ReturnType<typeof findContract>>;
type ReadClient = Pick<Prisma.TransactionClient, '$queryRaw'>;
type SigningRecord = {
  id: string; revision: number; ownerId: string; respondentId: string; tenancyId: string;
  versionId: string | null; sourceHash: string; declarationHash: string; requestHash: string;
  signedOn: Date; signedStartOn: Date; signedEndOn: Date | null; recordedAt: Date;
  reference: string | null; note: string; supersedeReason: string | null;
  decision: 'CONFIRMED' | 'DISPUTED' | null; reason: string | null; respondedAt: Date | null;
};
type RecordScope = {
  requestKey: string; expectedRevision: number; expectedVersionId: string | null;
};
type RecordInput = RecordScope & {
  signedOn: string; signedStartOn: string; signedEndOn: string | null;
  reference: string; note: string; supersedeReason: string | null;
};
type SigningChoice = RecordScope & { choice: 'SIGNED' | 'NOT_SIGNED'; expectedDeclineId: string | null };
type ResponseInput = { declarationHash: string; decision: 'CONFIRMED' | 'DISPUTED'; reason: string | null };
const declinedAction = 'contract.signing.host_not_signed';

async function latestDecline(tx: Prisma.TransactionClient, contractId: string, ownerId: string) {
  return tx.auditLog.findFirst({
    where: { entityType: 'Contract', entityId: contractId, actorId: ownerId, action: declinedAction },
    select: { id: true, createdAt: true, details: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}

function currentDecline(event: Awaited<ReturnType<typeof latestDecline>>, revision: number, sourceHash: string, respondentId?: string) {
  const details = event?.details as { revision?: number; sourceHash?: string; respondentId?: string } | null | undefined;
  return event && details?.revision === revision && details.sourceHash === sourceHash && details.respondentId === respondentId ? event : null;
}

function signingWriteError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2010' &&
      ['23503', '23505', '23514'].includes(String(error.meta?.code))) {
    throw new ApiError(409, 'SIGNING_SUBJECT_CHANGED', 'Hồ sơ ký hoặc hợp đồng đã thay đổi. Hãy tải lại.');
  }
  throw error;
}

export async function contractSigningAvailable(db: PrismaClient) {
  if (process.env.CONTRACT_SIGNING_ENABLED !== 'true') return false;
  const [row] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT to_regclass('public."ContractSigningRecord"') IS NOT NULL
       AND to_regclass('public."ContractSigningResponse"') IS NOT NULL AS ready
  `;
  return row?.ready === true;
}

export function signingSource(contract: Contract, version: Pick<ContractVersion, 'id' | 'contentHash'> | null) {
  return version ? { schemaVersion: 1, versionId: version.id, versionHash: version.contentHash } : {
    schemaVersion: 1,
    legacySource: {
      contractId: contract.id, roomId: contract.roomId, tenantId: contract.tenantId,
      startDate: contractDay(contract.startDate), endDate: contract.endDate ? contractDay(contract.endDate) : null,
      monthlyRent: contract.monthlyRent.toFixed(2), deposit: contract.deposit.toFixed(2),
    },
  };
}

function isInForce(contract: Contract) {
  const today = businessDay();
  return contract.active && contractDay(contract.startDate) <= today &&
    (!contract.endDate || contractDay(contract.endDate) >= today);
}

const projection = Prisma.sql`
  SELECT s.id, s.revision, s."ownerId", s."respondentId", s."tenancyId", s."versionId",
    s."snapshotHash" AS "sourceHash", s."declarationHash", s."requestHash",
    s."signedOn", s."signedStartOn", s."signedEndOn", s."recordedAt",
    s.reference, s.note, s."supersedeReason", a.decision, a.reason, a."respondedAt"
  FROM public."ContractSigningRecord" s
  LEFT JOIN public."ContractSigningResponse" a ON a."recordId" = s.id
`;
const latest = async (db: ReadClient, contractId: string) => {
  const [row] = await db.$queryRaw<SigningRecord[]>`
    ${projection} WHERE s."contractId" = ${contractId}::uuid ORDER BY s.revision DESC LIMIT 1
  `;
  return row;
};

function ownRow(row: SigningRecord, contract: SigningContext, actor: Actor) {
  if (actor.role === 'host') return row.ownerId === actor.id;
  return actor.tenantId === contract.tenantId && row.respondentId === actor.id && contract.tenant.user?.id === actor.id;
}

function signingDto(row: SigningRecord) {
  return {
    id: row.id, revision: row.revision, versionId: row.versionId, declarationHash: row.declarationHash,
    signedOn: contractDay(row.signedOn), signedStartOn: contractDay(row.signedStartOn),
    signedEndOn: row.signedEndOn ? contractDay(row.signedEndOn) : null, recordedAt: row.recordedAt,
    reference: row.reference, note: row.note, supersedeReason: row.supersedeReason,
    decision: row.decision, reason: row.reason, respondedAt: row.respondedAt,
  };
}

async function currentStay(db: Pick<PrismaClient, 'tenancy'>, contract: Contract) {
  if (!isInForce(contract)) return null;
  return db.tenancy.findFirst({ where: {
    roomId: contract.roomId, tenantId: contract.tenantId, endedAt: null, startedAt: { lte: new Date() },
  }, select: { id: true } });
}

export async function readSigning(db: PrismaClient, contractId: string, actor: Actor, page: number, limit: number) {
  return db.$transaction(async tx => {
    const contract = await findContract(tx, contractId, actor);
    const ownerId = contract.room.property.ownerId;
    const [version, record, stay, profile, decline] = await Promise.all([
      latestTerms(tx, contractId), latest(tx, contractId), currentStay(tx, contract),
      tx.landlordProfile.findUnique({ where: { userId: ownerId }, select: { status: true } }),
      latestDecline(tx, contractId, ownerId),
    ]);
    const current = record && ownRow(record, contract, actor) ? record : undefined;
    const sameParties = !record || record.ownerId === ownerId && record.respondentId === contract.tenant.user?.id;
    const sourceMatches = !!(current && sameParties && stay && current.tenancyId === stay.id &&
      current.sourceHash === contentHash(signingSource(contract, version)));
    const notSigned = currentDecline(decline, record?.revision ?? 0, contentHash(signingSource(contract, version)), contract.tenant.user?.id);
    const state = notSigned ? 'HOST_NOT_SIGNED' : current ? !stay ? 'ENDED' : !sourceMatches ? 'CHANGED' : current.decision ?? 'AWAITING_TENANT' : 'UNRECORDED';
    const historyScope = actor.role === 'host' ? Prisma.sql`s."ownerId" = ${actor.id}::uuid`
      : Prisma.sql`s."respondentId" = ${actor.id}::uuid AND s."tenantId" = ${contract.tenantId}::uuid`;
    const history = await tx.$queryRaw<SigningRecord[]>`
      ${projection} WHERE s."contractId" = ${contractId}::uuid AND ${historyScope}
      ORDER BY s.revision DESC LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}
    `;
    const approved = profile?.status === 'APPROVED';
    const canRecord = actor.role === 'host' && approved && !!stay && !!contract.tenant.user && sameParties &&
      (!version || version.ownerId === actor.id);
    const canRespond = actor.role === 'tenant' && approved && !!current && sourceMatches && !current.decision && !notSigned;
    const unavailableReason = !approved ? 'Hồ sơ chủ trọ chưa được phê duyệt hoặc đã bị đình chỉ.'
      : !isInForce(contract) ? 'Hợp đồng chưa có hiệu lực hoặc đã kết thúc.'
      : !stay ? 'Chưa tìm thấy lưu trú đang hiệu lực cho người đứng tên hợp đồng.'
      : !contract.tenant.user ? 'Người đứng tên chưa liên kết tài khoản TroHome.'
      : !sameParties ? 'Các bên của hồ sơ ký đã thay đổi. Cần đối chiếu hồ sơ.'
      : actor.role === 'host' ? canRecord ? null : 'Phiên bản hợp đồng không thuộc chủ trọ hiện tại.'
      : canRespond ? null : notSigned ? 'Chủ trọ đã ghi nhận chưa ký.' : !current ? 'Đang chờ chủ trọ xác nhận đã ký.'
      : !sourceMatches ? 'Hợp đồng đã thay đổi. Hãy chờ chủ trọ gửi lại xác nhận.'
      : 'Bạn đã gửi phản hồi cho hồ sơ này.';
    return {
      state, current: current ? signingDto(current) : null, history: history.slice(0, limit).map(signingDto),
      landlordName: contract.room.property.owner.fullName,
      latestHostDeclineAt: notSigned?.createdAt ?? null, expectedDeclineId: notSigned?.id ?? null,
      expectedRevision: record?.revision ?? 0, unavailableReason,
      hasMore: history.length > limit, canRecord,
      canRespond,
      expectedVersionId: canRecord ? version?.id ?? null : null,
      requestKey: canRecord ? randomUUID() : null,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function recordSigning(db: PrismaClient, contractId: string, actor: Actor, command: RecordInput | SigningChoice) {
  check(actor.role === 'host', 403, 'FORBIDDEN', 'Chỉ chủ trọ được ghi nhận việc ký hợp đồng.');
  return db.$transaction(async tx => {
    const { contract, current: version } = await lockedContract(tx, contractId, actor);
    await requireApprovedLandlord(tx, actor);
    const requestHash = contentHash(command);
    const [prior] = await tx.$queryRaw<SigningRecord[]>`
      ${projection} WHERE s."contractId" = ${contractId}::uuid AND s."ownerId" = ${actor.id}::uuid
        AND s."requestKey" = ${command.requestKey}::uuid
    `;
    if (prior) {
      check(prior.respondentId === contract.tenant.user?.id, 409, 'SIGNING_PARTIES_CHANGED', 'Tài khoản liên quan đã thay đổi. Cần kiểm tra hồ sơ ký trước.');
      check(prior.requestHash === requestHash, 409, 'SIGNING_REQUEST_CHANGED', 'Mã ghi nhận đã được dùng với nội dung khác.');
      return { data: signingDto(prior), replayed: true };
    }
    const respondentId = contract.tenant.user?.id;
    const stay = await currentStay(tx, contract);
    check(stay && respondentId, 409, 'SIGNING_UNAVAILABLE', 'Cần có hợp đồng và lưu trú đang hiệu lực của người thuê có tài khoản.');
    const previous = await latest(tx, contractId);
    check(!previous || previous.ownerId === actor.id && previous.respondentId === respondentId,
      409, 'SIGNING_PARTIES_CHANGED', 'Tài khoản liên quan đã thay đổi. Cần kiểm tra hồ sơ ký trước.');
    check((previous?.revision ?? 0) === command.expectedRevision && (version?.id ?? null) === command.expectedVersionId,
      409, 'SIGNING_SUBJECT_CHANGED', 'Hợp đồng hoặc hồ sơ ký đã thay đổi. Hãy tải lại trước khi ghi nhận.');
    const snapshot = signingSource(contract, version);
    const sourceHash = contentHash(snapshot);
    const decline = currentDecline(await latestDecline(tx, contractId, actor.id), previous?.revision ?? 0, sourceHash, respondentId);
    if ('choice' in command && command.choice === 'NOT_SIGNED' && decline) return { data: { choice: 'NOT_SIGNED' }, replayed: true };
    check((decline?.id ?? null) === ('choice' in command ? command.expectedDeclineId : null),
      409, 'SIGNING_SUBJECT_CHANGED', 'Chủ trọ vừa cập nhật trạng thái ký. Hãy tải lại.');
    if ('choice' in command && command.choice === 'NOT_SIGNED') {
      await contractAudit(tx, actor.id, contractId, declinedAction, { revision: previous?.revision ?? 0, sourceHash, respondentId });
      return { data: { choice: 'NOT_SIGNED' }, replayed: false };
    }
    const input = 'choice' in command ? {
      ...command, signedOn: businessDay(), signedStartOn: contractDay(contract.startDate),
      signedEndOn: contract.endDate ? contractDay(contract.endDate) : null,
      reference: 'NV01:' + command.requestKey, note: '',
      supersedeReason: previous ? 'Chủ trọ cập nhật xác nhận đã ký.' : null,
    } : command;
    check(!previous || input.supersedeReason, 400, 'SIGNING_REASON_REQUIRED', 'Nhập lý do thay hồ sơ đã ghi nhận.');
    check(input.signedOn <= businessDay(), 400, 'SIGNING_DATE_INVALID', 'Ngày ký không được ở tương lai.');
    const revision = (previous?.revision ?? 0) + 1;
    const declarationHash = contentHash({
      contractId, revision, ownerId: actor.id, respondentId, tenancyId: stay.id, snapshot,
      signedOn: input.signedOn, signedStartOn: input.signedStartOn, signedEndOn: input.signedEndOn,
      reference: input.reference, note: input.note, supersedeReason: input.supersedeReason,
    });
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO public."ContractSigningRecord"
        (id, "contractId", "roomId", "tenantId", "tenancyId", "ownerId", "respondentId", "versionId", "versionHash",
         "previousRecordId", revision, "requestKey", "requestHash", "signedOn", "signedStartOn", "signedEndOn",
         reference, note, "supersedeReason", snapshot, "snapshotHash", "declarationHash")
      VALUES (${id}::uuid, ${contract.id}::uuid, ${contract.roomId}::uuid, ${contract.tenantId}::uuid, ${stay.id}::uuid,
        ${actor.id}::uuid, ${respondentId}::uuid, ${version?.id ?? null}::uuid, ${version?.contentHash ?? null},
        ${previous?.id ?? null}::uuid, ${revision}, ${input.requestKey}::uuid, ${requestHash},
        ${input.signedOn}::date, ${input.signedStartOn}::date, ${input.signedEndOn}::date,
        ${input.reference}, ${input.note}, ${previous ? input.supersedeReason : null}, ${JSON.stringify(snapshot)}::jsonb,
        ${contentHash(snapshot)}, ${declarationHash})
    `;
    const record = await latest(tx, contractId);
    check(record?.id === id, 409, 'SIGNING_SUBJECT_CHANGED', 'Hồ sơ ký vừa thay đổi. Hãy tải lại.');
    await contractAudit(tx, actor.id, contractId, 'contract.signing.recorded', { recordId: id, revision });
    await notifyContractParty(tx, contract, actor, `contract-signing:${id}:recorded`,
      'Chủ trọ đề nghị xác nhận đã ký hợp đồng', 'Mở hợp đồng để đối chiếu nội dung đã ký bên ngoài ứng dụng.');
    return { data: signingDto(record), replayed: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }).catch(signingWriteError);
}

export async function respondToSigning(db: PrismaClient, contractId: string, recordId: string, actor: Actor, input: ResponseInput) {
  check(actor.role === 'tenant' && actor.tenantId, 403, 'FORBIDDEN', 'Chỉ người thuê đứng tên mới được phản hồi.');
  return db.$transaction(async tx => {
    const { contract, current: version } = await lockedContract(tx, contractId, actor);
    const [record] = await tx.$queryRaw<SigningRecord[]>`
      ${projection} WHERE s.id = ${recordId}::uuid AND s."contractId" = ${contractId}::uuid
    `;
    check(record && ownRow(record, contract, actor), 404, 'NOT_FOUND', 'Không tìm thấy hồ sơ ký của bạn.');
    check(record.declarationHash === input.declarationHash, 409, 'SIGNING_SUBJECT_CHANGED', 'Nội dung xác nhận không còn khớp. Hãy tải lại.');
    if (record.decision) {
      check(record.decision === input.decision && record.reason === input.reason,
        409, 'SIGNING_ALREADY_RESPONDED', 'Hồ sơ đã có phản hồi. Hãy yêu cầu chủ trọ ghi nhận lại nếu cần.');
      return signingDto(record);
    }
    const [currentRecord, stay, decline] = await Promise.all([
      latest(tx, contractId), currentStay(tx, contract), latestDecline(tx, contractId, record.ownerId),
    ]);
    check(!currentDecline(decline, record.revision, record.sourceHash, actor.id), 409, 'SIGNING_SUBJECT_CHANGED', 'Chủ trọ đã cập nhật thành chưa ký.');
    check(currentRecord?.id === recordId && stay?.id === record.tenancyId &&
      record.sourceHash === contentHash(signingSource(contract, version)) &&
      record.ownerId === contract.room.property.ownerId,
    409, 'SIGNING_SUBJECT_CHANGED', 'Hồ sơ ký hoặc hợp đồng đã thay đổi. Hãy tải lại.');
    await requireApprovedLandlord(tx, { id: record.ownerId, role: 'host', tenantId: null });
    await tx.$executeRaw`
      INSERT INTO public."ContractSigningResponse" ("recordId", "tenantId", "actorId", "recordHash", decision, reason)
      VALUES (${recordId}::uuid, ${contract.tenantId}::uuid, ${actor.id}::uuid, ${input.declarationHash},
        ${input.decision}::public."ContractSigningDecision", ${input.reason})
    `;
    const result = await latest(tx, contractId);
    check(result?.id === recordId && result.decision, 409, 'SIGNING_SUBJECT_CHANGED', 'Hồ sơ ký vừa thay đổi. Hãy tải lại.');
    await contractAudit(tx, actor.id, contractId, 'contract.signing.responded', { recordId, decision: input.decision });
    await notifyContractParty(tx, contract, actor, `contract-signing:${recordId}:responded`,
      input.decision === 'CONFIRMED' ? 'Người thuê đã xác nhận việc ký' : 'Người thuê yêu cầu kiểm tra hồ sơ ký',
      'Mở hợp đồng để xem phản hồi.');
    return signingDto(result);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }).catch(signingWriteError);
}
