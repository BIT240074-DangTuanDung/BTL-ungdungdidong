import { Prisma, type PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { ApiError, check } from '../utils/errors';

const accountSelect = { id: true, fullName: true, username: true, email: true, role: true } as const;
const ephemeral = new Set(['AuthSession', 'PasswordReset', 'Favorite', 'PushDevice']);
const reasons: Record<string, string> = {
  Property: 'Tài khoản còn khu trọ cần quản lý, có thể bao gồm phòng hoặc người thuê.',
  LandlordTenant: 'Tài khoản có liên kết quản lý người thuê cần bảo toàn.',
  Tenancy: 'Tài khoản có quan hệ lưu trú. Kiểm tra người đang ở và giữ lại lịch sử lưu trú.',
  Contract: 'Tài khoản có hợp đồng thuê. Kiểm tra hợp đồng còn hiệu lực và giữ lại hồ sơ hợp đồng.',
  ContractSigningRecord: 'Tài khoản có hồ sơ ký hợp đồng cần bảo toàn.',
  ContractSigningResponse: 'Tài khoản có phản hồi ký hợp đồng cần bảo toàn.',
  TenancySigning: 'Tài khoản có hồ sơ xác nhận ký theo lượt lưu trú cần bảo toàn.',
  TenancySigningChoice: 'Tài khoản có lịch sử lựa chọn ký theo lượt lưu trú cần bảo toàn.',
  Invoice: 'Tài khoản có hóa đơn hoặc công nợ. Cần đối soát và bảo toàn hồ sơ.',
  Payment: 'Tài khoản có hồ sơ thanh toán cần bảo toàn.',
  MediaAsset: 'Tài khoản còn tài liệu hoặc hình ảnh cần kiểm tra quyền sở hữu và lưu giữ.',
  LandlordProfile: 'Hồ sơ chủ trọ đã có dữ liệu kiểm duyệt cần bảo toàn.',
  HostApplication: 'Tài khoản có hồ sơ đăng ký hoặc kiểm duyệt chủ trọ cần bảo toàn.',
  Campaign: 'Tài khoản có chương trình quảng cáo hoặc khuyến mãi cần bảo toàn.',
  ReferralProgram: 'Tài khoản có chương trình giới thiệu cần bảo toàn.',
  Referral: 'Tài khoản có lượt giới thiệu hoặc hoa hồng cần đối soát.',
  ReferralPayout: 'Tài khoản có khoản chi hoa hồng cần bảo toàn.',
  RepairRequest: 'Tài khoản có yêu cầu sửa chữa cần bảo toàn.',
  ViolationReport: 'Tài khoản có báo cáo vi phạm cần bảo toàn.',
  AuditLog: 'Tài khoản có nhật ký cần bảo toàn.',
  Notification: 'Tài khoản có thông báo cần xem xét trước khi xóa.',
};

type Reference = { schema: string; table: string; column: string | null; target: string; cascade: boolean };

export function accountDeletionEnabled() {
  return process.env.ACCOUNT_DELETION_ENABLED === 'true';
}

function identifier(name: string) {
  return Prisma.raw('"' + name.replaceAll('"', '""') + '"');
}

export async function assessAccountDeletion(tx: Prisma.TransactionClient, targetId: string) {
  const target = await tx.user.findUnique({
    where: { id: targetId },
    select: {
      ...accountSelect, tenantId: true, isDepositPaid: true, avatarUrl: true,
      landlordProfile: { select: { status: true, version: true } },
      tenant: { select: { note: true } },
    },
  });
  check(target, 404, 'ACCOUNT_NOT_FOUND', 'Tài khoản không còn trong hệ thống.');
  const { tenantId, isDepositPaid, avatarUrl, landlordProfile, tenant, ...account } = target;
  if (account.role === 'admin') {
    return { account, blockers: ['Tài khoản quản trị được bảo vệ khỏi thao tác xóa.'], tenantId, draftProfile: false };
  }
  const blockers = new Set<string>();
  if (isDepositPaid) blockers.add('Tài khoản có ghi nhận tiền cọc cần đối soát.');
  if (avatarUrl) blockers.add('Tài khoản có ảnh đại diện cần kiểm tra cách lưu trữ.');
  if (tenant?.note.trim()) blockers.add('Hồ sơ người thuê có ghi chú cần kiểm tra trước khi xóa.');
  const pendingProfile = landlordProfile?.status === 'PENDING' && landlordProfile.version === 1;
  const references = await tx.$queryRaw<Reference[]>`
    SELECT source_ns.nspname::text AS schema, source.relname::text AS "table",
      CASE WHEN cardinality(fk.conkey) = 1 AND parent_col.attname = 'id'
        THEN source_col.attname::text END AS "column",
      parent.relname::text AS target, fk.confdeltype = 'c' AS cascade
    FROM pg_constraint fk
    JOIN pg_class source ON source.oid = fk.conrelid
    JOIN pg_namespace source_ns ON source_ns.oid = source.relnamespace
    JOIN pg_class parent ON parent.oid = fk.confrelid
    JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
    LEFT JOIN pg_attribute source_col ON source_col.attrelid = source.oid AND source_col.attnum = fk.conkey[1]
    LEFT JOIN pg_attribute parent_col ON parent_col.attrelid = parent.oid AND parent_col.attnum = fk.confkey[1]
    WHERE fk.contype = 'f' AND parent_ns.nspname = current_schema()
      AND parent.relname IN ('User', 'Tenant', 'LandlordProfile')
  `;
  const draftProfile = pendingProfile && !references.some(ref => ref.target === 'LandlordProfile');
  const replayMetadata = references.some(ref => ref.schema === 'public' && ref.target === 'User' && ref.table === 'RequestReplay' && ref.column === 'actorId');
  for (const ref of references) {
    const value = ref.target === 'User' ? targetId : ref.target === 'Tenant' ? tenantId : null;
    if (!value) continue;
    if (!ref.column) {
      blockers.add('Cấu trúc liên kết chưa được hỗ trợ kiểm tra an toàn.');
      continue;
    }
    // The sole owning User row and the unreviewed profile are removed explicitly.
    const local = ref.schema === 'public';
    if (local && ref.target === 'Tenant' && ref.table === 'User' && ref.column === 'tenantId') continue;
    if (local && ref.target === 'User' && ref.table === 'LandlordProfile' && draftProfile) continue;
    if (local && ref.target === 'User' && ref.table === 'RequestReplay' && ref.column === 'actorId') continue;
    if (local && ref.target === 'User' && ref.column === 'userId' && ref.cascade && ephemeral.has(ref.table)) continue;
    const [result] = await tx.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS(SELECT 1 FROM ${identifier(ref.schema)}.${identifier(ref.table)}
        WHERE ${identifier(ref.column)} = ${value}::uuid) AS found
    `;
    if (result.found) blockers.add(Object.hasOwn(reasons, ref.table) ? reasons[ref.table] : 'Tài khoản còn hồ sơ liên quan cần bảo toàn.');
  }
  const audit = await tx.auditLog.findFirst({
    where: {
      entityId: { in: tenantId ? [targetId, tenantId] : [targetId] },
      // Account lock/unlock describes access only. Its audit row survives deletion.
      NOT: { AND: [{ entityId: targetId }, { entityType: 'User' }, { action: { in: ['user.disabled', 'user.enabled'] } }] },
    },
    select: { id: true },
  });
  if (audit) blockers.add(reasons.AuditLog);
  return { account, tenantId, draftProfile, replayMetadata, blockers: [...blockers] };
}

export async function deleteAccount(db: PrismaClient, actorId: string, targetId: string, input: { password: string; reason: string }) {
  check(actorId !== targetId, 409, 'SELF_DELETE', 'Không thể xóa tài khoản quản trị đang sử dụng.');
  const admin = await db.user.findUnique({ where: { id: actorId }, select: { passwordHash: true, role: true, disabled: true } });
  check(admin?.role === 'admin' && !admin.disabled, 403, 'FORBIDDEN', 'Tài khoản quản trị không còn quyền thực hiện.');
  check(await bcrypt.compare(input.password, admin.passwordHash), 403, 'REAUTH_REQUIRED', 'Mật khẩu quản trị không đúng.');

  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actorId}::uuid FOR NO KEY UPDATE`;
    const currentAdmin = await tx.user.findUnique({ where: { id: actorId }, select: { passwordHash: true, role: true, disabled: true } });
    check(currentAdmin?.role === 'admin' && !currentAdmin.disabled && currentAdmin.passwordHash === admin.passwordHash,
      403, 'REAUTH_REQUIRED', 'Quyền hoặc thông tin đăng nhập quản trị đã thay đổi.');
    const [target] = await tx.$queryRaw<{ tenantId: string | null }[]>`
      SELECT "tenantId" FROM "User" WHERE id = ${targetId}::uuid FOR UPDATE
    `;
    check(target, 404, 'ACCOUNT_NOT_FOUND', 'Tài khoản không còn trong hệ thống.');
    if (target.tenantId) {
      await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${target.tenantId}::uuid FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT "userId" FROM "LandlordProfile" WHERE "userId" = ${targetId}::uuid FOR UPDATE`;
    const result = await assessAccountDeletion(tx, targetId);
    check(!result.blockers.length, 409, 'ACCOUNT_DELETE_BLOCKED', result.blockers[0] ?? 'Tài khoản chưa đủ điều kiện xóa.');
    if ('replayMetadata' in result && result.replayMetadata) {
      await tx.$executeRaw`DELETE FROM public."RequestReplay" WHERE "actorId" = ${targetId}::uuid`;
    }
    if (result.draftProfile) await tx.landlordProfile.delete({ where: { userId: targetId } });
    await tx.user.delete({ where: { id: targetId } });
    if (result.tenantId) await tx.tenant.delete({ where: { id: result.tenantId } });
    await tx.auditLog.create({ data: {
      actorId, entityType: 'User', entityId: targetId, action: 'user.deleted',
      details: { reason: input.reason, role: result.account.role, result: 'DELETED' },
    } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2003', 'P2034'].includes(error.code)) {
      throw new ApiError(409, 'ACCOUNT_DELETE_RECHECK', 'Tài khoản hoặc dữ liệu liên quan vừa thay đổi. Hãy kiểm tra lại điều kiện xóa.');
    }
    throw error;
  });
}
