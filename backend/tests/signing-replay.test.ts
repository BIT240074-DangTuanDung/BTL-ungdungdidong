import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma, type Contract, type PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import type { Actor } from '../src/middlewares/auth';
import { contractSigningAvailable, readSigning, recordSigning, respondToSigning, signingSource } from '../src/services/contract-signing';
import { createWithReplay, inspectReplay, issueRequestKey, requestKeyExpiry } from '../src/services/request-replay';
import { deleteAccount } from '../src/services/account-deletion';
import { ApiError } from '../src/utils/errors';

const isError = (code: string) => (error: unknown) => error instanceof ApiError && error.code === code;
const tenant: Actor = { id: '00000000-0000-4000-8000-000000000001', tenantId: 'tenant', role: 'tenant' };
const host: Actor = { id: '00000000-0000-4000-8000-000000000002', tenantId: null, role: 'host' };

test('signing keeps exact legacy terms and rejects roles before opening a write transaction', async () => {
  const db = { $transaction() { throw new Error('Unexpected write transaction'); } } as unknown as PrismaClient;
  await assert.rejects(recordSigning(db, 'contract', tenant, {
    requestKey: '', expectedRevision: 0, expectedVersionId: null, signedOn: '', signedStartOn: '', signedEndOn: null,
    reference: '', note: '', supersedeReason: null,
  }), isError('FORBIDDEN'));
  await assert.rejects(respondToSigning(db, 'contract', 'record', host, {
    declarationHash: '', decision: 'CONFIRMED', reason: null,
  }), isError('FORBIDDEN'));
  const contract = {
    id: 'contract', roomId: 'room', tenantId: 'tenant', startDate: new Date('2025-02-15'), endDate: null,
    monthlyRent: new Prisma.Decimal(1000), deposit: new Prisma.Decimal(900),
  } as Contract;
  assert.deepEqual(signingSource(contract, null), { schemaVersion: 1, legacySource: {
    contractId: 'contract', roomId: 'room', tenantId: 'tenant', startDate: '2025-02-15', endDate: null,
    monthlyRent: '1000.00', deposit: '900.00',
  } });
  assert.deepEqual(signingSource(contract, { id: 'v1', contentHash: 'hash' }), { schemaVersion: 1, versionId: 'v1', versionHash: 'hash' });
});

test('signing denies a foreign contract and never reuses a response for a different declaration', async () => {
  const dto = {
    id: 'record', revision: 1, respondentId: tenant.id, versionId: null, declarationHash: 'a'.repeat(64),
    signedOn: new Date('2025-01-02'), signedStartOn: new Date('2025-02-01'), signedEndOn: null,
    decision: 'CONFIRMED', reason: null,
  };
  const tx = {
    contract: { findFirst: async ({ where }: { where: { id: string; tenantId: string } }) => {
      assert.equal(where.tenantId, tenant.tenantId);
      return where.id === 'own' ? { id: where.id, roomId: 'room', tenantId: tenant.tenantId,
        room: { property: { ownerId: host.id } }, tenant: { user: { id: tenant.id } } } : null;
    } },
    contractVersion: { findFirst: async () => null },
    async $queryRaw(parts: TemplateStringsArray | Prisma.Sql) {
      if (!Array.isArray(parts)) return [];
      assert.match(parts.join('?'), /WHERE s.id = \?::uuid AND s\."contractId" = \?::uuid/);
      return [dto];
    },
    async $executeRaw() { assert.fail('A repeated or stale response must not write'); },
  };
  const db = { $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) } as unknown as PrismaClient;
  const body = { declarationHash: dto.declarationHash, decision: 'CONFIRMED' as const, reason: null };
  await assert.rejects(readSigning(db, 'foreign', tenant, 1, 20), isError('NOT_FOUND'));
  await assert.rejects(respondToSigning(db, 'foreign', 'record', tenant, body), isError('NOT_FOUND'));
  await assert.rejects(respondToSigning(db, 'own', 'record', tenant, { ...body, declarationHash: 'b'.repeat(64) }), isError('SIGNING_SUBJECT_CHANGED'));
  await assert.rejects(respondToSigning(db, 'own', 'record', tenant, { ...body, decision: 'DISPUTED', reason: 'Kiểm tra lại' }), isError('SIGNING_ALREADY_RESPONDED'));
  const result = await respondToSigning(db, 'own', 'record', tenant, body);
  assert.equal(result.decision, 'CONFIRMED');
  assert.equal('respondentId' in result, false);
});

