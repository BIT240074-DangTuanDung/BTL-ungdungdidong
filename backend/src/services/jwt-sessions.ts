import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { hashSecret, type Session, type SessionStore } from './sessions';

// JWTs remain revocable: every authenticated request also validates its DB session.
export class JwtSessions implements SessionStore {
  private key: Uint8Array;
  constructor(
    private db: PrismaClient,
    secret: string,
    private ttlMs = 15 * 60 * 1000,
  ) {
    if (Buffer.byteLength(secret) < 32)
      throw new Error('JWT_SECRET must contain at least 32 bytes.');
    this.key = new TextEncoder().encode(secret);
  }
  async issue(userId: string, credentialVersion = '', ttlMs = this.ttlMs) {
    // Even remembered logins receive short-lived access tokens; refresh is separate.
    const duration = Math.min(ttlMs, this.ttlMs);
    const expiresAt = new Date(Date.now() + duration);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('trohome-api')
      .setAudience('trohome-clients')
      .setSubject(userId)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.key);
    await this.db.authSession.create({
      data: {
        userId,
        tokenHash: hashSecret(token),
        credentialVersion: hashSecret(credentialVersion),
        expiresAt,
      },
    });
    return { token, expiresIn: Math.floor(duration / 1000) };
  }
  async read(token: string): Promise<Session | undefined> {
    let subject: string | undefined;
    try {
      const result = await jwtVerify(token, this.key, {
        algorithms: ['HS256'],
        issuer: 'trohome-api',
        audience: 'trohome-clients',
        requiredClaims: ['sub', 'jti', 'iat', 'exp'],
      });
      subject = result.payload.sub;
    } catch {
      return undefined;
    }
    const entry = await this.db.authSession.findUnique({
      where: { tokenHash: hashSecret(token) },
    });
    if (
      !entry ||
      entry.userId !== subject ||
      entry.revokedAt ||
      entry.expiresAt.getTime() <= Date.now()
    )
      return undefined;
    return {
      userId: entry.userId,
      expiresAt: entry.expiresAt.getTime(),
      credentialVersion: entry.credentialVersion,
    };
  }
  async matchesCredential(token: string, credentialVersion: string) {
    return (
      (await this.read(token))?.credentialVersion ===
      hashSecret(credentialVersion)
    );
  }
  async revoke(token: string) {
    await this.db.authSession.updateMany({
      where: { tokenHash: hashSecret(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  async revokeUser(userId: string) {
    await this.db.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
