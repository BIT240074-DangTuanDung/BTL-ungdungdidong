import { adminRoutes } from "./routes/admin";
import { tenancyRoutes } from "./routes/tenancies";
import { marketplaceRoutes } from "./routes/marketplace";
import { campaignRoutes } from "./routes/campaigns";
import { referralRoutes } from "./routes/referrals";
import { contractTermsRoutes } from "./routes/contract-terms";
import { roomImageRoutes } from "./routes/room-images";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import type { PrismaClient } from "@prisma/client";
import { Sessions, type SessionStore } from "./services/sessions";
import { authRoutes } from "./routes/auth";
import { resourceRoutes } from "./routes/resources";
import { publicRoutes } from "./routes/public";
import { communityRoutes } from "./routes/community";
import { authenticate } from "./middlewares/auth";
import { ApiError, errorHandler } from "./utils/errors";
import { marketplaceEnabled } from './services/marketplace';
import { campaignsEnabled, campaignBillingEnabled } from './services/campaigns';
import { referralsEnabled, referralSettlementEnabled } from './services/referrals';
import { termsEnabled, termsReadable } from './services/contract-terms';
import { accountDeletionEnabled } from './services/account-deletion';
import { requestReplayAvailable } from './services/request-replay';
import { requestReplayRoutes } from './routes/request-replays';
import { contractSigningRoutes } from './routes/contract-signing';
import { contractSigningAvailable } from './services/contract-signing';
import { tenancyReviewsAvailable } from './services/tenancy-reviews';
import { tenancySigningAvailable, tenancySigningRoutes } from './routes/tenancy-signing';
import { roomRentalBilling } from './services/room-rentals';
export function createApp(
  db: PrismaClient,
  options: { origins?: string[]; sessions?: SessionStore; mediaDirectory?: string; release?: { environment: 'qa' | 'main'; build?: string } } = {},
) {
  const apiRevision = "api-only-v2";
  const app = express(),
    sessions = options.sessions ?? new Sessions();
  app.disable("x-powered-by");
  app.use(helmet());
  // Keep established clients and versioned clients on the same business handlers.
  app.use((req, _res, next) => {
    const [path, query] = req.url.split('?', 2);
    const search = query ? '?' + query : '';
    if (path === '/api/v1/rental-applications') req.url = '/api/inquiries' + search;
    if (/^\/api\/v1\/rental-applications\/[a-f\d-]{36}$/.test(path) && req.method === 'PATCH') req.url = path.replace('/api/v1/rental-applications/', '/api/inquiries/') + '/status' + search;
    if (/^\/api\/v1\/contract-change-requests(?:\/[a-f\d-]{36})?$/.test(path)) req.url = path.replace('/api/v1/contract-change-requests', '/api/rental-requests') + search;
    next();
  });
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || (options.origins ?? []).includes(origin))
          callback(null, true);
        else
          callback(new ApiError(403, "CORS_DENIED", "Origin is not allowed."));
      },
      credentials: false,
    }),
  );
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        error: { code: "RATE_LIMITED", message: "Too many requests." },
      },
    }),
  );
  app.use('/api', roomImageRoutes(db, sessions, options.mediaDirectory ?? process.env.MEDIA_DIRECTORY ?? 'uploads'));
  app.use(express.json({ limit: "64kb" }));
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  if (roomRentalBilling()) {
    app.get('/api/contracts', authenticate(db, sessions), (_req, res) => { res.json({ data: [] }); });
    app.use(/^\/api\/(?:v1\/)?(?:contracts|tenancy-signing|rental-requests)(?:\/|$)/i, (_req, _res, next) =>
      next(new ApiError(410, 'CONTRACTS_RETIRED', 'Chức năng này đã được thay bằng hồ sơ thuê phòng.')));
  }
  app.get("/api/health", async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      if (roomRentalBilling()) await db.roomRental.findFirst({ select: { id: true } });
      const [requestReplay, contractSigning, tenancyReviews, tenancySigning] = await Promise.all([
        requestReplayAvailable(db), !roomRentalBilling() && contractSigningAvailable(db), tenancyReviewsAvailable(db), !roomRentalBilling() && tenancySigningAvailable(db),
      ]);
      res.json({ data: { status: "ok", database: "connected", apiRevision, ...options.release, features: {
        marketplace: marketplaceEnabled(),
        campaigns: campaignsEnabled(), campaignBilling: campaignBillingEnabled(), promotionEngine: campaignsEnabled(),
        campaignSaveForReview: campaignsEnabled() && requestReplay,
        residentAdvertisementContacts: campaignsEnabled(),
        referralPrograms: referralsEnabled(), referralSettlement: referralsEnabled() && referralSettlementEnabled(),
        roomRentalBilling: roomRentalBilling(),
        contractTermsRead: !roomRentalBilling() && termsReadable(), contractTermsWrite: !roomRentalBilling() && termsEnabled(),
        roommateInvitations: true,
        invoiceRetrySafe: true,
        ...(tenancyReviews && { tenancyReviews: true }),
        ...(tenancySigning && { tenancySigning: true }),
        accountDeletion: accountDeletionEnabled(),
        ...(requestReplay && { requestReplay: true }),
        ...(contractSigning && { contractSigning: true }),
      } } });
    } catch {
      res
        .status(503)
        .json({
          error: {
            code: "DATABASE_UNAVAILABLE",
            message: "Database unavailable.",
          },
        });
    }
  });
  app.use("/api/auth", authRoutes(db, sessions));
  app.use("/api/v1/request-replays", authenticate(db, sessions), requestReplayRoutes(db));
  app.use("/api/v1/tenancies", authenticate(db, sessions), tenancyRoutes(db));
  app.use("/api/v1/tenancy-signing", authenticate(db, sessions), tenancySigningRoutes(db));
  app.use("/api/v1", campaignRoutes(db, sessions));
  app.use("/api/v1", referralRoutes(db, sessions));
  app.use("/api/v1/contracts", contractSigningRoutes(db, sessions));
  app.use("/api/v1/contracts", authenticate(db, sessions), contractTermsRoutes(db));
  app.use("/api/v1", marketplaceRoutes(db, sessions));
  app.use("/api/public", publicRoutes(db));
  app.use("/api/admin", authenticate(db, sessions), adminRoutes(db));
  app.use("/api", authenticate(db, sessions), communityRoutes(db));
  app.use("/api", authenticate(db, sessions), resourceRoutes(db));
  app.use((_req, _res, next) =>
    next(new ApiError(404, "NOT_FOUND", "Endpoint not found.")),
  );
  app.use(errorHandler);
  return app;
}
