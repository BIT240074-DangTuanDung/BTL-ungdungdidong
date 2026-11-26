import { Prisma, type PrismaClient } from '@prisma/client';
import { invoiceTotal } from '../utils/invoice-total';

const billedAmount = Prisma.sql`i.rent + (i."electricityNew" - i."electricityOld") * i."electricityRate"
  + (i."waterNew" - i."waterOld") * i."waterRate" + i.other`;

// Invoices retain the billed rates and the actual receipt date. Older paid
// invoices may predate Payment records and must still count exactly once.
export function receivedByMonth(db: PrismaClient, ownerId?: string) {
  const scope = ownerId
    ? Prisma.sql`AND p."ownerId" = ${ownerId}::uuid`
    : Prisma.empty;
  return db.$queryRaw<
    { month: string; paidInvoices: number; amount: string }[]
  >(Prisma.sql`
    SELECT to_char(i."paidAt" AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS month,
      count(*)::int AS "paidInvoices",
      sum(${billedAmount})::text AS amount
    FROM "Invoice" i
    JOIN "Room" r ON r.id = i."roomId"
    JOIN "Property" p ON p.id = r."propertyId"
    WHERE i.status = 'paid' AND i."paidAt" IS NOT NULL ${scope}
    GROUP BY month ORDER BY month DESC
  `);
}

export type FinanceScope = { month?: string; year?: string; propertyId?: string; roomId?: string };

export function financePeriod({ month, year }: FinanceScope) {
  const fromPeriod = month ?? year + '-01';
  const toPeriod = month ?? year + '-12';
  const [startYear, startMonth] = fromPeriod.split('-').map(Number);
  const [endYear, endMonth] = toPeriod.split('-').map(Number);
  const start = Date.UTC(startYear, startMonth - 1, 1);
  const end = Date.UTC(endYear, endMonth, 1);
  return { fromPeriod, toPeriod,
    expenseRange: { gte: new Date(start), lt: new Date(end) },
    receiptRange: { gte: new Date(start - 7 * 3600_000), lt: new Date(end - 7 * 3600_000) } };
}

type Finance = { issued: string; received: string; expenses: string; net: string; outstanding: string; overdue: string; pending: string };

export async function landlordFinance(db: PrismaClient, ownerId: string, report: FinanceScope) {
  const { fromPeriod, toPeriod, receiptRange: { gte, lt } } = financePeriod(report);
  const scope = Prisma.sql`p."ownerId" = ${ownerId}::uuid
    ${report.propertyId ? Prisma.sql`AND p.id = ${report.propertyId}::uuid` : Prisma.empty}
    ${report.roomId ? Prisma.sql`AND r.id = ${report.roomId}::uuid` : Prisma.empty}`;
  const [summary] = await db.$queryRaw<Finance[]>(Prisma.sql`
    WITH billed AS (
      SELECT i.id, i.status, i."dueDate", round(${billedAmount}, 2) AS total
      FROM "Invoice" i JOIN "Room" r ON r.id = i."roomId" JOIN "Property" p ON p.id = r."propertyId"
      WHERE ${scope} AND i.period BETWEEN ${fromPeriod} AND ${toPeriod}
    ), balances AS (
      SELECT b.*, CASE WHEN b.status = 'paid' THEN 0 ELSE greatest(b.total - sums.confirmed, 0) END AS balance,
        CASE WHEN b.status = 'paid' THEN 0 ELSE sums.pending END AS pending
      FROM billed b CROSS JOIN LATERAL (
        SELECT COALESCE(sum(amount) FILTER (WHERE status = 'confirmed'), 0) AS confirmed,
          COALESCE(sum(amount) FILTER (WHERE status = 'pending'), 0) AS pending
        FROM "Payment" WHERE "invoiceId" = b.id AND status IN ('confirmed', 'pending')
      ) sums
    ), receipts AS (
      SELECT payment.amount FROM "Payment" payment JOIN "Invoice" i ON payment."invoiceId" = i.id
      JOIN "Room" r ON r.id = i."roomId" JOIN "Property" p ON p.id = r."propertyId"
      WHERE ${scope} AND payment.status = 'confirmed'
        AND payment."confirmedAt" >= ${gte} AND payment."confirmedAt" < ${lt}
      UNION ALL
      SELECT round(${billedAmount}, 2) FROM "Invoice" i
      JOIN "Room" r ON r.id = i."roomId" JOIN "Property" p ON p.id = r."propertyId"
      WHERE ${scope} AND i.status = 'paid' AND i."paidAt" >= ${gte} AND i."paidAt" < ${lt}
        AND NOT EXISTS (SELECT 1 FROM "Payment" payment WHERE payment."invoiceId" = i.id AND payment.status = 'confirmed')
    ), amounts AS (
      SELECT (SELECT COALESCE(sum(amount), 0) FROM receipts) AS received,
        (SELECT COALESCE(sum(e.amount), 0)
         FROM "OperatingExpense" e JOIN "Property" p ON p.id = e."propertyId"
         WHERE p."ownerId" = ${ownerId}::uuid AND e."deletedAt" IS NULL
           AND e."spentOn" >= (${fromPeriod} || '-01')::date
           AND e."spentOn" < (${toPeriod} || '-01')::date + interval '1 month'
           ${report.propertyId ? Prisma.sql`AND e."propertyId" = ${report.propertyId}::uuid` : Prisma.empty}
           ${report.roomId ? Prisma.sql`AND e."roomId" = ${report.roomId}::uuid` : Prisma.empty}) AS expenses
    )
    SELECT COALESCE(sum(total), 0)::text AS issued, (SELECT received::text FROM amounts) AS received,
      (SELECT expenses::text FROM amounts) AS expenses, (SELECT (received - expenses)::text FROM amounts) AS net,
      COALESCE(sum(balance), 0)::text AS outstanding, COALESCE(sum(pending), 0)::text AS pending,
      COALESCE(sum(balance) FILTER (WHERE "dueDate" < (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date), 0)::text AS overdue
    FROM balances
  `);
  return summary;
}

