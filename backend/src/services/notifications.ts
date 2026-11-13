import type { Prisma, PrismaClient } from "@prisma/client";
type Db = PrismaClient | Prisma.TransactionClient;

export async function notify(db: Db, input: {
  userId: string;
  eventKey: string;
  type: string;
  title: string;
  body: string;
  route?: string;
}) {
  try {
    await db.notification.upsert({
      where: { userId_eventKey: { userId: input.userId, eventKey: input.eventKey } },
      create: input,
      update: {},
    });
  } catch {
    console.error("Could not persist an in-app notification.");
  }
}
