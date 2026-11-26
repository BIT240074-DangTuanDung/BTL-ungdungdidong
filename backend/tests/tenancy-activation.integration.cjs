const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const request = require('supertest');

const target = new URL(process.env.TEST_DATABASE_URL);
assert.equal(target.protocol, 'postgresql:');
assert.equal(target.host + target.pathname + target.search + target.hash,
  '127.0.0.1:55437/trohome_phase6b_qa?schema=public');
assert.notEqual(process.env.NODE_ENV, 'production');
process.env.TENANCY_SIGNING_ENABLED = 'true';
process.env.MARKETPLACE_ENABLED = 'true';
process.env.CAMPAIGN_MODE = 'enabled';
process.env.REFERRAL_INTAKE_ENABLED = 'false';
const build = path.resolve(__dirname, '../node_modules/.cache',
  process.env.TROHOME_TEST_6C === '1' ? 'trohome-phase6c' : 'trohome-phase6b-v22');
const { PrismaClient } = require(path.join(build, 'client'));
const { createApp } = require(path.join(build, 'dist/app.js'));
const { businessDay } = require(path.join(build, 'dist/services/contract-terms.js'));
const { contractActivation, readSigningEvidence } = require(path.join(build, 'dist/services/tenancy-activation.js'));
const { Sessions } = require(path.join(build, 'dist/services/sessions.js'));
const db = new PrismaClient({ datasourceUrl: target.href });
const rollback = new Error('PHASE_6B_ROLLBACK');
const marker = 'qa6b_' + randomUUID().replaceAll('-', '').slice(0, 12);
const counts = () => Promise.all([
  db.user.count({ where: { username: { startsWith: marker } } }),
  db.property.count({ where: { name: { startsWith: marker } } }),
]);
async function identity(tx) {
  const [row] = await tx.$queryRawUnsafe(
    "SELECT inet_server_port() AS port, current_database() AS db, current_schema() AS schema, " +
    "host(inet_server_addr()) AS address, system_identifier::text AS cluster, " +
    "(to_regclass('public.\"TenancySigning\"') IS NOT NULL " +
    "AND to_regclass('public.\"InvoicePromotion_applicationId_idx\"') IS NOT NULL " +
    "AND to_regclass('public.\"OperatingExpense_active_repair_key\"') IS NOT NULL " +
    "AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'OperatingExpense_scope_guard' AND tgenabled = 'O') " +
    "AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'InvoicePromotion_snapshot_guard') " +
    "AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' " +
    "AND table_name = 'PromotionApplication' AND column_name = 'discountPeriods')) AS ready " +
    "FROM pg_control_system()"
  );
  assert.deepEqual(row, { port: 55437, db: 'trohome_phase6b_qa', schema: 'public',
    address: '127.0.0.1', cluster: '7712123461138935384', ready: true });
}

