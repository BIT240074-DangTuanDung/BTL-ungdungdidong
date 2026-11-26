import type { Request, RequestHandler } from "express";
import type { PrismaClient, User } from "@prisma/client";
import { ApiError } from "../utils/errors";
import { hashSecret, type SessionStore } from "../services/sessions";
export type Actor = Pick<User, "id" | "role" | "tenantId">;
declare module "express-serve-static-core" {
  interface Locals {
    actor: Actor;
    token: string;
  }
}
export function bearerToken(req: Request) {
  return /^Bearer ([A-Za-z0-9_.-]{43,4096})$/.exec(req.headers.authorization ?? "")?.[1];
}
export function authenticate(
  db: PrismaClient,
  sessions: SessionStore,
): RequestHandler {
  return async (req, res, next) => {
    const token = bearerToken(req);
    const session = token && await sessions.read(token);
    if (!token || !session)
      throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired session.");
    const user = await db.user.findUnique({
      where: { id: session.userId },
      select: { id: true, role: true, tenantId: true, passwordHash: true, disabled: true },
    });
    if (!user || user.disabled) throw new ApiError(401, "UNAUTHORIZED", "Invalid session.");
    if (session.credentialVersion !== hashSecret(user.passwordHash ?? ""))
      throw new ApiError(
        401,
        "UNAUTHORIZED",
        "Credentials changed; sign in again.",
      );
    res.locals.actor = {
      id: user.id,
      role: user.role,
      tenantId: user.tenantId,
    };
    res.locals.token = token;
    next();
  };
}
export const hostOnly: RequestHandler = (_req, res, next) => {
  if (res.locals.actor.role !== "host")
    throw new ApiError(403, "FORBIDDEN", "Host access required.");
  next();
};
