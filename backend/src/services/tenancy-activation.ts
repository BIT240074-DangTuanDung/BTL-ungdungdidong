import { randomUUID } from 'node:crypto';
import { Prisma, type Contract } from '@prisma/client';
import type { Db } from './access';
import { businessDay, contractDay } from './contract-terms';
import { notify } from './notifications';

export type SigningChoice = 'SIGNED' | 'NOT_SIGNED';
export type SigningParty = 'host' | 'tenant';
export type SigningEvidence = {
  id: string; roomId: string; tenancyId: string; tenantId: string; ownerId: string; signerId: string;
  startedAt: Date; previousContract: boolean;
  host: SigningChoice | null; tenant: SigningChoice | null; hostChoiceId: string | null; tenantChoiceId: string | null;
};
type ContractDates = Pick<Contract, 'active' | 'startDate' | 'endDate'> & { monthlyRent?: Prisma.Decimal };
type ActivationCode = 'EFFECTIVE' | 'FUTURE' | 'ENDED' | 'MISSING_CONTRACT' | 'MISSING_INFORMATION' |
  'WAITING_HOST' | 'WAITING_TENANT' | 'WAITING_BOTH' | 'NOT_SIGNED' | 'SIGNING_CONFLICT';
export const signingLinked = 'contract.tenancy_signing.linked';