test('account deletion keeps signing history and removes replay metadata only for an eligible target', async () => {
  const adminId = '00000000-0000-4000-8000-000000000003';
  const password = 'isolated fixture password';
  const admin = { role: 'admin', disabled: false, passwordHash: await bcrypt.hash(password, 4) };
  const mutations: string[] = [];
  let hasHistory = true;
  const tx = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => where.id === adminId ? admin
        : { id: host.id, role: 'host', tenantId: null, landlordProfile: null },
      delete: async ({ where }: { where: { id: string } }) => { assert.equal(where.id, host.id); mutations.push('user'); },
    },
    auditLog: { findFirst: async () => null, create: async () => { mutations.push('audit'); } },
    async $queryRaw(parts: TemplateStringsArray | Prisma.Sql) {
      const sql = Array.isArray(parts) ? parts.join('?') : String((parts as Prisma.Sql).sql);
      if (sql.includes('pg_constraint')) return ['ContractSigningRecord', 'RequestReplay'].map((table, i) => ({
        schema: 'public', table, column: i ? 'actorId' : 'ownerId', target: 'User', cascade: false,
      }));
      if (sql.includes('SELECT EXISTS')) return [{ found: hasHistory }];
      if (sql.includes('SELECT "tenantId" FROM "User"')) return [{ tenantId: null }];
      return [];
    },
    async $executeRaw(parts: TemplateStringsArray, target: string) {
      assert.match(parts.join('?'), /DELETE FROM public\."RequestReplay" WHERE "actorId" = \?::uuid/);
      assert.equal(target, host.id);
      mutations.push('replay');
    },
  };
  const db = { user: tx.user, $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx) } as unknown as PrismaClient;
  await assert.rejects(deleteAccount(db, adminId, host.id, { password, reason: 'QA' }), isError('ACCOUNT_DELETE_BLOCKED'));
  assert.deepEqual(mutations, []);
  hasHistory = false;
  await deleteAccount(db, adminId, host.id, { password, reason: 'QA' });
  assert.deepEqual(mutations, ['replay', 'user', 'audit']);
});

test('replay checks the scoped receipt and payload after losing a response, including after key expiry', async t => {
  const env = { CONTRACT_SIGNING_ENABLED: 'false', REQUEST_REPLAY_ENABLED: 'true', REQUEST_REPLAY_WRITE_KEY: '1',
    REQUEST_REPLAY_KEYS: JSON.stringify({ 1: 'ab'.repeat(32) }) };
  const original = Object.keys(env).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  type Receipt = { requestHash: string; hashKeyVersion: number; resourceId: string; httpStatus: number };
  const receipts = new Map<string, Receipt>();
  const rows = new Map<string, { id: string; name: string }>();
  let allowed = true;
  let available = true;
  const ledgerKey = (values: unknown[]) => JSON.stringify(values.slice(0, 3));
  const tx = {
    async $queryRaw(parts: TemplateStringsArray, ...values: unknown[]) {
      const sql = parts.join('?');
      if (sql.includes('pg_advisory_xact_lock')) return [];
      if (sql.includes('FOR SHARE')) return allowed ? [{ id: host.id }] : [];
      assert.ok(sql.includes('FROM public."RequestReplay"'));
      const found = receipts.get(ledgerKey(values));
      return found ? [found] : [];
    },
    async $executeRaw(parts: TemplateStringsArray, ...values: [string, string, string, string, number, string, Date]) {
      assert.ok(parts.join('?').includes('INSERT INTO public."RequestReplay"'));
      receipts.set(ledgerKey(values), { requestHash: values[3], hashKeyVersion: values[4], resourceId: values[5], httpStatus: 201 });
    },
  };
  const connect = () => ({
    $queryRaw: async () => [{ ready: available }],
    $transaction: async (callback: (client: typeof tx) => unknown) => callback(tx),
  } as unknown as PrismaClient);
  assert.equal(await contractSigningAvailable(connect()), false);
  const now = Date.now();
  const key = issueRequestKey(now);
  const expired = issueRequestKey(now - 31 * 86400000);
  const input = {
    key, actorId: host.id, operation: 'property.create' as const, body: { name: 'Khu A' },
    authorize: async () => undefined,
    async write() {
      const row = { id: String(rows.size + 1), name: 'Khu A' };
      rows.set(row.id, row);
      return row;
    },
    read: async (_tx: Prisma.TransactionClient, id: string) => rows.get(id) ?? null,
  };
  assert.equal((await createWithReplay(connect(), input)).replayed, false);
  assert.deepEqual(await inspectReplay(connect(), host.id, input.operation, key), { completed: true, resourceId: '1' });
  assert.deepEqual(await inspectReplay(connect(), tenant.id, input.operation, key), { completed: false, expired: false });
  assert.deepEqual(await createWithReplay(connect(), input), { data: { id: '1', name: 'Khu A' }, replayed: true });
  await assert.rejects(createWithReplay(connect(), { ...input, body: { name: 'Khu B' } }), isError('IDEMPOTENCY_CONFLICT'));
  await assert.rejects(createWithReplay(connect(), { ...input, key: expired }), isError('REQUEST_KEY_EXPIRED'));
  assert.throws(() => requestKeyExpiry(issueRequestKey(now + 6 * 60000), now), isError('INVALID_REQUEST_KEY'));
  assert.deepEqual(await inspectReplay(connect(), host.id, input.operation, expired), { completed: false, expired: true });
  const [receipt] = receipts.values();
  receipts.set(ledgerKey([host.id, input.operation, expired]), receipt);
  assert.deepEqual(await inspectReplay(connect(), host.id, input.operation, expired), { completed: true, resourceId: '1' });
  allowed = false;
  await assert.rejects(createWithReplay(connect(), input), isError('FORBIDDEN'));
  available = false;
  await assert.rejects(createWithReplay(connect(), input), isError('REQUEST_REPLAY_UNAVAILABLE'));
  assert.equal(rows.size, 1);
});
