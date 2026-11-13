import { Prisma, type PrismaClient } from '@prisma/client';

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
      sum(i.rent + (i."electricityNew" - i."electricityOld") * i."electricityRate"
        + (i."waterNew" - i."waterOld") * i."waterRate" + i.other)::text AS amount
    FROM "Invoice" i
    JOIN "Room" r ON r.id = i."roomId"
    JOIN "Property" p ON p.id = r."propertyId"
    WHERE i.status = 'paid' AND i."paidAt" IS NOT NULL ${scope}
    GROUP BY month ORDER BY month DESC
  `);
}
