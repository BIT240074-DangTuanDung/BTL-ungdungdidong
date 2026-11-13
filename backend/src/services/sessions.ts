import { createHash, randomBytes } from "node:crypto";
export type Session = { userId: string; expiresAt: number; credentialVersion: string };
export interface SessionStore {
  issue(userId: string, credentialVersion?: string, ttlMs?: number): { token: string; expiresIn: number } | Promise<{ token: string; expiresIn: number }>;
  read(token: string): Session | undefined | Promise<Session | undefined>;
  matchesCredential(token: string, credentialVersion: string): boolean | Promise<boolean>;
  revoke(token: string): void | Promise<void>;
  revokeUser(userId: string): void | Promise<void>;
}
export const hashSecret = (value: string) => createHash("sha256").update(value).digest("hex");

export class Sessions {
  private entries = new Map<string, Session>();
  constructor(
    private ttlMs = 3600000,
    private now = Date.now,
  ) {}
  private key(token: string) {
    return hashSecret(token);
  }
  issue(userId: string, credentialVersion = "", ttlMs = this.ttlMs) {
    for (const [key, value] of this.entries)
      if (value.expiresAt <= this.now()) this.entries.delete(key);
    if (this.entries.size >= 10000) throw new Error("Session capacity reached");
    const token = randomBytes(32).toString("base64url");
    this.entries.set(this.key(token), {
      userId,
      expiresAt: this.now() + ttlMs,
      credentialVersion: this.key(credentialVersion),
    });
    return { token, expiresIn: Math.floor(ttlMs / 1000) };
  }
  read(token: string) {
    const key = this.key(token),
      value = this.entries.get(key);
    if (!value || value.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return value;
  }
  matchesCredential(token: string, credentialVersion: string) {
    return this.read(token)?.credentialVersion === this.key(credentialVersion);
  }
  revoke(token: string) {
    this.entries.delete(this.key(token));
  }
  revokeUser(userId: string) {
    for (const [key, value] of this.entries)
      if (value.userId === userId) this.entries.delete(key);
  }
}

export class PrismaSessions implements SessionStore {
  constructor(private db: import("@prisma/client").PrismaClient, private ttlMs = 3600000, private now = Date.now) {}
  async issue(userId: string, credentialVersion = "", ttlMs = this.ttlMs) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(this.now() + ttlMs);
    await this.db.$transaction(async tx => {
      await tx.authSession.deleteMany({ where: { expiresAt: { lte: new Date(this.now()) } } });
      await tx.authSession.create({
        data: { userId, tokenHash: hashSecret(token), credentialVersion: hashSecret(credentialVersion), expiresAt },
      });
    });
    return { token, expiresIn: Math.floor(ttlMs / 1000) };
  }
  async read(token: string): Promise<Session | undefined> {
    const entry = await this.db.authSession.findUnique({
      where: { tokenHash: hashSecret(token) },
      select: { userId: true, expiresAt: true, credentialVersion: true, revokedAt: true },
    });
    if (!entry || entry.revokedAt || entry.expiresAt.getTime() <= this.now()) return undefined;
    return { userId: entry.userId, expiresAt: entry.expiresAt.getTime(), credentialVersion: entry.credentialVersion };
  }
  async matchesCredential(token: string, credentialVersion: string) {
    return (await this.read(token))?.credentialVersion === hashSecret(credentialVersion);
  }
  async revoke(token: string) {
    await this.db.authSession.updateMany({ where: { tokenHash: hashSecret(token), revokedAt: null }, data: { revokedAt: new Date(this.now()) } });
  }
  async revokeUser(userId: string) {
    await this.db.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(this.now()) } });
  }
}
