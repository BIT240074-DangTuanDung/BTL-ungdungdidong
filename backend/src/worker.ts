import { setTimeout as delay } from "node:timers/promises";
import { readConfig } from "./config/env";
import { prisma } from "./config/prisma";
import { processOverdueInvoices } from "./services/invoice-overdue";

const jobs = new Map<string, () => Promise<unknown>>([
  ["invoice-overdue", () => processOverdueInvoices(prisma)],
  ["listing-expiry", async () => {
    if (process.env.MARKETPLACE_ENABLED === "true") {
      await prisma.roomListing.updateMany({
        where: { status: "PUBLISHED", expiresAt: { lte: new Date() } },
        data: { status: "EXPIRED", version: { increment: 1 } },
      });
    }
  }],
]);

async function main() {
  const selected = new Set((process.env.SCHEDULED_JOBS ?? "").split(",").map(name => name.trim()).filter(Boolean));
  if (process.env.NODE_ENV === "test" || selected.size === 0) {
    console.log("Scheduled jobs disabled.");
    return;
  }
  for (const name of selected) {
    if (!jobs.has(name)) throw new Error("Invalid SCHEDULED_JOBS");
  }
  readConfig();
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await prisma.$connect();
    while (!shutdown.signal.aborted) {
      try {
        await delay(60_000, undefined, { signal: shutdown.signal });
      } catch (error) {
        if (shutdown.signal.aborted) break;
        throw error;
      }
      for (const name of selected) {
        if (shutdown.signal.aborted) break;
        try {
          await jobs.get(name)!();
        } catch {
          console.error(`Scheduled job failed: ${name}`);
        }
      }
    }
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    await prisma.$disconnect();
  }
}

void main().catch(() => {
  console.error("Worker failed. Check the job selection and backend configuration.");
  process.exitCode = 1;
});
