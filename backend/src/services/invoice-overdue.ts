import type { PrismaClient } from '@prisma/client';
import { lockRoom } from './access';
import { notify } from './notifications';
import { releaseResident, transactionOptions } from './rental';

const utcDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** Marks overdue bills, alerts the host, and closes an unpaid stay after 30 days without an accepted/pending reason. */
export async function processOverdueInvoices(db: PrismaClient, now = new Date()) {
  const today = utcDay(now);
  const candidates = await db.invoice.findMany({
    where: {
      status: { in: ['unpaid', 'overdue'] },
      dueDate: { lt: today },
      contract: { is: { active: true } },
    },
    select: { id: true, roomId: true, contractId: true, tenantId: true },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    take: 100,
  });
  let overdueCount = 0, removedCount = 0;
  for (const candidate of candidates) {
    const outcome = await db.$transaction(async tx => {
      await lockRoom(tx, candidate.roomId);
      const invoice = await tx.invoice.findUnique({ where: { id: candidate.id }, include: {
        room: { include: { property: { select: { ownerId: true } } } },
        tenant: { select: { fullName: true, user: { select: { id: true } } } },
      } });
      if (!invoice || invoice.status === 'paid' || invoice.dueDate >= today) return { overdue: false, removed: false };
      let becameOverdue = false;
      if (invoice.status === 'unpaid') {
        const changed = await tx.invoice.updateMany({ where: { id: invoice.id, status: 'unpaid' }, data: { status: 'overdue' } });
        if (changed.count === 1) {
          becameOverdue = true;
          await notify(tx, { userId: invoice.room.property.ownerId, eventKey: `invoice:${invoice.id}:overdue`, type: 'invoice', title: 'Hóa đơn quá hạn', body: `Hóa đơn kỳ ${invoice.period} của phòng ${invoice.room.code} đã quá hạn.`, route: `/invoice/${invoice.id}` });
          if (invoice.tenant.user) await notify(tx, { userId: invoice.tenant.user.id, eventKey: `invoice:${invoice.id}:overdue:tenant`, type: 'invoice', title: 'Hóa đơn đã quá hạn', body: `Hóa đơn phòng ${invoice.room.code}, kỳ ${invoice.period} đã quá hạn. Nếu có lý do, hãy gửi giải trình để chủ trọ xem xét.`, route: `/invoice/${invoice.id}` });
        }
      }
      const removeAfter = new Date(invoice.dueDate);
      removeAfter.setUTCDate(removeAfter.getUTCDate() + 30);
      if (removeAfter > today) return { overdue: becameOverdue, removed: false };
      const explanation = await tx.invoiceLatePaymentReason.findUnique({ where: { invoiceId: invoice.id }, select: { status: true } });
      if (explanation && explanation.status !== 'rejected') return { overdue: becameOverdue, removed: false };
      const pendingPayment = await tx.payment.findFirst({ where: { invoiceId: invoice.id, status: 'pending' }, select: { id: true } });
      if (pendingPayment) return { overdue: becameOverdue, removed: false };
      const contract = await tx.contract.findFirst({ where: { id: invoice.contractId, roomId: invoice.roomId, tenantId: invoice.tenantId, active: true } });
      const stay = await tx.tenancy.findFirst({ where: { roomId: invoice.roomId, tenantId: invoice.tenantId, endedAt: null }, select: { id: true } });
      if (!contract || !stay) return { overdue: becameOverdue, removed: false };
      const endDate = contract.startDate >= today ? contract.startDate : today;
      const changed = await tx.contract.updateMany({ where: { id: contract.id, active: true }, data: { active: false, endDate } });
      if (!changed.count) return { overdue: becameOverdue, removed: false };
      await releaseResident(tx, invoice.roomId, invoice.tenantId);
      await tx.rentalRequest.updateMany({ where: { contractId: contract.id, status: 'pending' }, data: { status: 'cancelled' } });
      await tx.inquiry.updateMany({ where: { roomId: invoice.roomId, status: 'accepted', user: { tenantId: invoice.tenantId } }, data: { status: 'cancelled' } });
      await tx.auditLog.create({ data: { actorId: invoice.room.property.ownerId, action: 'tenancy.ended_overdue', entityType: 'Invoice', entityId: invoice.id, details: { tenantId: invoice.tenantId, roomId: invoice.roomId, dueDate: invoice.dueDate.toISOString().slice(0, 10) } } });
      const message = `Lưu trú của ${invoice.tenant.fullName} tại phòng ${invoice.room.code} đã tự động kết thúc vì hóa đơn quá hạn hơn 30 ngày và không có lý do được chấp nhận.`;
      await notify(tx, { userId: invoice.room.property.ownerId, eventKey: `invoice:${invoice.id}:stay-ended`, type: 'invoice', title: 'Đã kết thúc lưu trú do quá hạn', body: message, route: `/invoice/${invoice.id}` });
      if (invoice.tenant.user) await notify(tx, { userId: invoice.tenant.user.id, eventKey: `invoice:${invoice.id}:stay-ended`, type: 'invoice', title: 'Lưu trú đã kết thúc', body: `Lưu trú tại phòng ${invoice.room.code} đã kết thúc do hóa đơn quá hạn hơn 30 ngày và không có lý do được chấp nhận. Hãy liên hệ chủ trọ nếu cần hỗ trợ.`, route: `/invoice/${invoice.id}` });
      return { overdue: becameOverdue, removed: true };
    }, transactionOptions);
    if (outcome.overdue) overdueCount += 1;
    if (outcome.removed) removedCount += 1;
  }
  return { overdueCount, removedCount };
}
