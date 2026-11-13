import { readConfig } from "./config/env";
import { prisma } from "./config/prisma";
import { createApp } from "./app";
import { PrismaSessions } from "./services/sessions";
import { JwtSessions } from './services/jwt-sessions';
import { closeExpiredContracts } from "./services/contract-expiry";
import { processOverdueInvoices } from "./services/invoice-overdue";
async function main() {
  const config = readConfig();
  await prisma.$connect();
  const app = createApp(prisma, {
    origins: config.CORS_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    sessions: process.env.JWT_SECRET ? new JwtSessions(prisma, process.env.JWT_SECRET) : new PrismaSessions(prisma, config.SESSION_TTL_SECONDS * 1000),
  });
  const server = app.listen(config.PORT, config.HOST, () =>
    console.log("TroHome API listening on port " + config.PORT),
  );
  const expiryTimer = setInterval(() => {
    void closeExpiredContracts(prisma).catch(() => console.error("Contract expiry job failed."));
    void processOverdueInvoices(prisma).catch(() => console.error("Overdue invoice job failed."));
    if (process.env.MARKETPLACE_ENABLED === 'true') void prisma.roomListing.updateMany({ where: { status: 'PUBLISHED', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED', version: { increment: 1 } } }).catch(() => console.error('Listing expiry job failed.'));
  }, 60_000);
  expiryTimer.unref();
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearInterval(expiryTimer);
    const timer = setTimeout(() => {
      server.closeAllConnections();
      void prisma.$disconnect().finally(() => process.exit(1));
    }, 10000);
    timer.unref();
    server.close(() => {
      void prisma.$disconnect().finally(() => {
        clearTimeout(timer);
        process.exit(0);
      });
    });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Cổng ${config.PORT} đang được một backend khác sử dụng. Hãy dừng backend cũ hoặc chỉ chạy một lệnh khởi động.`);
    } else if (error.code === "EADDRNOTAVAIL") {
      console.error(`Địa chỉ HOST=${config.HOST} không có trên máy này. Hãy đặt HOST=0.0.0.0 trong backend/.env.`);
    } else {
      console.error(`Backend không thể mở cổng ${config.PORT} (mã lỗi: ${error.code ?? "không xác định"}).`);
    }
    void prisma.$disconnect().finally(() => process.exit(1));
  });
}
void main().catch(async (error: unknown) => {
  const detail = error instanceof Error ? error.message : String(error);
  const safeDetail = detail.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@/\s]+@/gi, "$1[REDACTED]@");
  console.error("Backend startup failed:", safeDetail);
  await prisma.$disconnect();
  process.exitCode = 1;
});
