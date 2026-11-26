import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient, type InvoiceStatus } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { Sessions } from '../src/services/sessions';
import { processOverdueInvoices } from '../src/services/invoice-overdue';

// Use committed fixtures so that two independent PostgreSQL connections can see
// the same invoice. Restrict both workers to that fixture before allowing writes.
async function checkConcurrentWorkers(url: URL) {
  const clients = [new PrismaClient({ datasourceUrl: url.href }), new PrismaClient({ datasourceUrl: url.href })];
  const [db] = clients;
  const ownerId = randomUUID(), tenantId = randomUUID(), propertyId = randomUUID();
  const roomId = randomUUID(), contractId = randomUUID(), invoiceId = randomUUID();
  let committed = false;
  try {
    for (const client of clients) {
      const [target] = await client.$queryRaw<{ name: string; schema: string }[]>`SELECT current_database() AS name, current_schema() AS schema`;
      assert.deepEqual(target, { name: 'trohome_test', schema: 'public' });
    }
    await db.$transaction(async tx => {
      await tx.user.create({ data: { id: ownerId, username: ownerId, role: 'host', passwordHash: 'fixture', fullName: 'Concurrency test', phone: '0900000000' } });
      await tx.tenant.create({ data: { id: tenantId, fullName: 'Concurrency test', phone: '0900000000' } });
      await tx.property.create({ data: { id: propertyId, ownerId, name: 'QA', address: 'QA' } });
      await tx.room.create({ data: { id: roomId, propertyId, code: 'QA', floor: 1, area: 20, price: 1000, deposit: 0, electricityRate: 1, waterRate: 1 } });
      await tx.contract.create({ data: { id: contractId, roomId, tenantId, monthlyRent: 1000, deposit: 0, startDate: new Date('1990-01-01') } });
      await tx.invoice.create({ data: { id: invoiceId, contractId, roomId, tenantId, period: '1990-01', dueDate: new Date('1990-02-01'), status: 'unpaid', rent: 1000,
        electricityRate: 1, waterRate: 1, electricityOld: 0, electricityNew: 0, waterOld: 0, waterNew: 0 } });
    });
    committed = true;
    let ready = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const timer = setTimeout(release, 15000);
    try {
      const results = await Promise.allSettled(clients.map(client => {
        const worker = new Proxy(client, { get(target, key) {
          if (key !== '$queryRaw') return Reflect.get(target, key);
          return async (sql: TemplateStringsArray, ...values: unknown[]) => {
            const rows = await target.$queryRaw<{ id: string; roomId: string }[]>(sql, ...values);
            if (!sql[0].includes('FROM "Invoice"')) return rows;
            assert.deepEqual(rows, [{ id: invoiceId, roomId }]);
            if (++ready === 2) release();
            await gate;
            assert.equal(ready, 2, 'both workers must select the fixture before processing');
            return rows;
          };
        } });
        return processOverdueInvoices(worker, new Date('1990-03-04T12:00:00Z'));
      }));
      const counts = results.map(result => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
      });
      assert.equal(counts.reduce((n, r) => n + r.warningCount, 0), 1);
      assert.equal(counts.reduce((n, r) => n + r.overdueCount, 0), 1);
      assert.equal(await db.notification.count({ where: { userId: ownerId, eventKey: 'invoice:' + invoiceId + ':overdue-30' } }), 1);
    } finally { clearTimeout(timer); }
  } finally {
    try {
      if (committed) await db.$transaction([
        db.notification.deleteMany({ where: { userId: ownerId } }),
        db.invoice.delete({ where: { id: invoiceId } }), db.contract.delete({ where: { id: contractId } }),
        db.room.delete({ where: { id: roomId } }), db.property.delete({ where: { id: propertyId } }),
        db.tenant.delete({ where: { id: tenantId } }), db.user.delete({ where: { id: ownerId } }),
      ]);
    } finally { await Promise.all(clients.map(client => client.$disconnect())); }
  }
}

