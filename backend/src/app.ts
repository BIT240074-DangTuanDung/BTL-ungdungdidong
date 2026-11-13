import { adminRoutes } from "./routes/admin";
import { tenancyRoutes } from "./routes/tenancies";
import { marketplaceRoutes } from "./routes/marketplace";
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
export function createApp(
  db: PrismaClient,
  options: { origins?: string[]; sessions?: SessionStore; mediaDirectory?: string } = {},
) {
  const apiRevision = "host-property-registration-v1";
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
  app.get("/api/health", async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ data: { status: "ok", database: "connected", apiRevision } });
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
  app.use("/api/v1/tenancies", authenticate(db, sessions), tenancyRoutes(db));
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
