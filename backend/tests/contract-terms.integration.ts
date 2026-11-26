import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient, type User } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { closeExpiredContracts } from '../src/services/contract-expiry';
import { businessDay } from '../src/services/contract-terms';
import { processOverdueInvoices } from '../src/services/invoice-overdue';
import { Sessions } from '../src/services/sessions';

const marker = 'contract_terms_qa_' + randomUUID();
const rollback = new Error('ROLLBACK_CONTRACT_TERMS_QA');
const migration = '20261122100000_contract_versions_and_handover';

async function verifyTarget(tx: Prisma.TransactionClient) {
  const [identity] = await tx.$queryRaw<{ db: string; schema: string; port: number; address: string; cluster: string; ready: boolean }[]>`
    SELECT current_database() AS db, current_schema() AS schema, inet_server_port() AS port,
      host(inet_server_addr()) AS address, (pg_control_system()).system_identifier::text AS cluster,
      EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name = ${migration}
        AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS ready`;
  assert.deepEqual(identity, { db: 'trohome_test', schema: 'public', port: 55432,
    address: '127.0.0.1', cluster: '7710207452490482384', ready: true });
}

async function main() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.ok(process.env.TEST_DATABASE_URL, 'An explicit QA connection is required.');
  const target = new URL(process.env.TEST_DATABASE_URL);
  assert.equal(target.protocol, 'postgresql:');
  assert.equal(target.host, '127.0.0.1:55432');
  assert.equal(target.pathname + target.search + target.hash, '/trohome_test?schema=public');
  const db = new PrismaClient({ datasourceUrl: target.href });
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await verifyTarget(tx);
    });
    process.env.CONTRACT_TERMS_MODE = 'enabled';
    process.env.JWT_SECRET = '';
    await assert.rejects(db.$transaction(async tx => {
      await verifyTarget(tx);
      const account = (suffix: string, role: User['role']) => tx.user.create({ data: {
        username: marker + '_' + suffix, fullName: 'TroHome QA', phone: '0900000001', passwordHash: 'qa-session-credential', role,
        ...(role === 'host' ? { landlordProfile: { create: { displayName: 'Chủ trọ QA', status: 'APPROVED' } } } : {}),
        ...(role === 'tenant' ? { tenant: { create: { fullName: 'Người thuê QA', phone: '0900000001' } } } : {}),
      } });
      const host = await account('host', 'host'), otherHost = await account('otherhost', 'host');
      const tenant = await account('tenant', 'tenant'), roommate = await account('roommate', 'tenant');
      const otherTenant = await account('othertenant', 'tenant');
      const property = await tx.property.create({ data: { ownerId: host.id, name: marker, address: 'Địa chỉ khu trọ QA' } });
      const now = businessDay(), midnight = new Date(now);
      const dayFromToday = (days: number) => new Date(midnight.getTime() + days * 86400000).toISOString().slice(0, 10);
      const start = new Date(Date.UTC(midnight.getUTCFullYear(), midnight.getUTCMonth() - 3, 1)).toISOString().slice(0, 10);
      const newRoom = (code: string, occupants: number) => tx.room.create({ data: { code, floor: 1, propertyId: property.id, price: 2000000, deposit: 0,
        area: 24, electricityRate: 3000, waterRate: 7000, maxOccupants: 3, status: 'occupied', currentOccupantsCount: occupants } });
      const room = await newRoom('TERMS-MAIN', 2), legacyRoom = await newRoom('TERMS-LEGACY', 1);
      const stay = (roomId: string, tenantId: string) => tx.tenancy.create({ data: { roomId, tenantId, startedAt: new Date(start) } });
      const primaryStay = await stay(room.id, tenant.tenantId!), roommateStay = await stay(room.id, roommate.tenantId!);
      await stay(legacyRoom.id, otherTenant.tenantId!);

      const sessions = new Sessions();
      const client = new Proxy(tx, { get(object, key, receiver) {
        if (key === '$transaction') return (run: unknown[] | ((transaction: Prisma.TransactionClient) => unknown)) =>
          Array.isArray(run) ? Promise.all(run) : run(tx);
        return Reflect.get(object, key, receiver);
      } }) as unknown as PrismaClient;
      const api = request(createApp(client, { sessions }));
      async function step(method: 'get' | 'post' | 'patch', path: string, status: number, user?: User, input?: object) {
        await tx.$executeRaw`SAVEPOINT contract_http`;
        const call = api[method]('/api' + path);
        if (user) call.set('Authorization', 'Bearer ' + sessions.issue(user.id, user.passwordHash).token);
        if (input) call.send(input);
        const response = await call;
        if (response.status >= 400) await tx.$executeRaw`ROLLBACK TO SAVEPOINT contract_http`;
        await tx.$executeRaw`RELEASE SAVEPOINT contract_http`;
        assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(response.body.error ?? ''));
        return response.body.data;
      }
      async function immutable(change: () => Promise<number>) {
        await tx.$executeRaw`SAVEPOINT immutable_record`;
        await assert.rejects(change(), (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2010' && error.meta?.code === '23514');
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT immutable_record`;
        await tx.$executeRaw`RELEASE SAVEPOINT immutable_record`;
      }
      const draft = { landlordAddress: 'Địa chỉ chủ trọ QA', tenantAddress: 'Địa chỉ người thuê QA',
        documentRef: marker + '-signed', useRules: 'Giữ yên tĩnh sau 22 giờ.' };
      const createInput = { roomId: room.id, tenantId: tenant.tenantId, startDate: start,
        endDate: dayFromToday(1), monthlyRent: '2000000', deposit: '0' };
      const lease = await step('post', '/contracts', 201, host, { ...createInput, terms: draft });
      const legacy = await step('post', '/contracts', 201, host,
        { ...createInput, roomId: legacyRoom.id, tenantId: otherTenant.tenantId, endDate: now });
      const path = '/v1/contracts/' + lease.id, legacyPath = '/v1/contracts/' + legacy.id;
      assert.deepEqual((await step('get', legacyPath + '/terms', 200, otherTenant)).versions, []);
      const first = (await step('get', path + '/terms', 200, tenant)).versions[0];
      const otherVersion = await step('post', legacyPath + '/versions', 201, host, draft);
      assert.equal(first.content.billing.rent, '2000000');
      assert.equal((await step('get', '/contracts/' + lease.id, 200, host)).versioned, true);
      await step('get', path + '/terms', 401);
      await step('get', path + '/terms', 404, otherHost);
      await step('get', path + '/settlement', 404, roommate);
      await step('post', path + '/versions', 403, tenant, draft);
      assert.equal((await step('post', path + '/versions', 201, host, draft)).id, first.id);
      await step('post', path + '/versions', 409, host, { ...draft, documentRef: 'Different' });
      const receipt = (id: string) => path + '/versions/' + id + '/receipt';
      await step('post', '/contracts/' + lease.id + '/acknowledgment', 409, tenant, {});
      await step('post', receipt(otherVersion.id), 404, tenant, { hash: otherVersion.contentHash });
      await step('post', receipt(first.id), 403, host, { hash: first.contentHash });
      await step('post', receipt(first.id), 409, tenant, { hash: '0'.repeat(64) });
      const received = await step('post', receipt(first.id), 200, tenant, { hash: first.contentHash });
      assert.deepEqual(await step('post', receipt(first.id), 200, tenant, { hash: first.contentHash }), received);
      const summary = async (user: User) => (await step('get', '/contracts?details=1', 200, user))
        .find((row: { id: string }) => row.id === lease.id);
      assert.deepEqual((await summary(host)).currentVersion, { number: 1, receivedAt: received.receivedAt });
      await immutable(() => tx.$executeRaw`UPDATE "ContractVersion" SET "contentHash" = ${'1'.repeat(64)} WHERE id = ${first.id}::uuid`);
      await immutable(() => tx.$executeRaw`DELETE FROM "ContractVersionReceipt" WHERE "versionId" = ${first.id}::uuid`);
      console.log('PASS authorization, legacy compatibility, exact replay and database immutability');

      const changes = path + '/change-requests';
      const submit = (baseVersionId: string, proposal: object) => ({ baseVersionId, requestKey: randomUUID(), proposal });
      const reason = 'Hai bên cập nhật thỏa thuận QA.';
      const terms = submit(first.id, { kind: 'TERMS', reason, clauses: {
        useRules: 'Giữ yên tĩnh sau 23 giờ.', assetCare: '', repairs: '', handover: '',
      } });
      await step('post', changes, 400, tenant, { ...terms, proposal: { ...terms.proposal, clauses: { rent: '1' } } });
      const requested = await step('post', changes, 201, tenant, terms);
      assert.equal((await step('post', changes, 201, tenant, terms)).id, requested.id);
      await step('post', changes, 409, tenant, { ...terms, proposal: { ...terms.proposal, reason: 'Nội dung khác.' } });
      await step('post', changes, 409, host, submit(first.id, { kind: 'RENEWAL', endOn: dayFromToday(5), reason }));
      await immutable(() => tx.$executeRaw`UPDATE "ContractChangeRequest" SET "requestKey" = 'edited' WHERE id = ${requested.id}::uuid`);
      const decision = (id: string) => changes + '/' + id + '/decision';
      await step('post', decision(requested.id), 403, tenant, { action: 'APPROVE', revision: 1 });
      await step('post', decision(requested.id), 409, host, { action: 'APPROVE', revision: 2 });
      const accepted = await step('post', decision(requested.id), 200, host, { action: 'APPROVE', revision: 1 });
      assert.equal(accepted.status, 'APPLIED');
      assert.deepEqual(await step('post', decision(requested.id), 200, host, { action: 'APPROVE', revision: 1 }), accepted);
      const versions = (await step('get', path + '/terms', 200, host)).versions;
      assert.equal(versions[0].content.clauses.useRules, 'Giữ yên tĩnh sau 23 giờ.');
      assert.deepEqual(versions[0].receipts, []);
      assert.equal(versions[1].contentHash, first.contentHash);
      assert.deepEqual(versions[1].receipts, [received]);
      assert.deepEqual((await summary(tenant)).currentVersion, { number: 2, receivedAt: null });
      await step('post', changes, 409, host, submit(first.id, { kind: 'RENEWAL', endOn: dayFromToday(5), reason }));
      const reject = await step('post', changes, 201, tenant,
        submit(versions[0].id, { kind: 'RENEWAL', endOn: dayFromToday(7), reason }));
      assert.equal((await step('post', decision(reject.id), 200, host,
        { action: 'REJECT', revision: 1, note: 'Hai bên chưa thống nhất.' })).status, 'REJECTED');
      const extension = await step('post', changes, 201, host,
        submit(versions[0].id, { kind: 'RENEWAL', endOn: dayFromToday(12), reason }));
      await step('post', decision(extension.id), 409, tenant, { action: 'APPROVE', revision: 1 });
      await step('post', decision(extension.id), 200, tenant, { action: 'APPROVE', revision: 1, documentRef: marker + '-renewed' });
      const renewed = (await step('get', path + '/terms', 200, tenant)).versions[0];
      assert.deepEqual(renewed.content.billing, first.content.billing);
      assert.equal(renewed.content.endDate, dayFromToday(12));
      assert.equal(await tx.contractAmendment.count({ where: { contractId: lease.id } }), 1);
      console.log('PASS competing proposals, retry, stale revision, rejection and date-only renewal');

      const laterPeriod = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1)).toISOString().slice(0, 7);
      const bill = (period: string) => step('post', '/invoices', 201, host, { contractId: lease.id, period,
        electricityOld: '0', electricityNew: '1', waterOld: '0', waterNew: '0' });
      const paid = await bill(start.slice(0, 7));
      await step('post', '/invoices/' + paid.id + '/pay', 200, host, { method: 'cash', idempotencyKey: randomUUID() });
      const pending = await bill(laterPeriod);
      await step('post', '/invoices/' + pending.id + '/payment-report', 201, tenant, { idempotencyKey: randomUUID() });
      const people = await step('get', '/tenants', 200, host);
      assert.equal(people.find((row: { id: string }) => row.id === tenant.tenantId).stay.roomCode, 'TERMS-MAIN');
      assert.deepEqual(people.find((row: { id: string }) => row.id === tenant.tenantId).stay.roommates, ['Người thuê QA']);
      assert.deepEqual(await step('get', '/tenants', 200, otherHost), []);
      await step('get', '/tenants', 403, tenant);
      console.log('PASS tenant listing includes residents and roommates within the owner scope');

      await tx.invoiceCharge.create({ data: { invoiceId: pending.id, roomId: room.id, name: 'Internet QA', unit: 'tháng', quantity: 1, unitPrice: 50000 } });
      const financePath = '/landlord/finance?month=' + laterPeriod;
      const expectedFinance = { issued: 2003000, received: 0, outstanding: 2003000, overdue: 2003000, pending: 2003000 };
      const finance = await step('get', financePath, 200, host);
      assert.deepEqual(Object.fromEntries(Object.entries(finance).map(([key, amount]) => [key, Number(amount)])), expectedFinance);
      assert.ok(Object.values(await step('get', financePath, 200, otherHost)).every(amount => Number(amount) === 0));
      await step('get', financePath, 403, tenant);
      await step('get', '/landlord/finance?month=2026-13', 400, host);
      const detailPath = '/landlord/finance/invoices?month=' + laterPeriod + '&view=billed';
      const { items, hasMore } = await step('get', detailPath, 200, host);
      assert.equal(hasMore, false);
      assert.equal(items.length, 1);
      assert.deepEqual([items[0].rent, items[0].electricity, items[0].water, items[0].other], ['2000000.00', '3000.00', '0.00', '0.00']);
      assert.deepEqual(items[0].charges, [{ name: 'Internet QA', amount: '50000.00' }]);
      assert.equal(items[0].payments[0].status, 'pending');
      assert.deepEqual((await step('get', detailPath, 200, otherHost)).items, []);
      const receiptMonth = now.slice(0, 7);
      assert.equal(Number((await step('get', '/landlord/finance?month=' + receiptMonth, 200, host)).received), 2003000);
      const payments = (await step('get', '/landlord/finance/invoices?month=' + receiptMonth + '&view=received', 200, host)).items;
      assert.equal(payments.length, 1);
      assert.equal(payments[0].id, paid.id);
      assert.equal(payments[0].payments[0].amount, '2003000.00');
      console.log('PASS landlord finances distinguish billing and confirmed receipts, display stored charges, and isolate owners');
      const worker = new Proxy(client, { get(object, key, receiver) {
        if (key === '$queryRaw') return (query: TemplateStringsArray, ...values: unknown[]) =>
          query.join('').includes('FROM "Invoice" i') ? Promise.resolve([{ id: pending.id, roomId: room.id }]) : tx.$queryRaw(query, ...values);
        return Reflect.get(object, key, receiver);
      } });
      assert.deepEqual(await processOverdueInvoices(worker, new Date(dayFromToday(65))), { overdueCount: 1, warningCount: 1 });
      assert.equal(await tx.notification.count({ where: { userId: host.id, eventKey: 'invoice:' + pending.id + ':overdue-30' } }), 1);
      assert.equal((await tx.contract.findUniqueOrThrow({ where: { id: lease.id } })).active, true);
      assert.equal((await tx.tenancy.findUniqueOrThrow({ where: { id: primaryStay.id } })).endedAt, null);
      const balanceBefore = await step('get', path + '/settlement?page=1&limit=20', 200, tenant);
      assert.equal(balanceBefore.length, 2);
      assert.equal(balanceBefore[0].payments[0].status, 'pending');
      assert.equal(balanceBefore[0].outstanding, '2003000.00');
      assert.equal(balanceBefore[1].payments[0].status, 'confirmed');
      assert.equal(balanceBefore[1].outstanding, '0.00');
      assert.equal(balanceBefore[1].received, '2003000.00');
      const periodRows = { contractId: lease.id };
      const history = await tx.invoice.findMany({ where: periodRows, orderBy: { id: 'asc' }, include: { payments: true } });
      console.log('PASS read-only reconciliation and 30-day warnings with open occupancy');

      const handovers = path + '/handovers';
      const inspect = { versionId: renewed.id, previousId: null, actualOn: now, condition: 'Phòng và tài sản đủ để bàn giao.',
        items: [{ name: 'Ghế', quantity: 1, condition: 'Tốt' }], keys: 'Hai chìa khóa', electricity: '125.250', water: '21' };
      const checkIn = await step('post', handovers, 201, host, { ...inspect, kind: 'CHECK_IN', requestKey: randomUUID() });
      const confirm = (id: string, user: User, status = 200, input = { decision: 'CONFIRMED', note: '' }) =>
        step('post', handovers + '/' + id + '/confirmation', status, user, input);
      await confirm(checkIn.id, host);
      await confirm(checkIn.id, tenant);
      assert.equal((await step('get', legacyPath + '/terms', 200, otherTenant)).lifecycle, 'AWAITING_HANDOVER');
      const expiryDb = new Proxy(client, { get(object, key, receiver) {
        if (key !== 'contract') return Reflect.get(object, key, receiver);
        return { findMany: (args: Prisma.ContractFindManyArgs) =>
          tx.contract.findMany({ ...args, where: { ...args.where, id: legacy.id } }) };
      } });
      assert.equal(await closeExpiredContracts(expiryDb, midnight), 0);
      assert.equal((await tx.contract.findUniqueOrThrow({ where: { id: legacy.id } })).active, true);
      await step('post', '/contracts/' + legacy.id + '/end', 409, host, { endDate: now, reason: 'Không bỏ qua bàn giao.' });
      await step('post', handovers, 409, host, { ...inspect, kind: 'CHECK_OUT', requestKey: randomUUID() });
      const departure = await tx.tenancyDepartureRequest.create({ data: { roomId: room.id,
        requesterTenantId: roommate.tenantId!, departingTenantId: tenant.tenantId!, reason: 'Kiểm tra lối kết thúc cũ.' } });
      await step('patch', '/v1/tenancies/departure-requests/' + departure.id, 409, host,
        { status: 'accepted', decisionNote: 'Không bỏ qua bàn giao.' });
      const terminate = await step('post', changes, 201, tenant,
        submit(renewed.id, { kind: 'TERMINATION', endOn: now, reason }));
      await step('post', decision(terminate.id), 409, host, { action: 'APPROVE', revision: 1 });
      assert.equal((await step('post', decision(terminate.id), 200, host,
        { action: 'APPROVE', revision: 1, documentRef: marker + '-ended' })).status, 'ACCEPTED');
      const out = { ...inspect, kind: 'CHECK_OUT', requestKey: randomUUID() };
      const firstOut = await step('post', handovers, 201, host, out);
      assert.equal((await step('post', handovers, 201, host, out)).id, firstOut.id);
      await confirm(firstOut.id, host);
      assert.equal((await tx.contract.findUniqueOrThrow({ where: { id: lease.id } })).active, true);
      await confirm(firstOut.id, tenant, 200, { decision: 'DISPUTED', note: 'Chưa thống nhất chỉ số nước.' });
      await confirm(firstOut.id, tenant, 409);
      assert.equal((await tx.tenancy.findUniqueOrThrow({ where: { id: primaryStay.id } })).endedAt, null);
      const lastOut = await step('post', handovers, 201, tenant, { ...out, requestKey: randomUUID(), previousId: firstOut.id, water: '22' });
      assert.equal(lastOut.number, 2);
      await immutable(() => tx.$executeRaw`UPDATE "ContractHandover" SET condition = 'edited' WHERE id = ${lastOut.id}::uuid`);
      await confirm(lastOut.id, tenant);
      const confirmed = await confirm(lastOut.id, host);
      assert.deepEqual(await confirm(lastOut.id, host), confirmed);
      await immutable(() => tx.$executeRaw`DELETE FROM "ContractHandoverConfirmation" WHERE "handoverId" = ${lastOut.id}::uuid`);
      const closed = await step('get', path + '/terms', 200, tenant);
      assert.equal(closed.lifecycle, 'ENDED');
      assert.equal(closed.versions[0].content.endDate, now);
      assert.equal(closed.changes.find((item: { id: string }) => item.id === terminate.id).status, 'APPLIED');
      assert.equal((await tx.tenancy.findUniqueOrThrow({ where: { id: roommateStay.id } })).endedAt, null);
      assert.ok((await tx.tenancy.findUniqueOrThrow({ where: { id: primaryStay.id } })).endedAt);
      const roomAfter = await tx.room.findUniqueOrThrow({ where: { id: room.id } });
      assert.deepEqual([roomAfter.status, roomAfter.currentOccupantsCount], ['occupied', 1]);
      assert.deepEqual(await tx.invoice.findMany({ where: periodRows, orderBy: { id: 'asc' }, include: { payments: true } }), history);
      assert.deepEqual(await step('get', path + '/settlement', 200, host), balanceBefore);
      console.log('PASS both handovers, disagreement, legacy bypass, consensual exit, roommate and financial records preserved');
      throw rollback;
    }, { timeout: 90000 }), error => error === rollback);
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    assert.equal(await db.property.count({ where: { name: marker } }), 0);
    console.log('PASS QA fixture rollback confirmed');
  } finally { await db.$disconnect(); }
}

main().catch(error => { console.error(error instanceof Error ? error.message : 'Contract terms QA failed'); process.exitCode = 1; });
