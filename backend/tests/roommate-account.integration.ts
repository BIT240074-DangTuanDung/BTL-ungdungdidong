import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Prisma, PrismaClient, type UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app';
import { JwtSessions } from '../src/services/jwt-sessions';
import { hashSecret } from '../src/services/sessions';
import { deleteAccount } from '../src/services/account-deletion';
import { ApiError } from '../src/utils/errors';

const rollback = new Error('ROLLBACK_ROOMMATE_ACCOUNT_QA');
const marker = 'qa624b_' + randomUUID().slice(0, 8);

async function concurrentTenancy(db: PrismaClient) {
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 5);
  const profile = { fullName: 'QA kiểm tra xung đột', phone: '0990000064' };
  const { admin, tenant, property, room } = await db.$transaction(async tx => {
    const admin = await tx.user.create({ data: { ...profile, username: marker + '_parallel_admin', passwordHash, role: 'admin' } });
    const tenant = await tx.user.create({ data: { ...profile, username: marker + '_parallel_tenant', passwordHash, role: 'tenant',
      tenant: { create: profile } } });
    const property = await tx.property.create({ data: { ownerId: admin.id, name: marker, address: 'Địa chỉ QA' } });
    const room = await tx.room.create({ data: { propertyId: property.id, code: 'QA-race', floor: 1, area: 20, price: 1000,
      electricityRate: 0, waterRate: 0, deposit: 0, maxOccupants: 2 } });
    return { admin, tenant, property, room };
  });
  let stayId: string | undefined;
  try {
    const saveReady = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const writer = db.$transaction(async tx => {
      const [connection] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      const stay = await tx.tenancy.create({ data: { roomId: room.id, tenantId: tenant.tenantId! } });
      stayId = stay.id;
      saveReady.resolve(connection.pid);
      await release.promise;
    }, { timeout: 30000 });
    void writer.catch(saveReady.reject);
    const attemptedWithoutConflict = new Error('Deletion did not detect the concurrent tenancy');
    const trackedDb = new Proxy(db, { get(object, key, receiver) {
      if (key === '$transaction') return (callback: (tx: Prisma.TransactionClient) => Promise<void>, options: { isolationLevel: Prisma.TransactionIsolationLevel }) =>
        object.$transaction(async tx => {
          await tx.$queryRaw`SELECT set_config('application_name', ${marker}, true)`;
          await callback(tx);
          throw attemptedWithoutConflict;
        }, options);
      return Reflect.get(object, key, receiver);
    } });
    let deleteAttempt: Promise<unknown> | undefined;
    try {
      const writerPid = await saveReady.promise;
      deleteAttempt = deleteAccount(trackedDb, admin.id, tenant.id, { password, reason: 'QA xung đột khi tạo lưu trú' })
        .then(() => null, (error: unknown) => error);
      let blocked = false;
      for (let poll = 0; poll < 35 && !blocked; poll++) {
        const [state] = await db.$queryRaw<{ blocked: boolean }[]>`
          SELECT EXISTS (SELECT FROM pg_stat_activity WHERE application_name = ${marker}
            AND ${writerPid} = ANY(pg_blocking_pids(pid))) AS blocked
        `;
        blocked = state.blocked;
        if (!blocked) await delay(100);
      }
      assert.ok(blocked, 'The deletion transaction must wait for the competing tenancy transaction.');
    } finally {
      release.resolve();
      try { await writer; } finally {
        if (deleteAttempt) {
          const result = await deleteAttempt;
          assert.ok((result instanceof ApiError && result.status === 409)
            || (result instanceof Prisma.PrismaClientKnownRequestError && ['P2003', 'P2034'].includes(result.code)),
          'The deletion must report a conflict after the competing tenancy commits.');
        }
      }
    }
    assert.ok(await db.user.findUnique({ where: { id: tenant.id } }));
    assert.ok(await db.tenancy.findUnique({ where: { id: stayId! } }));
    console.log('PASS two PostgreSQL connections: concurrent tenancy committed and account deletion reported a conflict');
  } finally {
    await db.$transaction(async tx => {
      if (stayId) await tx.tenancy.deleteMany({ where: { id: stayId, roomId: room.id, tenantId: tenant.tenantId! } });
      await tx.room.delete({ where: { id: room.id, propertyId: property.id } });
      await tx.property.delete({ where: { id: property.id, ownerId: admin.id } });
      await tx.user.deleteMany({ where: { OR: [
        { id: admin.id, username: marker + '_parallel_admin' }, { id: tenant.id, username: marker + '_parallel_tenant' },
      ] } });
      await tx.tenant.delete({ where: { id: tenant.tenantId! } });
    });
  }
}