async function main() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  assert.equal(url.pathname, '/trohome_test');
  assert.notEqual(process.env.NODE_ENV, 'production');
  const db = new PrismaClient({ datasourceUrl: url.href });
  const rollback = new Error('ROLLBACK_FIXTURES');
  const now = new Date('2005-05-01T12:00:00Z');
  let passed = 0;
  try {
    await db.$transaction(async tx => {
      const [target] = await tx.$queryRaw<{ name: string; schema: string }[]>`SELECT current_database() AS name, current_schema() AS schema`;
      assert.equal(target.name, 'trohome_test');
      assert.equal(target.schema, 'public');
      const client = new Proxy(tx, {
        get(target, key) {
          if (key === '$transaction') return (run: (inner: typeof tx) => unknown) => run(tx);
          return Reflect.get(target, key);
        },
      }) as unknown as PrismaClient;
      const users = await Promise.all((['host','host','tenant'] as const).map(role => tx.user.create({ data: {
        username: randomUUID(), passwordHash: 'fixture', role, fullName: 'QA ' + role, phone: '0900000000',
        ...(role === 'tenant' ? { tenant: { create: { fullName: 'Resident', phone: '0900000000' } } } : {}),
      } })));
      const [owner, other, resident] = users;
      const property = await tx.property.create({ data: { ownerId: owner.id, name: 'QA', address: 'QA' } });
      const room = await tx.room.create({ data: { propertyId: property.id, code: 'QA', floor: 1, area: 20, price: 1000, deposit: 0, electricityRate: 1, waterRate: 1, status: 'occupied', currentOccupantsCount: 1 } });
      const tenantId = resident.tenantId!;
      const stay = await tx.tenancy.create({ data: { roomId: room.id, tenantId } });
      const contract = await tx.contract.create({ data: { roomId: room.id, tenantId, monthlyRent: 1000, deposit: 0, startDate: new Date('1990-01-01') } });
      let sequence = 0;
      function bill(days: number, status: InvoiceStatus) {
        const period = new Date(Date.UTC(1995, sequence++, 1)).toISOString().slice(0, 7);
        return { id: randomUUID(), roomId: room.id, tenantId, contractId: contract.id, period, status,
          dueDate: new Date(Date.UTC(2005, 4, 1 - days)), paidAt: status === 'paid' ? now : null,
          rent: 1000, electricityRate: 1, waterRate: 1, electricityOld: 0, electricityNew: 0, waterOld: 0, waterNew: 0 };
      }
      const bulk = Array.from({ length: 105 }, () => bill(31, 'overdue'));
      const cases = [29, 30, 31].flatMap(days => (['unpaid','paid','pending'] as const).map(kind =>
        ({ days, kind, row: bill(days, kind === 'paid' ? 'paid' : 'unpaid') })));
      await tx.invoice.createMany({ data: [...bulk, ...cases.map(c => c.row)] });
      for (const c of cases.filter(c => c.kind === 'pending')) {
        await tx.payment.create({ data: { invoiceId: c.row.id, recordedById: resident.id, amount: 1000, method: 'cash', idempotencyKey: randomUUID() } });
      }
      const listInvoices = () => tx.invoice.findMany({ where: { roomId: room.id }, orderBy: { id: 'asc' } });
      const listPayments = () => tx.payment.findMany({ where: { invoice: { roomId: room.id } }, orderBy: { id: 'asc' } });
      const before = await listInvoices();
      const beforePayments = await listPayments();
      await processOverdueInvoices(client, now);
      async function notices() {
        return tx.notification.findMany({ where: { userId: owner.id, eventKey: { endsWith: ':overdue-30' } }, orderBy: { id: 'asc' } });
      }
      const alerts = await notices();
      for (const { days, kind, row } of cases) {
        const found = alerts.filter(n => n.eventKey === `invoice:${row.id}:overdue-30`);
        assert.equal(found.length, days >= 30 && kind !== 'paid' ? 1 : 0);
        if (found.length) {
          assert.equal(found[0].route, '/invoice/' + row.id);
          assert.ok(found[0].body.includes(room.code));
          assert.equal(found[0].body.includes('chờ xác nhận'), kind === 'pending');
        }
        if (kind === 'paid') assert.equal(await tx.notification.count({ where: { eventKey: { startsWith: 'invoice:' + row.id + ':' } } }), 0);
        console.log('PASS', days, kind); passed++;
      }
      for (const row of bulk) assert.ok(alerts.some(n => n.eventKey === `invoice:${row.id}:overdue-30`));
      assert.equal(alerts.length, 109);
      console.log('PASS 105 eligible invoices plus boundary cases'); passed++;
      await processOverdueInvoices(client, now);
      await processOverdueInvoices(client, now);
      assert.deepEqual(await notices(), alerts);
      console.log('PASS two repeat runs'); passed++;
      assert.deepEqual(await tx.contract.findUnique({ where: { id: contract.id } }), contract);
      assert.deepEqual(await tx.tenancy.findUnique({ where: { id: stay.id } }), stay);
      assert.deepEqual(await tx.room.findUnique({ where: { id: room.id } }), room);
      console.log('PASS contract, stay and occupied room unchanged'); passed++;
      const after = await listInvoices();
      after.forEach((invoice, i) => assert.deepEqual(invoice, {
        ...before[i], updatedAt: invoice.updatedAt, status: before[i].status === 'paid' ? 'paid' : 'overdue',
      }));
      assert.deepEqual(await listPayments(), beforePayments);
      console.log('PASS financial fields and payments unchanged'); passed++;
      const sessions = new Sessions();
      const api = request(createApp(client, { sessions }));
      for (const user of [other, resident, owner]) {
        const auth = 'Bearer ' + sessions.issue(user.id, user.passwordHash).token;
        const data = (await api.get('/api/notifications?limit=100').set('Authorization', auth).expect(200)).body.data;
        assert.ok(data.every((n: { userId: string }) => n.userId === user.id));
        if (user.id === owner.id) assert.ok(data.some((n: { eventKey: string }) => n.eventKey.endsWith(':overdue-30')));
        else assert.ok(!data.some((n: { eventKey: string }) => n.eventKey.endsWith(':overdue-30')));
        await api.patch('/api/notifications/' + alerts[0].id + '/read').set('Authorization', auth).expect(user.id === owner.id ? 204 : 404);
      }
      console.log('PASS notification access for owner, other landlord and tenant'); passed++;
      throw rollback;
    }, { timeout: 90000 });
  } catch (error) {
    if (error !== rollback) throw error;
    console.log(passed + ' checks passed; fixtures rolled back');
  } finally {
    await db.$disconnect();
  }
  await checkConcurrentWorkers(url);
  console.log('PASS two concurrent workers produced one warning; fixtures removed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