export async function tenancySigningAvailable(db: Db) {
  if (process.env.TENANCY_SIGNING_ENABLED !== 'true') return false;
  const [schema] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT to_regclass('public."TenancySigning"') IS NOT NULL
       AND to_regclass('public."TenancySigningChoice"') IS NOT NULL AS ready
  `;
  return schema?.ready === true;
}

export async function readSigningEvidence(db: Db, roomIds: string[]): Promise<SigningEvidence[]> {
  if (!roomIds.length) return [];
  return db.$queryRaw<SigningEvidence[]>`
    SELECT s.id, s."roomId", s."tenantId", s."tenancyId", s."ownerId", s."signerId", t."startedAt",
      h.choice AS host, h.id AS "hostChoiceId", a.choice AS tenant, a.id AS "tenantChoiceId",
      EXISTS (SELECT 1 FROM "Contract" earlier WHERE earlier."roomId" = s."roomId"
        AND earlier."tenantId" = s."tenantId" AND NOT earlier.active
        AND (earlier."endDate" IS NULL OR earlier."endDate" >= (t."startedAt" AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
      ) AS "previousContract"
    FROM public."TenancySigning" s
    JOIN "Tenancy" t ON t.id = s."tenancyId" AND t."endedAt" IS NULL
    JOIN "Room" r ON r.id = s."roomId"
    JOIN "Property" p ON p.id = r."propertyId" AND p."ownerId" = s."ownerId"
    JOIN "User" u ON u.id = s."signerId" AND u."tenantId" = s."tenantId" AND u.role = 'tenant' AND NOT u.disabled
    LEFT JOIN LATERAL (SELECT id, choice FROM "TenancySigningChoice" WHERE "signingId" = s.id
      AND party = 'host' AND "actorId" = s."ownerId" ORDER BY sequence DESC LIMIT 1) h ON true
    LEFT JOIN LATERAL (SELECT id, choice FROM "TenancySigningChoice" WHERE "signingId" = s.id
      AND party = 'tenant' AND "actorId" = s."signerId" ORDER BY sequence DESC LIMIT 1) a ON true
    WHERE s."roomId" IN (${Prisma.join(roomIds.map(room => Prisma.sql`${room}::uuid`))})
  `;
}

export async function ensureTenancySigning(db: Db, input: Pick<SigningEvidence, 'roomId' | 'tenancyId' | 'tenantId' | 'ownerId' | 'signerId'>) {
  await db.$executeRaw`
    INSERT INTO public."TenancySigning" (id, "roomId", "tenancyId", "tenantId", "ownerId", "signerId")
    VALUES (${randomUUID()}::uuid, ${input.roomId}::uuid, ${input.tenancyId}::uuid, ${input.tenantId}::uuid,
      ${input.ownerId}::uuid, ${input.signerId}::uuid)
    ON CONFLICT ("tenancyId", "ownerId", "signerId") DO NOTHING
  `;
}

export function contractActivation(contract?: ContractDates | null, signing?: SigningEvidence, now = new Date(), missingBinding = false) {
  const startDate = contract ? contractDay(contract.startDate) : null;
  const today = businessDay(now);
  const make = (code: ActivationCode, message: string) => ({ code, message, startDate, canInvoice: code === 'EFFECTIVE' });
  if (contract && (!contract.active || (contract.endDate && contractDay(contract.endDate) < today))) {
    return make('ENDED', 'Hợp đồng đã hết hiệu lực.');
  }
  if (missingBinding) return make('MISSING_INFORMATION', 'Cần kiểm tra tài khoản người đứng tên và liên kết lưu trú trước khi lập hóa đơn.');
  if (signing?.previousContract) return make('SIGNING_CONFLICT', 'Xác nhận trùng với hồ sơ lưu trú có hợp đồng đã kết thúc. Cần đối chiếu hồ sơ trước khi lập hóa đơn.');
  if (signing?.host === 'NOT_SIGNED' || signing?.tenant === 'NOT_SIGNED') {
    return make('NOT_SIGNED', signing.host === 'NOT_SIGNED' && signing.tenant === 'NOT_SIGNED' ? 'Cả hai bên xác nhận chưa ký.'
      : signing.host === 'NOT_SIGNED' ? 'Chủ trọ xác nhận chưa ký.' : 'Người thuê xác nhận chưa ký.');
  }
  if (signing && (signing.host !== 'SIGNED' || signing.tenant !== 'SIGNED')) {
    if (signing.startedAt > now && startDate && startDate > today) return make('FUTURE', 'Chờ đến ngày hiệu lực để xác nhận lưu trú.');
    if (signing.host === 'SIGNED') return make('WAITING_TENANT', 'Chờ người thuê xác nhận đã ký.');
    if (signing.tenant === 'SIGNED') return make('WAITING_HOST', 'Chờ chủ trọ xác nhận đã ký.');
    return make('WAITING_BOTH', 'Chờ chủ trọ và người thuê xác nhận đã ký.');
  }
  if (!contract) return make('MISSING_CONTRACT', 'Chưa có hồ sơ để lập hóa đơn. Chủ trọ cần chọn người đứng tên thanh toán và bổ sung ngày bắt đầu, tiền thuê.');
  if (contract.monthlyRent?.lte(0)) return make('MISSING_INFORMATION', 'Cần bổ sung tiền thuê hợp lệ trước khi lập hóa đơn.');
  if (startDate && startDate > today) return make('FUTURE', 'Chờ đến ngày hiệu lực.');
  if (signing && signing.startedAt > now) return make('FUTURE', 'Chờ đến ngày bắt đầu lưu trú.');
  return make('EFFECTIVE', signing ? 'Đã ký – Có hiệu lực' : 'Đang hiệu lực');
}

export async function activationForContracts<T extends Contract>(db: Db, contracts: T[], roomEvidence?: SigningEvidence[]) {
  if (!contracts.length) return [];
  const evidence = roomEvidence ?? (await tenancySigningAvailable(db) ? await readSigningEvidence(db, [...new Set(contracts.map(row => row.roomId))]) : []);
  const bindings = process.env.TENANCY_SIGNING_ENABLED === 'true' ? await db.auditLog.findMany({
    where: { action: signingLinked, entityType: 'Contract', entityId: { in: contracts.map(row => row.id) } },
    select: { entityId: true, details: true },
  }) : [];
  return contracts.map(row => {
    const binding = bindings.find(item => item.entityId === row.id);
    const signingId = (binding?.details as { signingId?: string } | undefined)?.signingId;
    const rowEvidence = evidence.find(s => s.roomId === row.roomId && s.tenantId === row.tenantId && (!binding || s.id === signingId));
    return { ...row, activation: contractActivation(row, rowEvidence, new Date(), !!binding && !rowEvidence) };
  });
}

export async function notifyActivation(db: Db, contract: Contract, evidence: SigningEvidence, now = new Date()) {
  if (!contractActivation(contract, evidence, now).canInvoice) return;
  for (const userId of [evidence.ownerId, evidence.signerId]) {
    await notify(db, { userId, eventKey: 'contract:' + contract.id + ':effective', type: 'contract',
      title: 'Hợp đồng thuê đã có hiệu lực', body: 'Hai bên đã xác nhận ký. Chủ trọ có thể lập hóa đơn theo hợp đồng.',
      route: '/contract/' + contract.id });
  }
}

