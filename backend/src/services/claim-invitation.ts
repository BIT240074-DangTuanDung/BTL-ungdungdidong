import type { Prisma } from '@prisma/client';
import { check } from '../utils/errors';

export async function claimInvitation(tx: Prisma.TransactionClient, codeHash: string, tenantId: string, actorId: string, propertyId?: string) {
  const changed = await tx.tenantInvitation.updateMany({
    where: { codeHash, status: 'open', expiresAt: { gt: new Date() },
      owner: { disabled: false, landlordProfile: { status: 'APPROVED' } },
      ...(propertyId && { room: { propertyId } }) },
    data: { status: 'pending', tenantId },
  });
  check(changed.count === 1, 409, 'INVALID_CODE', propertyId
    ? 'Mã mời không thuộc nhà trọ đã chọn hoặc không còn hiệu lực.'
    : 'Mã mời không còn hiệu lực.');
  const row = await tx.tenantInvitation.findUniqueOrThrow({ where: { codeHash }, select: {
    id: true, status: true, createdAt: true, expiresAt: true, roomId: true, tenant: { select: { id: true, fullName: true } },
  } });
  await tx.auditLog.create({ data: { actorId, entityId: row.id, action: 'invitation.claimed', entityType: 'TenantInvitation' } });
  return row;
}
