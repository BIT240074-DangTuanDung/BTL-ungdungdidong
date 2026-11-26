import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { PrismaSessions } from '../src/services/sessions';

// Explicit test destination, verified again inside the transaction before any writes.
const url = new URL(process.env.DATABASE_URL ?? parse(readFileSync('.env')).DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
url.pathname = '/trohome_test';
process.env.DATABASE_URL = url.toString();
process.env.NODE_ENV = 'test';
process.env.MARKETPLACE_ENABLED = 'true';
delete process.env.RESEND_API_KEY;
delete process.env.JWT_SECRET;
const db = new PrismaClient({ datasourceUrl: url.toString() });
const rollback = new Error('ROLLBACK_P01');
let checks = 0;
function passed(label: string) { checks++; console.log('PASS ' + label); }

async function snapshot() {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const [identity] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    assert.equal(identity.name, 'trohome_test');
    const tables = await tx.$queryRaw<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`;
    const result: Record<string, string> = {};
    for (const { name } of tables) {
      assert.match(name, /^\w+$/);
      const rows = await tx.$queryRawUnsafe<{ value: string }[]>(`SELECT to_jsonb(t)::text AS value FROM public."${name}" t`);
      result[name] = createHash('sha256').update(JSON.stringify(rows.map(row => row.value).sort())).digest('hex');
    }
    return result;
  });
}

async function main() {
  const before = await snapshot();
  try {
    await db.$transaction(async tx => {
      const [identity] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
      assert.equal(identity.name, 'trohome_test');
      const columns = await tx.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='Property' AND column_name IN ('description', 'amenities')`;
      assert.equal(columns.length, 2);
      const apiDb = new Proxy(tx, {
        get(object, key) {
          if (key === '$transaction') return async (action: (client: typeof tx) => unknown) => action(tx);
          return Reflect.get(object, key);
        },
      });
      const client = apiDb as unknown as PrismaClient;
      const app = createApp(client, { sessions: new PrismaSessions(client) });
      const secret = randomUUID();
      const admin = await tx.user.create({ data: {
        username: 'p01_admin_' + randomUUID(), fullName: 'QA Admin', phone: '', role: 'admin', passwordHash: await bcrypt.hash(secret, 12),
      } });
      const suffix = randomUUID();
      const signup = {
        username: 'p01_host_' + suffix, password: secret, email: suffix + '@example.test',
        fullName: 'QA Host', phone: '0900000000', role: 'host', propertyAddress: 'QA Street 123', propertyRoomCount: 4,
      };
      await request(app).post('/api/auth/register').send({ ...signup, propertyAddress: '' }).expect(400);
      assert.equal(await tx.user.count({ where: { username: signup.username } }), 0);
      passed('invalid registration creates no account');
      const registered = (await request(app).post('/api/auth/register').send(signup).expect(201)).body.data;
      assert.equal(registered.passwordHash, undefined);
      assert.equal(registered.emailVerificationSent, false);
      assert.equal(await tx.user.count({ where: { username: signup.username } }), 1);
      const profile = await tx.landlordProfile.findUniqueOrThrow({ where: { userId: registered.id } });
      assert.equal(profile.status, 'PENDING');
      const initial = await tx.property.findMany({ where: { ownerId: registered.id } });
      assert.equal(initial.length, 1);
      assert.equal(initial[0].address, signup.propertyAddress);
      assert.equal(initial[0].registeredRoomCount, 4);
      assert.equal(initial[0].description, '');
      assert.deepEqual(initial[0].amenities, []);
      passed('registration creates one PENDING profile and initial property');

      for (const [duplicateSignup, code] of [
        [{ ...signup, email: 'alternate-' + signup.email }, 'USERNAME_TAKEN'],
        [{ ...signup, username: signup.username + '_alt' }, 'EMAIL_TAKEN'],
      ] as const) {
        await tx.$executeRaw`SAVEPOINT duplicate_host_signup`;
        const duplicate = await request(app).post('/api/auth/register').send(duplicateSignup).expect(409);
        assert.equal(duplicate.body.error.code, code);
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT duplicate_host_signup`;
        await tx.$executeRaw`RELEASE SAVEPOINT duplicate_host_signup`;
      }
      await request(app).post('/api/auth/register').send({ ...signup, role: 'admin' }).expect(400);
      assert.equal(await tx.user.count({ where: { username: signup.username } }), 1);
      assert.equal(await tx.property.count({ where: { ownerId: registered.id } }), 1);
      passed('duplicate username, duplicate email and public Admin signup create no extra data');

      async function login(username: string, adminLogin = false) {
        const result = await request(app).post('/api/auth/' + (adminLogin ? 'admin-login' : 'login')).send({ username, password: secret }).expect(200);
        return { Authorization: 'Bearer ' + result.body.data.token };
      }
      const pendingHost = await login(signup.username);
      const propertyPath = '/api/properties/' + initial[0].id;
      await request(app).get(propertyPath).set(pendingHost).expect(200);
      await request(app).patch(propertyPath).set(pendingHost).send({ name: 'Forbidden' }).expect(403);
      await request(app).post('/api/properties').set(pendingHost).send({ name: 'Forbidden', address: 'QA Street' }).expect(403);
      passed('PENDING host can read initial property but cannot mutate properties');

      const adminAuth = await login(admin.username, true);
      const landlords = (await request(app).get('/api/v1/admin/landlords').set(adminAuth).query({ q: signup.username, status: 'PENDING' }).expect(200)).body.data;
      assert.ok(landlords.some((row: { userId: string }) => row.userId === registered.id));
      passed('Admin login and PENDING list include the new host');
      const decisionPath = '/api/v1/admin/landlords/' + registered.id + '/status';
      const decision = { status: 'APPROVED', version: profile.version, reason: 'P01 verification' };
      await request(app).post(decisionPath).set(pendingHost).send(decision).expect(403);
      await request(app).post(decisionPath).set(adminAuth).send(decision).expect(200);
      assert.equal((await tx.landlordProfile.findUniqueOrThrow({ where: { userId: registered.id } })).status, 'APPROVED');
      assert.equal(await tx.auditLog.count({ where: { actorId: admin.id, entityId: registered.id, action: 'landlord.APPROVED' } }), 1);
      await request(app).post(decisionPath).set(adminAuth).send(decision).expect(409);
      passed('only Admin approves; audit saved; stale decision rejected');

      const host = await login(signup.username);
      await request(app).patch(propertyPath).set(host).send({ description: 'Initial property updated' }).expect(200);
      passed('approved host logs in and edits initial property');
      const base = { name: 'QA property', address: 'QA Road 456' };
      const plain = (await request(app).post('/api/properties').set(host).send(base).expect(201)).body.data;
      assert.equal(plain.description, '');
      assert.deepEqual(plain.amenities, []);
      passed('create property with omitted metadata');
      const detailed = (await request(app).post('/api/properties').set(host).send({ ...base, description: 'Courtyard', amenities: ['WiFi'] }).expect(201)).body.data;
      assert.equal(detailed.description, 'Courtyard');
      assert.deepEqual(detailed.amenities, ['WiFi']);
      const detailPath = '/api/properties/' + detailed.id;
      const updated = { name: 'QA edited', address: 'QA Road 789', description: 'Updated', amenities: ['Parking'] };
      await request(app).patch(detailPath).set(host).send(updated).expect(200);
      const stored = await tx.property.findUniqueOrThrow({ where: { id: detailed.id } });
      const read = (await request(app).get(detailPath).set(host).expect(200)).body.data;
      for (const row of [stored, read]) {
        assert.equal(row.name, updated.name);
        assert.equal(row.address, updated.address);
        assert.equal(row.description, updated.description);
        assert.deepEqual(row.amenities, updated.amenities);
      }
      passed('create, edit and read metadata through API and PostgreSQL');
      const other = await tx.user.create({ data: { username: 'p01_other_' + randomUUID(), fullName: 'QA Other', phone: '', role: 'host', passwordHash: await bcrypt.hash(secret, 12) } });
      await tx.landlordProfile.create({ data: { userId: other.id, displayName: 'QA Other', status: 'APPROVED' } });
      const foreign = await login(other.username);
      await request(app).get(detailPath).set(foreign).expect(404);
      await request(app).patch(detailPath).set(foreign).send({ description: 'Foreign edit' }).expect(404);
      assert.equal((await tx.property.findUniqueOrThrow({ where: { id: detailed.id } })).description, updated.description);
      const foreignList = (await request(app).get('/api/properties').set(foreign).expect(200)).body.data;
      assert.equal(foreignList.length, 0);
      passed('other host cannot read, edit or list owned properties');
      const ownList = (await request(app).get('/api/properties').set(host).expect(200)).body.data;
      assert.equal(ownList.length, 3);
      const adminList = (await request(app).get('/api/admin/properties').set(adminAuth).query({ limit: 100 }).expect(200)).body.data;
      assert.ok(adminList.some((row: { id: string; description: string }) => row.id === detailed.id && row.description === updated.description));
      await request(app).get('/api/admin/properties').set(host).expect(403);
      passed('host and Admin lists return correct data and permissions');
      await request(app).get('/api/auth/me').set(host).expect(200);
      assert.ok(await tx.authSession.count({ where: { userId: registered.id } }) > 0);
      await request(app).post('/api/auth/logout').set(host).expect(204);
      await request(app).get('/api/auth/me').set(host).expect(401);
      passed('PostgreSQL session works and logout revokes it');
      throw rollback;
    }, { timeout: 60000 });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    assert.deepEqual(await snapshot(), before);
    passed('all test table fingerprints restored by rollback');
  }
  console.log(checks + ' P0.1 checks passed on trohome_test');
}
main().catch(error => { console.error('Host registration QA failed.', { code: error?.code ?? error?.name }); process.exitCode = 1; }).finally(() => db.$disconnect());
