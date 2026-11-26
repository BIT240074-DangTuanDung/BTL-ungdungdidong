import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient, type User } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app';
import { businessDay } from '../src/services/contract-terms';
import { createWithReplay, issueRequestKey } from '../src/services/request-replay';
import { Sessions } from '../src/services/sessions';

const database = 'trohome_nvdi_test';
const marker = 'nvdi_' + randomUUID().slice(0, 12);
const sourceCluster = '7710207452490482384';

async function main() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  const url = new URL(process.env.TROHOME_NVDI_TEST_URL ?? '');
  const cluster = process.env.TROHOME_NVDI_CLUSTER_ID;
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.host, '127.0.0.1:55433');
  assert.equal(url.pathname + url.search + url.hash, '/' + database + '?schema=public');
  assert.match(cluster ?? '', /^\d{16,20}$/);
  assert.notEqual(cluster, sourceCluster);
  const db = new PrismaClient({ datasourceUrl: url.href });
  const second = new PrismaClient({ datasourceUrl: url.href });
  try {
    const [identity] = await db.$queryRaw<Array<{ db: string; schema: string; port: number; address: string; cluster: string; applied: number }>>`
      SELECT current_database() AS db, current_schema() AS schema, inet_server_port() AS port,
        host(inet_server_addr()) AS address, (pg_control_system()).system_identifier::text AS cluster,
        (SELECT count(*)::int FROM public."_prisma_migrations"
         WHERE migration_name IN ('20261124100000_contract_signing_records', '20261124110000_request_replay')
           AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied
    `;
    assert.deepEqual(identity, { db: database, schema: 'public', port: 55433, address: '127.0.0.1', cluster, applied: 2 });

    process.env.CONTRACT_SIGNING_ENABLED = 'true';
    process.env.REQUEST_REPLAY_ENABLED = 'true';
    process.env.REQUEST_REPLAY_WRITE_KEY = '1';
    process.env.REQUEST_REPLAY_KEYS = JSON.stringify({ 1: randomBytes(32).toString('hex') });
    process.env.CONTRACT_TERMS_MODE = 'enabled';
    process.env.CAMPAIGN_MODE = 'enabled';
    process.env.MARKETPLACE_ENABLED = 'true';
    const account = (suffix: string, role: User['role']) => db.user.create({ data: {
      username: marker + '_' + suffix, fullName: 'TroHome NV/DI QA', phone: '0900000000', passwordHash: 'qa-fixture', role,
      ...(role === 'host' ? { landlordProfile: { create: { displayName: 'TroHome QA', status: 'APPROVED' } } } : {}),
      ...(role === 'tenant' ? { tenant: { create: { fullName: 'TroHome QA', phone: '0900000000' } } } : {}),
    } });
    const [host, otherHost, tenant, roommate, otherTenant] = await Promise.all([
      account('host', 'host'), account('foreign', 'host'), account('tenant', 'tenant'), account('roommate', 'tenant'), account('other', 'tenant'),
    ]);
    const property = await db.property.create({ data: { ownerId: host.id, name: marker, address: 'Địa chỉ khu trọ QA' } });
    const day = businessDay();
    const date = (offset: number) => new Date(new Date(day).getTime() + offset * 86400000);
    const leaseFor = async (code: string, renter: User, roommates: User[] = []) => {
      const room = await db.room.create({ data: { code, propertyId: property.id, floor: 1, area: 20, price: 2000000,
        deposit: 100000, maxOccupants: 3, currentOccupantsCount: roommates.length + 1, status: 'occupied', electricityRate: 0, waterRate: 0 } });
      const contract = await db.contract.create({ data: {
        roomId: room.id, tenantId: renter.tenantId!, startDate: date(-7), endDate: date(20), monthlyRent: 2000000, deposit: 100000,
      } });
      const stays = await Promise.all([renter, ...roommates].map(user => db.tenancy.create({
        data: { roomId: room.id, tenantId: user.tenantId!, startedAt: date(-7) },
      })));
      return { contract, stays };
    };
    const legacy = await leaseFor('LEGACY', tenant, [roommate]);
    const versioned = await leaseFor('VERSIONED', otherTenant);
    const sessions = new Sessions();
    const app = createApp(db, { sessions });
    const api = request(app);
    async function step(method: 'get' | 'post', path: string, status: number, user?: User, body?: object, key?: string) {
      const call = api[method]('/api' + path);
      if (user) call.set('Authorization', 'Bearer ' + sessions.issue(user.id, user.passwordHash).token);
      if (body) call.send(body);
      if (key) call.set('Idempotency-Key', key);
      const response = await call;
      assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(response.body.error ?? ''));
      return response;
    }
    const data = async (...args: Parameters<typeof step>) => (await step(...args)).body.data;
    const features = (await data('get', '/health', 200)).features;
    assert.equal(features.contractSigning, true);
    assert.equal(features.requestReplay, true);
    const id = legacy.contract.id;
    const path = '/v1/contracts/' + id + '/signing-records';
    await step('get', path, 401);
    for (const outsider of [otherHost, roommate, otherTenant]) await step('get', path, 404, outsider);
    const start = date(-7).toISOString().slice(0, 10);
    const end = date(20).toISOString().slice(0, 10);
    const initial = await data('get', path, 200, host);
    assert.equal(initial.state, 'UNRECORDED');
    const signing = { requestKey: initial.requestKey, expectedRevision: 0, expectedVersionId: null,
      signedOn: day, signedStartOn: start, signedEndOn: end, reference: marker, note: 'Bản QA', supersedeReason: null };
    await step('post', path, 403, tenant, signing);
    const competing = { ...signing, requestKey: randomUUID(), reference: marker + '_competing' };
    const competingWrites = await Promise.all([signing, competing].map(body => api.post('/api' + path)
      .set('Authorization', 'Bearer ' + sessions.issue(host.id, host.passwordHash).token).send(body)));
    assert.deepEqual(competingWrites.map(response => response.status).sort(), [201, 409],
      JSON.stringify(competingWrites.map(response => response.body.error ?? '')));
    const firstIndex = competingWrites.findIndex(response => response.status === 201);
    const first = competingWrites[firstIndex].body.data;
    const winning = firstIndex === 0 ? signing : competing;
    assert.equal((await data('post', path, 200, host, winning)).id, first.id);
    await step('post', path, 409, host, { ...winning, note: 'Nội dung thay đổi' });
    const respondentView = await data('get', path, 200, tenant);
    assert.equal(respondentView.state, 'AWAITING_TENANT');
    assert.equal(respondentView.current.declarationHash, first.declarationHash);
    assert.equal('ownerId' in respondentView.current, false);
    const respondPath = path + '/' + first.id + '/response';
    const response = { declarationHash: first.declarationHash, decision: 'DISPUTED', reason: 'Kiểm tra lại ngày ký' };
    await step('post', respondPath, 403, host, response);
    await step('post', respondPath, 404, roommate, response);
    await step('post', respondPath, 409, tenant, { ...response, declarationHash: '0'.repeat(64) });
    assert.equal((await data('post', respondPath, 200, tenant, response)).decision, 'DISPUTED');
    await step('post', respondPath, 200, tenant, response);
    const nextView = await data('get', path, 200, host);
    assert.equal(nextView.state, 'DISPUTED');
    const next = await data('post', path, 201, host, {
      ...winning, requestKey: nextView.requestKey, expectedRevision: 1, supersedeReason: 'Đính chính ngày trong bản ghi',
    });
    const confirmPath = path + '/' + next.id + '/response';
    assert.equal((await data('post', confirmPath, 200, tenant,
      { declarationHash: next.declarationHash, decision: 'CONFIRMED' })).decision, 'CONFIRMED');
    const hostView = await data('get', path, 200, host);
    assert.equal(hostView.state, 'CONFIRMED');
    assert.deepEqual(hostView.history.map((row: { revision: number; decision: string }) => [row.revision, row.decision]), [[2, 'CONFIRMED'], [1, 'DISPUTED']]);
    assert.equal(await db.auditLog.count({ where: { entityId: id, action: { in: ['contract.signing.recorded', 'contract.signing.responded'] } } }), 4);
    assert.equal(await db.notification.count({ where: { userId: { in: [host.id, tenant.id] }, eventKey: { startsWith: 'contract-signing:' } } }), 4);

    const immutable = (result: Promise<number>) => assert.rejects(result, (error: unknown) =>
      error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2010' && error.meta?.code === '23514');
    await immutable(db.$executeRaw`UPDATE public."ContractSigningRecord" SET note = 'Changed' WHERE id = ${first.id}::uuid`);
    await immutable(db.$executeRaw`DELETE FROM public."ContractSigningResponse" WHERE "recordId" = ${first.id}::uuid`);
    assert.deepEqual(await db.contract.findUniqueOrThrow({ where: { id } }), legacy.contract);
    assert.deepEqual(await db.tenancy.findMany({ where: { roomId: legacy.contract.roomId }, orderBy: { id: 'asc' } }),
      [...legacy.stays].sort((a, b) => a.id.localeCompare(b.id)));
    const versionPath = '/v1/contracts/' + versioned.contract.id;
    const terms = await data('post', versionPath + '/versions', 201, host, {
      landlordAddress: 'Chủ trọ QA', tenantAddress: 'Người thuê QA', documentRef: 'Hợp đồng QA', useRules: 'Giữ yên tĩnh.',
    });
    const versionedSigning = versionPath + '/signing-records';
    const enrollment = await data('get', versionedSigning, 200, host);
    assert.equal(enrollment.expectedVersionId, terms.id);
    const declaration = { ...signing, requestKey: enrollment.requestKey };
    await step('post', versionedSigning, 409, host, declaration);
    assert.equal((await data('post', versionedSigning, 201, host, { ...declaration, expectedVersionId: terms.id })).versionId, terms.id);
    assert.equal(await db.contractVersionReceipt.count({ where: { contractId: versioned.contract.id } }), 0);
    console.log('PASS NV-01: independent signing claims, exact response, access scope, competing writes, and immutability');

    const properties = '/properties/replay';
    const requestKey = (await data('get', '/v1/request-replays/key', 200, host)).key;
    await step('post', properties, 403, tenant, { name: marker, address: 'Địa chỉ thử' }, requestKey);
    const payload = { name: marker + ' - lost reply', address: 'Địa chỉ thử' };
    const dropped = express();
    dropped.use((req, res, next) => {
      const original = res.end;
      res.end = function (...args: unknown[]) {
        if (req.method === 'POST' && res.statusCode === 201) return res.destroy();
        return Reflect.apply(original, res, args);
      } as typeof res.end;
      next();
    });
    dropped.use(app);
    await assert.rejects(request(dropped).post('/api' + properties)
      .set('Authorization', 'Bearer ' + sessions.issue(host.id, host.passwordHash).token)
      .set('Idempotency-Key', requestKey).send(payload), /socket hang up|ECONNRESET/i);
    const freshSessions = new Sessions();
    const fresh = request(createApp(second, { sessions: freshSessions }));
    const receiptPath = '/v1/request-replays/property.create/' + requestKey;
    const allowedFresh = freshSessions.issue(host.id, host.passwordHash).token;
    const receipt = await fresh.get('/api' + receiptPath).set('Authorization', 'Bearer ' + allowedFresh);
    assert.equal(receipt.status, 200);
    assert.deepEqual(receipt.body.data, { completed: true, resourceId: (await db.property.findFirstOrThrow({ where: { ownerId: host.id, name: payload.name } })).id });
    assert.deepEqual(await data('get', receiptPath, 200, otherHost), { completed: false, expired: false });
    const replay = await step('post', properties, 201, host, payload, requestKey);
    assert.equal(replay.headers['idempotency-replayed'], 'true');
    assert.equal(replay.body.data.id, receipt.body.data.resourceId);
    await step('post', properties, 409, host, { ...payload, address: 'Địa chỉ khác' }, requestKey);
    assert.equal(await db.property.count({ where: { ownerId: host.id, name: payload.name } }), 1);
    await step('post', properties, 410, host, payload, issueRequestKey(Date.now() - 31 * 86400000));

    const drafted = '/v1/landlord/campaigns/replay';
    const draftKey = issueRequestKey();
    const draft = { kind: 'ADVERTISEMENT', propertyId: property.id, title: marker, description: 'Chương trình QA',
      startsAt: date(-1).toISOString(), endsAt: date(10).toISOString() };
    await step('post', drafted, 404, otherHost, draft, draftKey);
    const writers = [api, fresh].map((client, i) => client.post('/api' + drafted)
      .set('Authorization', 'Bearer ' + (i ? allowedFresh : sessions.issue(host.id, host.passwordHash).token))
      .set('Idempotency-Key', draftKey).send(draft));
    const paired = await Promise.all(writers);
    assert.deepEqual(paired.map(row => row.status), [201, 201], JSON.stringify(paired.map(row => row.body.error ?? '')));
    assert.deepEqual(paired.map(row => row.headers['idempotency-replayed']).sort(), ['false', 'true']);
    const [createdA, createdB] = paired.map(row => row.body.data.id);
    assert.equal(createdA, createdB);
    assert.equal(await db.campaign.count({ where: { ownerId: host.id, title: marker } }), 1);
    assert.equal(await db.auditLog.count({ where: { entityId: createdA, action: 'campaign.created' } }), 1);

    const rollback = new Error('Rehearsal rollback');
    const rollbackKey = issueRequestKey();
    const doomed = { name: marker + '_rollback', address: 'Địa chỉ QA' };
    await assert.rejects(createWithReplay(second, { actorId: host.id, operation: 'property.create', key: rollbackKey, body: doomed,
      authorize: async () => undefined, read: async () => null, write: async tx => {
        await tx.property.create({ data: { ...doomed, ownerId: host.id } });
        throw rollback;
      } }), error => error === rollback);
    assert.equal(await db.property.count({ where: { ownerId: host.id, name: doomed.name } }), 0);
    assert.deepEqual(await data('get', '/v1/request-replays/property.create/' + rollbackKey, 200, host), { completed: false, expired: false });
    await step('post', properties, 201, host, doomed, rollbackKey);
    console.log('PASS DI-01: dropped response, new app/client, conflicts, two PostgreSQL connections, expiry, and rollback');
  } finally {
    await Promise.all([db.$disconnect(), second.$disconnect()]);
  }
}

void main().catch(error => {
  if (error instanceof assert.AssertionError) console.error(error.message);
  else if (error instanceof Prisma.PrismaClientKnownRequestError) console.error(error.code, error.meta?.code);
  else console.error(error instanceof Error ? error.name : 'Unknown error');
  process.exitCode = 1;
});