const financePageSize = 20;
export async function financeInvoices(db: PrismaClient, ownerId: string, report: FinanceScope, view: 'billed' | 'received', page: number) {
  const { fromPeriod, toPeriod, receiptRange } = financePeriod(report);
  const confirmed = { status: 'confirmed' } as const;
  const received = { ...confirmed, confirmedAt: receiptRange };
  const rows = await db.invoice.findMany({
    where: { room: { id: report.roomId, property: { id: report.propertyId, ownerId } },
      ...(view === 'billed' ? { period: { gte: fromPeriod, lte: toPeriod } } : {
      OR: [{ payments: { some: received } }, { status: 'paid', paidAt: receiptRange, payments: { none: confirmed } }],
    }) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * financePageSize, take: financePageSize + 1,
    select: {
      id: true, period: true, status: true, dueDate: true, paidAt: true, rent: true,
      electricityOld: true, electricityNew: true, electricityRate: true, waterOld: true, waterNew: true, waterRate: true,
      other: true, otherNote: true, room: { select: { code: true, property: { select: { name: true } } } },
      charges: { select: { name: true, quantity: true, unitPrice: true }, orderBy: { name: 'asc' } },
      payments: { where: view === 'received' ? received : { status: { in: ['confirmed', 'pending'] } },
        select: { id: true, amount: true, status: true, method: true, confirmedAt: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  return { hasMore: rows.length > financePageSize, items: rows.slice(0, financePageSize).map(row => ({
    id: row.id, period: row.period, status: row.status, dueDate: row.dueDate, paidAt: row.paidAt,
    roomCode: row.room.code, propertyName: row.room.property.name, total: invoiceTotal(row),
    rent: row.rent.toFixed(2), electricity: row.electricityNew.sub(row.electricityOld).mul(row.electricityRate).toFixed(2),
    water: row.waterNew.sub(row.waterOld).mul(row.waterRate).toFixed(2), other: row.other.toFixed(2), otherNote: row.otherNote,
    charges: row.charges.map(charge => ({ name: charge.name, amount: charge.quantity.mul(charge.unitPrice).toFixed(2) })),
    payments: row.payments.map(payment => ({ ...payment, amount: payment.amount.toFixed(2) })),
  })) };
}
