import type { Prisma } from '@prisma/client';
import { check } from '../utils/errors';
import { lockTenant } from './referrals';
import { validateRoommateIssuer } from './roommate-invitations';
import { notify } from './notifications';

export async function claimInvitation(tx: Prisma.TransactionClient, codeHash: string, tenantId: string, actorId: string, propertyId?: string) {
  const invitation = await tx.tenantInvitation.findFirst({
    where: { codeHash, status: 'open', expiresAt: { gt: new Date() },
      ...(propertyId && { room: { propertyId } }) }, select: { id: true, roomId: true, ownerId: true },
  });
  const issuer = invitation && await validateRoommateIssuer(tx, invitation, tenantId);
  if (issuer && invitation) {
    await lockTenant(tx, tenantId);
    const [current, pending] = await Promise.all([
      tx.tenancy.findFirst({ where: { tenantId, endedAt: null }, select: { id: true } }),
      tx.tenantInvitation.findFirst({ where: { roomId: invitation.roomId, tenantId, status: 'pending',
        expiresAt: { gt: new Date() } }, select: { id: true } }),
    ]);
    check(!current && !pending, 409, 'INVITATION_ALREADY_LINKED', current
      ? 'Bạn đang lưu trú ở một phòng. Hãy xử lý việc chuyển đi trước.' : 'Bạn đã gửi yêu cầu cho phòng này.');
  }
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
  if (issuer && invitation) await notify(tx, { userId: invitation.ownerId, eventKey: 'roommate:' + row.id + ':pending',
    type: 'rental_request', title: 'Có yêu cầu thêm người ở cùng', body: 'Mở Quản lý phòng để xem và xử lý yêu cầu.',
    route: '/rooms' });
  return row;
}
