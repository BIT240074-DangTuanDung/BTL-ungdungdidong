import test from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { JwtSessions } from '../src/services/jwt-sessions';
import { hashSecret } from '../src/services/sessions';
test('JWT verifies signature, expiry, credentials and revocation', async () => {
  const rows = new Map<string, Record<string, unknown>>();
  const db = { authSession: {
    create: async ({ data }: { data: Record<string, unknown> }) => { rows.set(data.tokenHash as string, { ...data, revokedAt: null }); },
    findUnique: async ({ where }: { where: { tokenHash: string } }) => rows.get(where.tokenHash),
    updateMany: async ({ where, data }: { where: { tokenHash?: string; userId?: string }; data: Record<string, unknown> }) => { for (const [key, row] of rows) if (key === where.tokenHash || row.userId === where.userId) Object.assign(row, data); },
  } } as unknown as PrismaClient;
  const sessions = new JwtSessions(db, 'a'.repeat(64));
  const issued = await sessions.issue('user-id', 'credential', 30 * 86400000);
  assert.equal(issued.token.split('.').length, 3);
  assert.equal(issued.expiresIn, 900);
  assert.equal((await sessions.read(issued.token))?.userId, 'user-id');
  assert.equal(await sessions.matchesCredential(issued.token, 'wrong'), false);
  assert.equal(await new JwtSessions(db, 'b'.repeat(64)).read(issued.token), undefined);
  const row = rows.get(hashSecret(issued.token))!;
  row.expiresAt = new Date(0);
  assert.equal(await sessions.read(issued.token), undefined);
  row.expiresAt = new Date(Date.now() + 10000);
  await sessions.revoke(issued.token);
  assert.equal(await sessions.read(issued.token), undefined);
});