async function run() {
  const connection = new URL(process.env.TEST_DATABASE_URL ?? '');
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.equal(connection.protocol, 'postgresql:');
  assert.equal(connection.host, '127.0.0.1:55432');
  assert.equal(connection.pathname, '/trohome_test');
  assert.equal(connection.searchParams.get('schema'), 'public');
  connection.search = '?schema=public';
  connection.hash = '';
  const db = new PrismaClient({ datasourceUrl: connection.href });
  const previousFlag = process.env.ACCOUNT_DELETION_ENABLED;
  const previousJwtSecret = process.env.JWT_SECRET;
  try {
    const [identity] = await db.$queryRaw<{ db: string; port: number; schema: string; cluster: string; ready: boolean }[]>`
      SELECT current_database() AS db, inet_server_port() AS port, current_schema() AS schema,
        system_identifier::text AS cluster,
        (SELECT count(*) = 16 AND bool_and(finished_at IS NOT NULL AND rolled_back_at IS NULL)
         FROM "_prisma_migrations") AS ready FROM pg_control_system()
    `;
    assert.deepEqual(identity, { db: 'trohome_test', port: 55432, schema: 'public', cluster: '7710207452490482384', ready: true });
    console.log('PASS isolated PostgreSQL identity and 16 applied migrations');
    process.env.ACCOUNT_DELETION_ENABLED = 'true';
    process.env.JWT_SECRET = randomBytes(40).toString('hex');
    await db.$transaction(async tx => {
      const apiDb = new Proxy(tx, { get(object, key, receiver) {
        if (key === '$transaction') return (callback: (value: Prisma.TransactionClient) => unknown) => callback(tx);
        return Reflect.get(object, key, receiver);
      } }) as unknown as PrismaClient;
      const sessions = new JwtSessions(apiDb, process.env.JWT_SECRET!);
      const api = request(createApp(apiDb, { sessions }));
      const password = randomBytes(18).toString('base64url');
      const passwordHash = await bcrypt.hash(password, 5);
      async function user(role: UserRole, suffix: string, approved = false) {
        const profile = { fullName: 'QA ' + suffix, phone: '0900000000' };
        const account = await tx.user.create({ data: {
          ...profile, username: marker + '_' + suffix, email: marker + '_' + suffix + '@example.invalid',
          passwordHash, role, emailVerifiedAt: new Date(),
          ...(role === 'tenant' ? { tenant: { create: profile } } : {}),
          ...(role === 'host' ? { landlordProfile: { create: { displayName: profile.fullName, status: approved ? 'APPROVED' : 'PENDING' } } } : {}),
        } });
        const auth = 'Bearer ' + (await sessions.issue(account.id, account.passwordHash)).token;
        return { ...account, auth };
      }
      async function step(method: 'get' | 'post' | 'delete', path: string, status: number, auth?: string, body?: object) {
        await tx.$executeRaw`SAVEPOINT qa624_http`;
        const call = api[method]('/api' + path);
        if (auth) call.set('Authorization', auth);
        if (body) call.send(body);
        const response = await call;
        if (response.status >= 400) await tx.$executeRaw`ROLLBACK TO SAVEPOINT qa624_http`;
        await tx.$executeRaw`RELEASE SAVEPOINT qa624_http`;
        assert.equal(response.status, status, method + ' ' + path + ' ' + response.body.error?.code);
        return response.body;
      }
      const admin = await user('admin', 'admin');
      const host = await user('host', 'host', true);
      const otherHost = await user('host', 'other_host');
      const primary = await user('tenant', 'primary');
      const resident = await user('tenant', 'resident');
      const runnerUp = await user('tenant', 'runner_up');
      const rejected = await user('tenant', 'rejected');
      const clean = await user('tenant', 'clean');
      const historical = await user('tenant', 'history');
      const property = await tx.property.create({ data: { ownerId: host.id, name: marker, address: 'Địa chỉ QA' } });
      const roomFields = { propertyId: property.id, floor: 1, area: 20, price: 1000000,
        electricityRate: 1000, waterRate: 1000, deposit: 0, maxOccupants: 2 };
      const room = await tx.room.create({ data: { ...roomFields, code: 'QA-624B', status: 'occupied', currentOccupantsCount: 1 } });
      const previousRoom = await tx.room.create({ data: { ...roomFields, code: 'QA-624B-history' } });
      const contractFields = { monthlyRent: room.price, deposit: 0, startDate: new Date('2020-01-01') };
      const contract = await tx.contract.create({ data: { ...contractFields, roomId: room.id, tenantId: primary.tenantId! } });
      const oldContract = await tx.contract.create({ data: { ...contractFields, roomId: previousRoom.id,
        endDate: new Date('2020-12-01'), active: false, tenantId: historical.tenantId! } });
      await tx.tenancy.create({ data: { roomId: room.id, tenantId: primary.tenantId!, startedAt: contract.startDate } });
      const invoiceInput = { electricityRate: 0, waterRate: 0, electricityOld: 0, electricityNew: 0, waterOld: 0,
        waterNew: 0, period: '2020-01', dueDate: new Date('2020-02-01'), rent: room.price };
      const invoice = await tx.invoice.create({ data: { ...invoiceInput, roomId: room.id, contractId: contract.id, tenantId: primary.tenantId! } });
      const prefix = '/v1/tenancies';
      const household = `${prefix}/rooms/${room.id}/household`;
      const invite = async () => (await step('post', household + '/invitations', 201, primary.auth)).data;
      const claim = (code: string, auth: string, status: number) => step('post', prefix + '/invitations/claim', status, auth, { code });
      const decide = (inviteId: string, action: string, status: number, auth = host.auth, reason?: string) =>
        step('post', `${prefix}/invitations/${inviteId}/decision`, status, auth, { action, reason });
      await step('get', household, 401);
      await step('get', household, 404, resident.auth);
      await step('post', household + '/invitations', 403, host.auth);
      const initial = (await step('get', household, 200, primary.auth)).data;
      assert.equal(initial.occupied, 1);
      assert.equal(initial.capacity, 2);
      assert.equal(initial.canInvite, true);
      assert.deepEqual(Object.keys(initial.members[0]).sort(), ['id', 'name', 'primary']);
      console.log('PASS household access, roster privacy and capacity');
      const revoked = await invite();
      await step('post', household + '/invitations', 409, primary.auth);
      await claim(revoked.code, primary.auth, 409);
      await step('post', household + '/invitations/' + revoked.id + '/revoke', 404, resident.auth);
      await step('post', household + '/invitations/' + revoked.id + '/revoke', 204, primary.auth);
      await claim(revoked.code, resident.auth, 409);
      const expired = await invite();
      await tx.tenantInvitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
      await step('post', prefix + '/invitations/preview', 404, resident.auth, { code: expired.code });
      const declined = await invite();
      await claim(declined.code, rejected.auth, 200);
      await decide(declined.id, 'rejected', 200, host.auth, 'Yêu cầu QA đã từ chối.');
      assert.ok(await tx.notification.findFirst({ where: { userId: rejected.id, body: 'Yêu cầu QA đã từ chối.' } }));
      console.log('PASS one open code, self-claim, revocation, expiry, decline and notification');
      const first = await invite();
      await claim(first.code, resident.auth, 200);
      await claim(first.code, resident.auth, 409);
      const second = await invite();
      await claim(second.code, resident.auth, 409);
      await claim(second.code, runnerUp.auth, 200);
      await decide(first.id, 'approved', 404, otherHost.auth);
      assert.ok(await tx.notification.findFirst({ where: { userId: host.id, eventKey: 'roommate:' + first.id + ':pending' } }));
      const pending = (await step('get', prefix + '/invitations/pending', 200, host.auth)).data;
      assert.equal(pending.find((row: { id: string }) => row.id === first.id).room.currentOccupantsCount, 1);
      await decide(first.id, 'approved', 200);
      await decide(first.id, 'approved', 409);
      await decide(second.id, 'approved', 409);
      assert.equal((await step('get', household, 200, resident.auth)).data.canInvite, false);
      await step('post', household + '/invitations', 403, resident.auth);
      assert.equal((await step('get', household, 200, primary.auth)).data.occupied, 2);
      assert.deepEqual(await tx.contract.findUnique({ where: { id: contract.id } }), contract);
      assert.deepEqual(await tx.invoice.findUnique({ where: { id: invoice.id } }), invoice);
      assert.equal(await tx.contract.count({ where: { roomId: room.id } }), 1);
      assert.equal(await tx.invoice.count({ where: { roomId: room.id } }), 1);
      assert.equal(await tx.referral.count({ where: { contractId: contract.id } }), 0);
      console.log('PASS host-only approval, duplicate prevention, room capacity, contract/invoice/referral preservation');

      const deletion = (id: string) => '/admin/users/' + id;
      const check = async (id: string, auth = admin.auth, status = 200) => (await step('get', deletion(id) + '/deletion-check', status, auth)).data;
      const body = { confirmation: 'XÓA', reason: 'QA tài khoản tạo riêng cho phiên thử', password };
      const erase = (id: string, status: number, auth = admin.auth, input = body) => step('delete', deletion(id), status, auth, input);
      await check(clean.id, primary.auth, 403);
      await erase(clean.id, 403, host.auth);
      assert.equal((await check(admin.id)).eligible, false);
      assert.equal((await erase(admin.id, 409)).error.code, 'SELF_DELETE');
      assert.equal((await check(host.id)).eligible, false);
      assert.ok((await check(primary.id)).blockers.some((reason: string) => reason.includes('hóa đơn')));
      await erase(primary.id, 409);
      assert.equal((await check(historical.id)).eligible, false);
      await erase(historical.id, 409);
      assert.ok(await tx.contract.findUnique({ where: { id: oldContract.id } }));
      console.log('PASS deletion permissions, last Admin/self protection, active tenant, debt, host and historical guards');
      const refreshToken = randomBytes(32).toString('base64url');
      await tx.authSession.create({ data: { userId: clean.id, tokenHash: hashSecret(refreshToken),
        credentialVersion: hashSecret(passwordHash), deviceLabel: 'refresh', expiresAt: new Date(Date.now() + 60000) } });
      await tx.passwordReset.create({ data: { userId: clean.id, tokenHash: hashSecret(randomUUID()),
        purpose: 'password_reset', expiresAt: new Date(Date.now() + 60000) } });
      assert.equal((await check(clean.id)).eligible, true);
      assert.equal((await check(otherHost.id)).eligible, true);
      assert.equal((await erase(clean.id, 403, admin.auth, { ...body, password: randomUUID() })).error.code, 'REAUTH_REQUIRED');
      await erase(clean.id, 400, admin.auth, { ...body, confirmation: 'DELETE' });
      assert.equal((await erase(clean.id, 200)).data.deleted, true);
      await erase(clean.id, 404);
      await erase(otherHost.id, 200);
      assert.equal(await tx.tenant.count({ where: { id: clean.tenantId! } }), 0);
      assert.equal(await tx.landlordProfile.count({ where: { userId: otherHost.id } }), 0);
      assert.equal(await tx.authSession.count({ where: { userId: clean.id } }), 0);
      assert.equal(await tx.passwordReset.count({ where: { userId: clean.id } }), 0);
      await step('get', '/auth/me', 401, clean.auth);
      await step('post', '/auth/refresh', 401, undefined, { refreshToken });
      await step('post', '/auth/login', 401, undefined, { username: clean.username, password });
      assert.ok(await tx.user.findUnique({ where: { id: resident.id } }));
      const logs = await tx.auditLog.findMany({ where: { entityId: clean.id, action: 'user.deleted' } });
      assert.equal(logs.length, 1);
      assert.equal(logs[0].actorId, admin.id);
      assert.deepEqual(logs[0].details, { reason: body.reason, role: 'tenant', result: 'DELETED' });
      console.log('PASS actual tenant/host deletion, reauthentication, replay, sessions, password-reset tokens, audit and unaffected account');
      throw rollback;
    }, { timeout: 60000 }).catch(error => { if (error !== rollback) throw error; });
    await concurrentTenancy(db);
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    console.log('PASS rollback of isolated QA fixtures');
  } finally {
    if (previousFlag === undefined) delete process.env.ACCOUNT_DELETION_ENABLED;
    else process.env.ACCOUNT_DELETION_ENABLED = previousFlag;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
    await db.$disconnect();
  }
}

void run().catch(error => {
  if (error instanceof assert.AssertionError) console.error(error.message);
  else {
    const message = error instanceof Error ? error.message : '';
    const operation = message.match(/Invalid `(tx\.[\w.]+)\(\)` invocation/)?.[1];
    const databaseError = message.match(/SQLSTATE[:\s]+([A-Z0-9]{5})|code: "([A-Z0-9]{5})"/);
    const detail = message.match(/message: "([^"\r\n]{1,200})"/)?.[1];
    console.error('QA integration failed:', error?.code ?? error?.name ?? 'error', operation ?? '',
      databaseError?.[1] ?? databaseError?.[2] ?? '', detail ?? '');
  }
  process.exitCode = 1;
});