async function cases(tx) {
  await identity(tx);
  const proxy = new Proxy(tx, { get(delegate, key, receiver) {
    if (key === '$transaction') return operations => Array.isArray(operations) ? Promise.all(operations) : operations(tx);
    return Reflect.get(delegate, key, receiver);
  } });
  const sessions = new Sessions();
  const api = request(createApp(proxy, { sessions }));
  const account = (suffix, role) => tx.user.create({ data: {
    username: marker + suffix, fullName: 'Phase 6B QA', phone: '0900000001', passwordHash: 'temporary-credential', role,
    ...(role === 'host' ? { landlordProfile: { create: { displayName: 'Phase 6B QA', status: 'APPROVED' } } }
      : { tenant: { create: { fullName: 'Phase 6B QA', phone: '0900000001' } } }),
  } });
  const [host, outsider, first, second, roommate, future, legacy] = await Promise.all([
    account('host', 'host'), account('other', 'host'), account('one', 'tenant'),
    account('two', 'tenant'), account('mate', 'tenant'), account('future', 'tenant'), account('legacy', 'tenant'),
  ]);
  const property = await tx.property.create({ data: { ownerId: host.id, name: marker, address: 'Phase 6B QA', registeredRoomCount: 8 } });
  const elsewhere = await tx.property.create({ data: { ownerId: outsider.id, name: marker + ' other', address: 'Phase 6B QA', registeredRoomCount: 4 } });
  const today = businessDay();
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const period = today.slice(0, 7);
  const openedAt = new Date(Date.parse(today) - 172800000);
  const createRoom = async (code, occupants, propertyId = property.id) => tx.room.create({ data: {
    code, propertyId, floor: 1, area: 20, price: 2000000, deposit: 0,
    maxOccupants: 4, currentOccupantsCount: occupants, status: occupants ? 'occupied' : 'vacant',
    electricityRate: 3000, waterRate: 10000,
  } });
  const [main, secondRoom, futureRoom, legacyRoom, foreignRoom] = await Promise.all([
    createRoom('B6-MAIN', 2), createRoom('B6-SECOND', 1), createRoom('B6-FUTURE', 1),
    createRoom('B6-LEGACY', 1), createRoom('B6-OTHER', 0, elsewhere.id),
  ]);
  const stay = (room, person) => tx.tenancy.create({ data: { roomId: room.id, tenantId: person.tenantId, startedAt: openedAt } });
  const [primary, mate] = await Promise.all([
    stay(main, first), stay(main, roommate), stay(secondRoom, second), stay(futureRoom, future), stay(legacyRoom, legacy),
  ]);

  async function step(method, url, actor, expected, body) {
    await tx.$executeRawUnsafe('SAVEPOINT phase6b_http');
    const call = api[method]('/api' + url);
    if (actor) call.set('Authorization', 'Bearer ' + sessions.issue(actor.id, actor.passwordHash).token);
    if (body) call.send(body);
    const response = await call;
    if (response.status >= 400) await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT phase6b_http');
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT phase6b_http');
    assert.equal(response.status, expected, method + ' ' + url.replace(/[a-f0-9-]{36}/g, ':id') +
      ' ' + JSON.stringify(response.body.error ?? ''));
    return response.body.data ?? response.body.error;
  }
  const signing = room => '/v1/tenancy-signing/rooms/' + room.id + '/signing';
  const invoiceContext = room => '/rooms/' + room.id + '/invoice-context';
  const invoiceForm = (contract, month = period) => ({
    contractId: contract.id, period: month, electricityOld: '1', electricityNew: '3',
    waterOld: '0', waterNew: '2', other: '40000', otherNote: 'Phí dịch vụ QA',
  });
  const form = (room, person, startDate = today) => ({
    roomId: room.id, tenantId: person.tenantId, startDate, monthlyRent: '2000000',
  });
  async function choose(room, actor, row, expected = 200, key = row.requestId, choice = 'SIGNED') {
    return step('post', signing(room) + '/' + row.id + '/choice', actor, expected,
      { choice, requestId: key, expectedChoiceId: row.expectedChoiceId });
  }
  const getRow = async (room, actor, id) => {
    const rows = (await step('get', signing(room), actor, 200)).signings;
    return id ? rows.find(row => row.id === id) : rows[0];
  };

  assert.equal((await step('get', invoiceContext(main), host, 200)).activation.code, 'MISSING_CONTRACT');
  await step('get', invoiceContext(main), outsider, 404);
  await step('get', invoiceContext(main), first, 403);
  const original = (await step('post', signing(main), host, 200, { tenancyId: primary.id })).signings[0];
  const mateRecord = (await step('post', signing(main), host, 200, { tenancyId: mate.id })).signings.find(row => row.id !== original.id);
  await choose(main, roommate, original, 404);
  await choose(main, outsider, original, 404);
  await choose(main, host, original);
  assert.equal((await getRow(main, first)).activation.code, 'WAITING_TENANT');
  await choose(main, host, original); // Same request and expected version.
  await choose(main, first, await getRow(main, first));
  assert.equal((await getRow(main, first)).activation.code, 'MISSING_CONTRACT');
  await choose(main, host, await getRow(main, host, mateRecord.id));
  await choose(main, roommate, await getRow(main, roommate));
  assert.equal(await tx.contract.count({ where: { roomId: main.id } }), 0);

  const lease = await step('post', '/contracts', host, 201, form(main, first));
  await step('post', '/contracts', host, 409, form(main, roommate));
  assert.equal((await getRow(main, first)).activation.code, 'EFFECTIVE');
  assert.equal((await getRow(main, roommate)).roomHasOtherPayer, true);
  assert.equal((await step('get', invoiceContext(main), host, 200)).contract.id, lease.id);
  assert.equal((await step('get', '/contracts/' + lease.id, first, 200)).activation.code, 'EFFECTIVE');
  await step('get', '/contracts/' + lease.id, roommate, 404);
  assert.equal((await tx.tenancy.findUnique({ where: { id: primary.id } })).startedAt.getTime(), openedAt.getTime());
  const events = await tx.$queryRawUnsafe('SELECT count(*)::int AS count FROM "TenancySigningChoice" WHERE "signingId" = $1::uuid', original.id);
  assert.equal(events[0].count, 2);
  assert.equal(await tx.notification.count({ where: { eventKey: 'contract:' + lease.id + ':effective' } }), 2);

  const live = await step('post', '/contracts', host, 201, form(secondRoom, second));
  assert.equal((await step('get', invoiceContext(secondRoom), host, 200)).activation.code, 'WAITING_BOTH');
  await choose(secondRoom, second, await getRow(secondRoom, second));
  assert.equal((await getRow(secondRoom, host)).activation.code, 'WAITING_HOST');
  assert.equal((await step('post', '/invoices/retry-safe', host, 409, invoiceForm(live))).code, 'CONTRACT_NOT_EFFECTIVE');
  await choose(secondRoom, host, await getRow(secondRoom, host));
  assert.equal((await getRow(secondRoom, second)).activation.code, 'EFFECTIVE');

  const later = await step('post', '/contracts', host, 201, form(futureRoom, future, tomorrow));
  await choose(futureRoom, host, await getRow(futureRoom, host));
  await choose(futureRoom, future, await getRow(futureRoom, future));
  assert.equal((await getRow(futureRoom, host)).activation.code, 'FUTURE');
  assert.equal((await step('post', '/invoices/retry-safe', host, 409, invoiceForm(later, tomorrow.slice(0, 7)))).code, 'CONTRACT_NOT_EFFECTIVE');
  const futureContract = await tx.contract.findUniqueOrThrow({ where: { id: later.id } });
  const futureEvidence = (await readSigningEvidence(tx, [futureRoom.id]))[0];
  assert.equal(contractActivation(futureContract, futureEvidence,
    new Date(tomorrow + 'T01:00:00+07:00')).code, 'EFFECTIVE');

  const old = await tx.contract.create({ data: { ...form(legacyRoom, legacy), startDate: new Date(today), deposit: 0 } });
  const oldInvoice = await step('post', '/invoices/retry-safe', host, 201, invoiceForm(old));
  const oldPayment = await step('post', '/invoices/' + oldInvoice.id + '/pay', host, 200,
    { method: 'cash', idempotencyKey: randomUUID() });
  const historical = await Promise.all([tx.contract.findUnique({ where: { id: old.id } }),
    tx.invoice.findUnique({ where: { id: oldInvoice.id } }), tx.payment.findUnique({ where: { id: oldPayment.id } })]);

  const inquiry = await tx.inquiry.create({ data: { roomId: main.id, userId: first.id, name: '6B QA', phone: '0900000001', status: 'accepted' } });
  const campaign = await tx.campaign.create({ data: {
    ownerId: host.id, propertyId: property.id, roomId: main.id, kind: 'PROMOTION', title: 'QA V21', description: 'Test',
    startsAt: openedAt, endsAt: new Date(Date.parse(tomorrow) + 86400000), discountType: 'PERCENT', discountValue: 50,
    discountPeriods: 3,
  } });
  await tx.promotionApplication.create({ data: { inquiryId: inquiry.id, campaignId: campaign.id, approvedVersion: 1, title: campaign.title,
    originalRent: 2000000, discountAmount: 1000000, discountPeriods: 3, conditionsSnapshot: 'Ba kỳ', acceptedListingVersion: 1,
    contractId: lease.id, period, committedAt: new Date() } });
  const discount = await step('post', '/invoices/retry-safe', host, 201, invoiceForm(lease));
  assert.equal(Number(discount.rent), 1000000);
  assert.equal(Number(discount.total), 1066000);
  const replay = await step('post', '/invoices/retry-safe', host, 201, invoiceForm(lease));
  assert.equal(replay.id, discount.id);
  const fourth = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)) + 2, 1)).toISOString().slice(0, 7);
  assert.equal(Number((await step('post', '/invoices/retry-safe', host, 201, invoiceForm(lease, fourth))).rent), 2000000);
  assert.equal(await tx.invoicePromotion.count({ where: { invoiceId: discount.id } }), 1);
  assert.deepEqual(await Promise.all([tx.contract.findUnique({ where: { id: old.id } }),
    tx.invoice.findUnique({ where: { id: oldInvoice.id } }), tx.payment.findUnique({ where: { id: oldPayment.id } })]), historical);

  const report = '/landlord/finance';
  const firstView = await step('get', report + '?month=' + period + '&roomId=' + legacyRoom.id, host, 200);
  assert.equal(Number(firstView.received), Number(oldInvoice.total));
  const year = await step('get', report + '?year=' + today.slice(0, 4) + '&propertyId=' + property.id + '&roomId=' + legacyRoom.id, host, 200);
  assert.deepEqual(year, firstView);
  const details = await step('get', report + '/invoices?year=' + today.slice(0, 4) + '&view=received&roomId=' + legacyRoom.id, host, 200);
  assert.equal(details.items.length, 1);
  assert.equal(details.items[0].id, oldInvoice.id);
  assert.equal(Number((await step('get', report + '?month=' + period + '&roomId=' + foreignRoom.id, host, 200)).received), 0);
  await step('get', report + '?month=' + period + '&year=' + today.slice(0, 4), host, 400);
  await step('get', report + '?month=' + period, first, 403);
  assert.equal(Number(firstView.expenses), 0);
  assert.equal(Number(firstView.net), Number(oldInvoice.total));

  const expenses = report + '/expenses';
  const roomRepair = await tx.repairRequest.create({ data: { roomId: main.id, tenantId: first.tenantId, description: 'QA · Thay bóng điện', status: 'completed' } });
  const cancelled = await tx.repairRequest.create({ data: { roomId: main.id, tenantId: first.tenantId, description: 'QA · Hủy', status: 'cancelled' } });
  assert.equal(await tx.operatingExpense.count({ where: { propertyId: property.id } }), 0);
  const repairQuery = report + '/expense-repairs?roomId=' + main.id;
  assert.deepEqual((await step('get', repairQuery, host, 200)).items.map(row => row.id), [roomRepair.id]);
  await step('get', repairQuery, outsider, 404);
  await step('get', repairQuery, first, 403);
  const common = { title: 'Chi phí chung QA', amount: '100000.00', spentOn: today, note: 'Có chứng từ',
    category: 'OPERATING', propertyId: property.id, roomId: null, repairRequestId: null, requestKey: randomUUID() };
  const repair = { ...common, title: 'Thay bóng điện QA', amount: '125500.25', category: 'REPAIR', roomId: main.id,
    repairRequestId: roomRepair.id, requestKey: randomUUID() };
  await step('post', expenses, host, 400, { ...common, amount: '0' });
  await step('post', expenses, host, 400, { ...common, spentOn: tomorrow });
  await step('post', expenses, host, 404, { ...common, propertyId: elsewhere.id });
  await step('post', expenses, first, 403, common);
  await step('post', expenses, host, 400, { ...repair, roomId: foreignRoom.id });
  await step('post', expenses, host, 400, { ...repair, roomId: secondRoom.id });
  await step('post', expenses, host, 409, { ...repair, repairRequestId: cancelled.id });
  const commonRow = await step('post', expenses, host, 201, common);
  const repairRow = await step('post', expenses, host, 201, repair);
  assert.equal((await step('post', expenses, host, 201, repair)).id, repairRow.id);
  await step('post', expenses, host, 409, { ...repair, amount: '2' });
  await step('post', expenses, host, 409, { ...repair, requestKey: randomUUID() });
  assert.deepEqual((await step('get', repairQuery, host, 200)).items, []);
  const listingQuery = expenses + '?month=' + period + '&propertyId=' + property.id;
  assert.equal((await step('get', listingQuery, host, 200)).items.length, 2);
  assert.deepEqual((await step('get', listingQuery, outsider, 200)).items, []);
  assert.deepEqual((await step('get', listingQuery + '&roomId=' + main.id, host, 200)).items.map(row => row.id), [repairRow.id]);
  const aggregate = await step('get', report + '?month=' + period + '&propertyId=' + property.id, host, 200);
  assert.equal(Number(aggregate.expenses), 225500.25);
  assert.equal(Number(aggregate.net), Number(oldInvoice.total) - 225500.25);
  assert.equal(Number((await step('get', report + '?month=' + period + '&roomId=' + main.id, host, 200)).expenses), 125500.25);
  const { requestKey: _, ...repairUpdate } = repair;
  await step('patch', expenses + '/' + repairRow.id, outsider, 404, { ...repairUpdate, version: 1 });
  const edited = await step('patch', expenses + '/' + repairRow.id, host, 200, { ...repairUpdate, amount: '175000.50', version: 1 });
  assert.equal(edited.amount, '175000.50');
  await step('patch', expenses + '/' + repairRow.id, host, 409, { ...repairUpdate, version: 1 });
  await step('delete', expenses + '/' + repairRow.id, outsider, 404, { version: edited.version, confirmed: true });
  await step('delete', expenses + '/' + repairRow.id, host, 400, { version: edited.version, confirmed: false });
  await step('delete', expenses + '/' + repairRow.id, host, 409, { version: 1, confirmed: true });
  await step('delete', expenses + '/' + repairRow.id, host, 204, { version: edited.version, confirmed: true });
  assert.ok((await tx.operatingExpense.findUnique({ where: { id: repairRow.id } })).deletedAt);
  assert.equal((await step('post', expenses, host, 410, repair)).code, 'EXPENSE_UNAVAILABLE');
  assert.equal((await step('get', listingQuery, host, 200)).items[0].id, commonRow.id);
  assert.equal(Number((await step('get', report + '?month=' + period + '&propertyId=' + property.id, host, 200)).expenses), 100000);
  await step('post', expenses, host, 201, { ...common, spentOn: '2025-01-01', amount: '10', requestKey: randomUUID() });
  await step('post', expenses, host, 201, { ...common, spentOn: '2025-12-31', amount: '20', requestKey: randomUUID() });
  assert.equal(Number((await step('get', report + '?year=2025&propertyId=' + property.id, host, 200)).net), -30);
  assert.equal(Number((await step('get', report + '?month=2025-01&propertyId=' + property.id, host, 200)).expenses), 10);

  await tx.$executeRawUnsafe('SAVEPOINT direct_expense_check');
  await assert.rejects(tx.operatingExpense.update({ where: { id: commonRow.id }, data: { roomId: foreignRoom.id } }));
  await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT direct_expense_check');
  await tx.$executeRawUnsafe('RELEASE SAVEPOINT direct_expense_check');
  console.log('PASS two-party signing, missing Contract with two roommates, future effective date, idempotency, access and notifications');
  console.log('PASS bill after activation, V21 rent-only discount and fourth period, historical records, confirmed receipts and scoped finance');
  console.log('PASS expense create/edit/delete, request replay, repair ownership and deduplication, archived removal, four finance filters and exact net');
  throw rollback;
}

async function main() {
  await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await identity(tx);
  });
  assert.deepEqual(await counts(), [0, 0]);
  await assert.rejects(db.$transaction(cases, { maxWait: 15000, timeout: 100000 }), error => {
    if (error === rollback) return true;
    throw error;
  });
  assert.deepEqual(await counts(), [0, 0]);
  console.log('PASS PostgreSQL 55437, V22 schema verified; test transaction rolled back');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());

