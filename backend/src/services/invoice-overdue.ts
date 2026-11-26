import { Prisma, type PrismaClient } from '@prisma/client';
import { lockRoom } from './access';

const pageSize = 100;

export async function processOverdueInvoices(db: PrismaClient, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const threshold = new Date(today);
  threshold.setUTCDate(threshold.getUTCDate() - 30);

  // Fix the scan window using the database clock. New invoices can wait for the next run.
  const [{ startedAt }] = await db.$queryRaw<{ startedAt: Date }[]>`SELECT statement_timestamp() AS "startedAt"`;
  let after: string | undefined;
  let overdueCount = 0;
  let warningCount = 0;

  for (;;) {
    // Skip previously delivered milestones before locking rooms. The UUID key never
    // moves when a payment, due date or status changes.
    const page: { id: string; roomId: string }[] = await db.$queryRaw`
      SELECT i.id, i."roomId" FROM "Invoice" i
      JOIN "Room" r ON r.id = i."roomId"
      JOIN "Property" p ON p.id = r."propertyId"
      WHERE i."createdAt" <= ${startedAt} AND i."dueDate" < ${today}
        ${after ? Prisma.sql`AND i.id > ${after}::uuid` : Prisma.empty}
        AND (i.status = 'unpaid' OR (i.status = 'overdue' AND i."dueDate" <= ${threshold}
          AND NOT EXISTS (SELECT 1 FROM "Notification" n WHERE n."userId" = p."ownerId"
            AND n."eventKey" = 'invoice:' || i.id::text || ':overdue-30')))
      ORDER BY i.id LIMIT ${pageSize}`;

    for (const candidate of page) {
      const result = await db.$transaction(async tx => {
        // Payment confirmation uses the same lock. Re-read after acquiring it.
        await lockRoom(tx, candidate.roomId);
        const invoice = await tx.invoice.findUnique({
          where: { id: candidate.id },
          select: {
            status: true, dueDate: true, period: true,
            room: { select: { code: true, property: { select: { ownerId: true } } } },
            tenant: { select: { user: { select: { id: true } } } },
            payments: { where: { status: 'pending' }, select: { id: true }, take: 1 },
            latePaymentReason: { select: { status: true } },
          },
        });
        if (!invoice || invoice.status === 'paid' || invoice.dueDate >= today) return;
        const { id } = candidate;
        const ownerId = invoice.room.property.ownerId;
        const route = `/invoice/${id}`;
        const subject = `Hóa đơn kỳ ${invoice.period} của phòng ${invoice.room.code}`;
        const newlyOverdue = invoice.status === 'unpaid';
        if (newlyOverdue) {
          await tx.invoice.update({ where: { id }, data: { status: 'overdue' } });
          const notice = { userId: ownerId, eventKey: `invoice:${id}:overdue`, type: 'invoice',
            title: 'Hóa đơn quá hạn', body: `${subject} đã quá hạn.`, route };
          const notices = [notice];
          if (invoice.tenant.user) notices.push({ ...notice, userId: invoice.tenant.user.id,
            eventKey: `invoice:${id}:overdue:tenant`, body: `${notice.body} Nếu có lý do, hãy gửi giải trình để chủ trọ xem xét.` });
          await tx.notification.createMany({ data: notices, skipDuplicates: true });
        }

        let warnings = 0;
        if (invoice.dueDate <= threshold) {
          const message = [`${subject} đã quá hạn từ 30 ngày.`];
          if (invoice.payments.length) message.push('Có khoản thanh toán đang chờ xác nhận.');
          if (invoice.latePaymentReason?.status === 'pending') message.push('Có giải trình đang chờ xem xét.');
          message.push('Vui lòng kiểm tra hóa đơn và quyết định bước xử lý tiếp theo.');
          const inserted = await tx.notification.createMany({ data: {
            userId: ownerId, eventKey: `invoice:${id}:overdue-30`, type: 'invoice',
            title: 'Cảnh báo hóa đơn quá hạn 30 ngày', body: message.join(' '), route,
          }, skipDuplicates: true });
          warnings = inserted.count;
        }
        return { newlyOverdue, warnings };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
      if (result?.newlyOverdue) overdueCount++;
      warningCount += result?.warnings ?? 0;
    }
    if (page.length < pageSize) break;
    after = page[page.length - 1].id;
  }
  return { overdueCount, warningCount };
}
