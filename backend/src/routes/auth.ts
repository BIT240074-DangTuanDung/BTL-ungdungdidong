import { Router } from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import type { SessionStore } from "../services/sessions";
import { authenticate, bearerToken } from "../middlewares/auth";
import { ApiError, check } from "../utils/errors";
import { password, username, text, phone, profileBody, pageQuery, paging } from "../validators";
import { publicUser } from "../services/access";
import { emailDeliveryReady, sendActionEmail } from "../services/email";
import { marketplaceEnabled } from '../services/marketplace';
import { JwtSessions } from '../services/jwt-sessions';
import { hashSecret } from '../services/sessions';
import { claimInvitation } from '../services/claim-invitation';
// One valid hash for constant-work comparisons when a username does not exist.
const dummyHash = bcrypt.hash("dummy-password-never-used", 12);
const emailAddress = z.string().trim().email().max(254).transform(value => value.toLowerCase());
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const actionUrl = (route: string, token: string) => `${process.env.APP_LINK_BASE ?? "hethongquanlytro://"}${route}?token=${encodeURIComponent(token)}`;

export function authRoutes(db: PrismaClient, sessions: SessionStore) {
  const r = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: { code: "RATE_LIMITED", message: "Too many attempts; try later." },
    },
  });
  const refreshLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Máy chủ đang giới hạn gia hạn phiên. Vui lòng thử lại sau.' } },
  });
  r.get('/registration-properties', async (req, res) => {
    const data = await db.property.findMany({
      where: { owner: { disabled: false, landlordProfile: { status: 'APPROVED' } } },
      select: { id: true, name: true, owner: { select: { landlordProfile: { select: { displayName: true } } } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }], ...paging(pageQuery.parse(req.query)),
    });
    res.json({ data });
  });
  r.post("/register", limiter, async (req, res) => {
    const input = z
      .object({ username, password, fullName: text, phone, email: emailAddress, role: z.enum(["host", "tenant"]).default("tenant"),
        propertyAddress: z.string().trim().min(5).max(500).optional(), propertyRoomCount: z.number().int().min(1).max(10000).optional(),
        invitation: z.object({ propertyId: z.string().uuid(), code: z.string().trim().regex(/^[\da-f]{32}$/i) }).strict().optional() })
      .strict()
      .parse(req.body);
    check(!input.invitation || input.role === 'tenant', 400, 'TENANT_REQUIRED', 'Mã mời dành cho người thuê.');
    check(input.role !== 'host' || (input.propertyAddress && input.propertyRoomCount), 400, 'PROPERTY_REQUIRED', 'Chủ trọ cần khai báo địa chỉ và số phòng khu trọ.');
    check(input.role !== 'tenant' || (!input.propertyAddress && input.propertyRoomCount === undefined), 400, 'TENANT_FIELDS', 'Thông tin khu trọ chỉ dành cho tài khoản chủ trọ.');
    const passwordHash = await bcrypt.hash(input.password, 12);
    let user;
    try {
      user = await db.$transaction(async (tx) => {
      const account = await tx.user.create({
        data: {
          username: input.username,
          passwordHash,
          fullName: input.fullName,
          phone: input.phone,
          email: input.email,
          role: input.role,
          ...(input.role === "host"
            ? { landlordProfile: { create: { displayName: input.fullName, status: "PENDING" as const } } }
            : { tenant: { create: { fullName: input.fullName, phone: input.phone } } }),
        },
        select: publicUser,
      });
      if (input.invitation) {
        check(account.tenantId, 409, 'TENANT_REQUIRED', 'Chưa tạo được hồ sơ người thuê.');
        await claimInvitation(tx, tokenHash(input.invitation.code.toLowerCase()), account.tenantId, account.id, input.invitation.propertyId);
      }
      if (input.role === 'host') {
        await tx.property.create({ data: {
          ownerId: account.id,
          name: `Khu trọ ${input.fullName}`,
          address: input.propertyAddress!,
          registeredRoomCount: input.propertyRoomCount!,
        } });
      }
        return account;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = Array.isArray(error.meta?.target) ? error.meta.target.map(String) : [String(error.meta?.target ?? '')];
        if (target.includes('username')) throw new ApiError(409, 'USERNAME_TAKEN', 'Tên đăng nhập này đã được sử dụng. Hãy đăng nhập hoặc chọn tên khác.');
        if (target.includes('email')) throw new ApiError(409, 'EMAIL_TAKEN', 'Email này đã được dùng cho tài khoản khác. Hãy đăng nhập hoặc dùng email khác.');
        throw new ApiError(409, 'ACCOUNT_CONFLICT', 'Thông tin tài khoản đã tồn tại. Hãy đăng nhập hoặc kiểm tra lại tên đăng nhập và email.');
      }
      throw error;
    }
    if (!emailDeliveryReady()) {
      res.status(201).json({ data: { ...user, emailVerificationSent: false, emailDeliveryMessage: "Máy chủ chưa cấu hình gửi email xác minh." } });
      return;
    }
    let emailVerificationSent = false;
    try {
      await sendVerification(user.id, input.email);
      emailVerificationSent = true;
    } catch {
      // The account is already committed. Report successful registration with a resend path.
      console.error('Registration email verification could not be sent.');
    }
    res.status(201).json({ data: { ...user, emailVerificationSent,
      ...(emailVerificationSent ? {} : { emailDeliveryMessage: 'Chưa gửi được email xác minh. Bạn có thể yêu cầu gửi lại.' }) } });
  });

  r.post("/password-reset/request", limiter, async (req, res) => {
    const { email } = z.object({ email: emailAddress }).strict().parse(req.body);
    if (!emailDeliveryReady()) throw new ApiError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured on this server.");
    const user = await db.user.findUnique({ where: { email }, select: { id: true, emailVerifiedAt: true, disabled: true } });
    if (user && user.emailVerifiedAt && !user.disabled) {
      const rawToken = randomBytes(32).toString("base64url");
      const digest = tokenHash(rawToken);
      await db.passwordReset.create({ data: { userId: user.id, purpose: "password_reset", tokenHash: digest, expiresAt: new Date(Date.now() + 30 * 60 * 1000) } });
      try {
        await sendActionEmail({ to: email, subject: "Đặt lại mật khẩu ThuêTrọ", action: "đặt lại mật khẩu", url: actionUrl("auth/reset-password", rawToken) });
        await db.passwordReset.updateMany({ where: { userId: user.id, purpose: "password_reset", tokenHash: { not: digest }, usedAt: null }, data: { usedAt: new Date() } });
      } catch {
        await db.passwordReset.updateMany({ where: { userId: user.id, purpose: "password_reset", tokenHash: digest, usedAt: null }, data: { usedAt: new Date() } });
        console.error("Password reset email delivery failed.");
      }
    }
    res.json({ data: { message: "Nếu email đã xác minh thuộc một tài khoản đang hoạt động, liên kết đặt lại sẽ được gửi." } });
  });

  r.post("/verify-email", limiter, async (req, res) => {
    const { token } = z.object({ token: z.string().min(32).max(100) }).strict().parse(req.body);
    const digest = tokenHash(token);
    const result = await db.$transaction(async tx => {
      const entry = await tx.passwordReset.findFirst({ where: { tokenHash: digest, purpose: "email_verification", usedAt: null, expiresAt: { gt: new Date() } } });
      check(entry, 400, "INVALID_TOKEN", "This email link is invalid or expired.");
      const consumed = await tx.passwordReset.updateMany({ where: { id: entry.id, usedAt: null, purpose: "email_verification", expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
      check(consumed.count === 1, 400, "INVALID_TOKEN", "This email link is invalid or expired.");
      await tx.user.update({ where: { id: entry.userId }, data: { emailVerifiedAt: new Date() } });
      return true;
    });
    res.json({ data: { verified: result } });
  });

  r.post("/password-reset/complete", limiter, async (req, res) => {
    const { token, newPassword } = z.object({ token: z.string().min(32).max(100), newPassword: password }).strict().parse(req.body);
    const digest = tokenHash(token);
    const newHash = await bcrypt.hash(newPassword, 12);
    await db.$transaction(async tx => {
      const entry = await tx.passwordReset.findFirst({ where: { tokenHash: digest, purpose: "password_reset", usedAt: null, expiresAt: { gt: new Date() } } });
      check(entry, 400, "INVALID_TOKEN", "This password link is invalid or expired.");
      const consumed = await tx.passwordReset.updateMany({ where: { id: entry.id, usedAt: null, purpose: "password_reset", expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
      check(consumed.count === 1, 400, "INVALID_TOKEN", "This password link is invalid or expired.");
      await tx.user.update({ where: { id: entry.userId }, data: { passwordHash: newHash } });
      await tx.authSession.updateMany({ where: { userId: entry.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    res.status(204).end();
  });
  r.post(["/login", "/admin-login"], limiter, async (req, res) => {
    const input = z.object({ username: z.string().trim().min(3).max(254), password, rememberMe: z.boolean().default(false) }).strict().parse(req.body);
    const identifier = input.username.toLowerCase();
    const candidates = await db.user.findMany({
      where: { OR: [{ username: identifier }, { email: identifier }, { phone: input.username.trim() }] },
      take: 3,
    });
    const user = candidates.length === 1 ? candidates[0] : undefined;
    const valid = await bcrypt.compare(
      input.password,
      user?.passwordHash ?? (await dummyHash),
    );
    check(user && !user.disabled && valid, 401, "UNAUTHORIZED", "Invalid username or password.");
    const adminLogin = /^\/admin-login\/?$/i.test(req.path);
    check(!adminLogin || user.role === 'admin', 403, 'FORBIDDEN', 'Chỉ tài khoản Admin được đăng nhập trang quản trị.');
    check(!marketplaceEnabled() || adminLogin || user.role !== 'admin', 403, 'ADMIN_WEBSITE_REQUIRED', 'Vui lòng đăng nhập bằng website quản trị.');
    const standardTtlMs = Number(process.env.SESSION_TTL_SECONDS ?? 3600) * 1000;
    const rememberTtlMs = 30 * 24 * 60 * 60 * 1000;
    const ttl = input.rememberMe ? rememberTtlMs : standardTtlMs;
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      res.json({ data: await sessions.issue(user.id, user.passwordHash, ttl) });
      return;
    }
    const data = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR SHARE`;
      const current = await tx.user.findUnique({ where: { id: user.id }, select: { disabled: true, passwordHash: true, role: true } });
      check(current && !current.disabled && current.passwordHash === user.passwordHash && current.role === user.role,
        401, 'UNAUTHORIZED', 'Tên đăng nhập hoặc mật khẩu không đúng.');
      const session = await new JwtSessions(tx as PrismaClient, secret).issue(user.id, user.passwordHash, ttl);
      const refreshToken = randomBytes(32).toString('base64url');
      await tx.authSession.create({ data: { userId: user.id, tokenHash: hashSecret(refreshToken), credentialVersion: hashSecret(user.passwordHash),
        deviceLabel: 'refresh', expiresAt: new Date(Date.now() + ttl) } });
      return { ...session, refreshToken };
    });
    res.json({ data });
  });
  r.post('/refresh', refreshLimit, async (req, res) => {
    check(process.env.JWT_SECRET, 400, 'JWT_DISABLED', 'JWT chưa được cấu hình.');
    const { refreshToken } = z.object({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict().parse(req.body);
    const data = await db.$transaction(async tx => {
      const entry = await tx.authSession.findUnique({ where: { tokenHash: hashSecret(refreshToken) } });
      check(entry && entry.deviceLabel === 'refresh' && !entry.revokedAt && entry.expiresAt > new Date(), 401, 'UNAUTHORIZED', 'Phiên đã hết hạn.');
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${entry.userId}::uuid FOR SHARE`;
      const user = await tx.user.findUnique({ where: { id: entry.userId }, select: { id: true, disabled: true, passwordHash: true } });
      check(user && !user.disabled && entry.credentialVersion === hashSecret(user.passwordHash), 401, 'UNAUTHORIZED', 'Phiên không hợp lệ.');
      const consumed = await tx.authSession.updateMany({ where: { id: entry.id, revokedAt: null }, data: { revokedAt: new Date() } });
      check(consumed.count === 1, 401, 'UNAUTHORIZED', 'Phiên đã được sử dụng.');
      const nextRefresh = randomBytes(32).toString('base64url');
      await tx.authSession.create({ data: { userId: user.id, tokenHash: hashSecret(nextRefresh), credentialVersion: entry.credentialVersion, deviceLabel: 'refresh', expiresAt: entry.expiresAt } });
      const access = await new JwtSessions(tx as PrismaClient, process.env.JWT_SECRET!).issue(user.id, user.passwordHash);
      return { ...access, refreshToken: nextRefresh };
    });
    res.json({ data });
  });
  r.post('/logout', async (req, res) => {
    const { refreshToken } = z.strictObject({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }).parse(req.body ?? {});
    const token = bearerToken(req);
    const access = token ? await sessions.read(token) : undefined;
    if (refreshToken && process.env.JWT_SECRET) {
      const tokenHash = hashSecret(refreshToken);
      const entry = await db.authSession.findUnique({
        where: { tokenHash }, select: { userId: true, deviceLabel: true, expiresAt: true, revokedAt: true },
      });
      const usable = entry?.deviceLabel === 'refresh' && !entry.revokedAt && entry.expiresAt > new Date();
      if (usable && (!access || access.userId === entry.userId)) {
        const tokens = token ? [tokenHash, hashSecret(token)] : [tokenHash];
        await db.authSession.updateMany({
          where: { userId: entry.userId, tokenHash: { in: tokens }, revokedAt: null }, data: { revokedAt: new Date() },
        });
        res.status(204).end();
        return;
      }
    }
    check(token && access, 401, 'UNAUTHORIZED', 'Phiên đã hết hạn.');
    await sessions.revoke(token);
    res.status(204).end();
  });
  r.use(authenticate(db, sessions));
  async function sendVerification(userId: string, email: string) {
    const rawToken = randomBytes(32).toString("base64url");
    const digest = tokenHash(rawToken);
    await db.passwordReset.create({ data: { userId, purpose: "email_verification", tokenHash: digest, expiresAt: new Date(Date.now() + 30 * 60 * 1000) } });
    try {
      await sendActionEmail({ to: email, subject: "Xác minh email ThuêTrọ", action: "xác minh email", url: actionUrl("auth/verify-email", rawToken) });
    } catch (error) {
      await db.passwordReset.updateMany({ where: { userId, purpose: "email_verification", tokenHash: digest, usedAt: null }, data: { usedAt: new Date() } });
      throw error;
    }
    await db.passwordReset.updateMany({ where: { userId, purpose: "email_verification", tokenHash: { not: digest }, usedAt: null }, data: { usedAt: new Date() } });
  }
  r.post("/email-verification/request", limiter, async (_req, res) => {
    const user = await db.user.findUnique({ where: { id: res.locals.actor.id }, select: { id: true, email: true, emailVerifiedAt: true } });
    check(user?.email, 400, "EMAIL_REQUIRED", "Thêm địa chỉ email vào tài khoản trước khi yêu cầu xác minh.");
    if (user.emailVerifiedAt) { res.json({ data: { verified: true } }); return; }
    if (!emailDeliveryReady()) throw new ApiError(503, 'EMAIL_NOT_CONFIGURED', 'Máy chủ chưa cấu hình gửi email xác minh.');
    await sendVerification(user.id, user.email);
    res.json({ data: { verified: false, sent: true } });
  });
  r.get("/me", async (_req, res) => {
    res.json({
      data: await db.user.findUnique({
        where: { id: res.locals.actor.id },
        select: { ...publicUser, email: true, emailVerifiedAt: true },
      }),
    });
  });
  r.patch("/me", async (req, res) => {
    const input = profileBody.parse(req.body);
    const user = await db.$transaction(async (tx) => {
      const existing = await tx.user.findUniqueOrThrow({ where: { id: res.locals.actor.id }, select: { email: true } });
      const updated = await tx.user.update({
        where: { id: res.locals.actor.id },
        data: { ...input, ...(input.email !== undefined && input.email !== existing.email ? { emailVerifiedAt: null } : {}) },
        select: { ...publicUser, email: true, emailVerifiedAt: true },
      });
      if (input.email !== undefined && input.email !== existing.email) {
        await tx.passwordReset.updateMany({ where: { userId: updated.id, purpose: "email_verification", usedAt: null }, data: { usedAt: new Date() } });
      }
      if (updated.tenantId)
        await tx.tenant.update({
          where: { id: updated.tenantId },
          data: { ...(input.fullName !== undefined ? { fullName: input.fullName } : {}), ...(input.phone !== undefined ? { phone: input.phone } : {}) },
        });
      return updated;
    });
    res.json({ data: user });
  });
  r.post("/change-password", limiter, async (req, res) => {
    const input = z
      .object({ currentPassword: password, newPassword: password })
      .strict()
      .parse(req.body);
    const user = await db.user.findUniqueOrThrow({
      where: { id: res.locals.actor.id },
    });
    check(
      await bcrypt.compare(input.currentPassword, user.passwordHash),
      401,
      "UNAUTHORIZED",
      "Current password is incorrect.",
    );
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    const changed = await db.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash },
      data: { passwordHash },
    });
    check(changed.count === 1);
    await sessions.revokeUser(user.id);
    res.status(204).end();
  });
  return r;
}
