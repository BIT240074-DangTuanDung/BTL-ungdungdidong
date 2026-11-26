import type { Db } from './access';
import { check } from '../utils/errors';
import { vietnamDay } from './referrals';

export const roommateIssuedAction = 'invitation.roommate_issued';

export async function roommateIssuer(db: Db, invitationId: string) {
  return db.auditLog.findFirst({
    where: { entityType: 'TenantInvitation', entityId: invitationId, action: roommateIssuedAction },
    select: { actorId: true, actor: { select: { tenantId: true, role: true, disabled: true } } },
  });
}

export async function tenantCanInvite(db: Db, roomId: string, tenantId: string) {
  const today = new Date(vietnamDay() + 'T00:00:00.000Z');
  if (process.env.ROOM_RENTAL_BILLING === 'true') return !!await db.roomRental.findFirst({
    where: { roomId, payerTenantId: tenantId, endedAt: null, startDate: { lte: today },
      OR: [{ billingThrough: null }, { billingThrough: { gte: today } }],
      payer: { endedAt: null, startedAt: { lte: new Date() } },
      room: { status: 'occupied', property: { owner: { disabled: false, landlordProfile: { status: 'APPROVED' } } } },
    }, select: { id: true },
  });
  return !!await db.contract.findFirst({
    where: { roomId, tenantId, active: true, startDate: { lte: today },
      OR: [{ endDate: null }, { endDate: { gte: today } }], room: {
      status: 'occupied',
      property: { owner: { disabled: false, landlordProfile: { status: 'APPROVED' } } },
      tenancies: { some: { tenantId, endedAt: null } },
    } }, select: { id: true },
  });
}

export async function validateRoommateIssuer(db: Db, invitation: { id: string; roomId: string }, applicantId?: string) {
  const issuer = await roommateIssuer(db, invitation.id);
  if (!issuer) return null;
  const { tenantId, role, disabled } = issuer.actor;
  check(role === 'tenant' && !disabled && tenantId && tenantId !== applicantId
    && await tenantCanInvite(db, invitation.roomId, tenantId), 409, 'INVITATION_UNAVAILABLE', 'Mã mời đã hết hiệu lực hoặc không dùng được cho tài khoản này.');
  return issuer;
}
