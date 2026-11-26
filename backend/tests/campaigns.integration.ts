import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { PrismaClient, type Prisma } from '@prisma/client';
import { parse } from 'dotenv';
import request from 'supertest';
import { createApp } from '../src/app';
import { Sessions } from '../src/services/sessions';

const migration = '20261120100000_campaigns_and_first_month_promotions';
const rollback = new Error('ROLLBACK_CAMPAIGNS_QA');
const marker = 'campaign_qa_' + randomUUID();

async function main() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  const explicit = process.env.TEST_DATABASE_URL || (existsSync('.env.test') && parse(readFileSync('.env.test')).DATABASE_URL);
  const target = new URL(explicit || parse(readFileSync('.env')).DATABASE_URL);
  if (!explicit) target.pathname = '/trohome_test';
  assert.ok(['postgres:', 'postgresql:'].includes(target.protocol) && ['127.0.0.1', 'localhost'].includes(target.hostname));
  assert.equal(target.pathname, '/trohome_test');
  assert.equal(target.searchParams.get('schema') ?? 'public', 'public');
  target.search = '?schema=public';
  target.hash = '';
  const db = new PrismaClient({ datasourceUrl: target.href });
  const assertTarget = async (tx: Prisma.TransactionClient) => {
    const [identity] = await tx.$queryRaw<{ db: string; schema: string }[]>`
      SELECT current_database() AS db, current_schema() AS schema`;
    assert.deepEqual(identity, { db: 'trohome_test', schema: 'public' });
  };
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await assertTarget(tx);
      const [ready] = await tx.$queryRaw<{ applied: boolean; tables: boolean }[]>`
        SELECT EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name = ${migration}
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied,
          (to_regclass('public."Campaign"') IS NOT NULL AND to_regclass('public."PromotionApplication"') IS NOT NULL
            AND to_regclass('public."InvoicePromotion"') IS NOT NULL) AS tables
      `;
      assert.ok(ready.applied && ready.tables, 'BLOCKED: 4B migration is required on trohome_test before fixture writes.');
    });
    process.env.MARKETPLACE_ENABLED = 'true';
    process.env.CAMPAIGN_MODE = 'enabled';
    process.env.JWT_SECRET = '';
    await db.$transaction(async tx => {
      await assertTarget(tx);
      const userFields = { fullName: 'Nghiệm thu khuyến mãi', phone: '0900000000', passwordHash: 'qa-session-credential' };
      const host = await tx.user.create({ data: { ...userFields, username: marker + '_host', role: 'host',
        landlordProfile: { create: { displayName: 'Chủ trọ QA', status: 'APPROVED' } } } });
      const admin = await tx.user.create({ data: { ...userFields, username: marker + '_admin', role: 'admin' } });
      const tenant = await tx.user.create({ data: { ...userFields, username: marker + '_tenant', role: 'tenant',
        tenant: { create: { fullName: userFields.fullName, phone: userFields.phone } } } });
      const property = await tx.property.create({ data: { ownerId: host.id, name: marker, address: 'Khu trọ QA' } });
      const room = await tx.room.create({ data: { propertyId: property.id, code: 'QA-4B', floor: 1, area: 24,
        price: 2000000, deposit: 0, electricityRate: 3000, waterRate: 0, maxOccupants: 2 } });
      const listedAt = new Date();
      const listing = await tx.roomListing.create({ data: { roomId: room.id, title: marker, address: property.address,
        price: room.price, area: room.area, status: 'PUBLISHED', submittedAt: listedAt, publishedAt: listedAt,
        expiresAt: new Date(listedAt.getTime() + 3600000) } });
      const sessions = new Sessions();
      const auth = (account: typeof host) => ({ Authorization: 'Bearer ' + sessions.issue(account.id, account.passwordHash).token });
      // The production handlers run in the outer rollback transaction, with a savepoint per HTTP request.
      const transactionDb = new Proxy(tx, { get(object, key, receiver) {
        if (key === '$transaction') return (run: (client: Prisma.TransactionClient) => unknown) => run(tx);
        return Reflect.get(object, key, receiver);
      } }) as unknown as PrismaClient;
      const api = request(createApp(transactionDb, { sessions }));
      async function step(method: 'get' | 'post' | 'patch', path: string, status: number, account?: typeof host, body?: unknown) {
        await tx.$executeRaw`SAVEPOINT campaign_http`;
        const call = api[method]('/api' + path);
        if (account) call.set(auth(account));
        if (body !== undefined) call.send(body as object);
        const response = await call;
        if (response.status >= 400) await tx.$executeRaw`ROLLBACK TO SAVEPOINT campaign_http`;
        await tx.$executeRaw`RELEASE SAVEPOINT campaign_http`;
        assert.equal(response.status, status, method + ' ' + path + ' ' + response.body.error?.code);
        return response.body.data;
      }
      const program = { propertyId: property.id, roomId: room.id, title: 'Giảm tiền thuê kỳ đầu',
        description: 'Dành cho khách có yêu cầu thuê được chấp nhận.',
        kind: 'PROMOTION', discountType: 'PERCENT', discountValue: '12.5',
        startsAt: new Date(Date.now() - 60000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString() };
      const ownerBase = '/v1/landlord/campaigns';
      const publicPath = '/v1/public/listings/' + listing.id;
      const homePath = '/v1/public/listing-campaigns';
      const home = async (campaignId: string) => (await step('get', homePath, 200))
        .filter((entry: { campaign: { id: string } }) => entry.campaign.id === campaignId);
      const draft = await step('post', ownerBase, 201, host, program);
      assert.deepEqual((await step('get', publicPath, 200)).campaigns, []);
      assert.deepEqual(await home(draft.id), []);
      const pending = await step('post', ownerBase + '/' + draft.id + '/submit', 200, host, { version: draft.version });
      assert.deepEqual(await home(draft.id), []);
      const decision = '/v1/admin/campaigns/' + draft.id + '/decision';
      const approved = await step('post', decision, 200, admin, { status: 'APPROVED', version: pending.version });
      await step('post', decision, 409, admin, { status: 'REJECTED', version: pending.version, reason: 'Quyết định cũ' });
      const offer = (await step('get', publicPath, 200)).campaigns[0];
      assert.equal(offer.firstMonthRent, '1750000');
      const feed = await home(draft.id);
      assert.equal(feed.length, 1);
      assert.equal(feed[0].listing.id, listing.id);
      assert.equal(feed[0].campaign.firstMonthRent, offer.firstMonthRent);
      assert.equal(feed[0].campaign.originalRent, offer.originalRent);
      assert.equal(feed[0].campaign.discountAmount, offer.discountAmount);
      process.env.CAMPAIGN_MODE = 'billing';
      assert.deepEqual(await step('get', homePath, 200), []);
      process.env.CAMPAIGN_MODE = 'enabled';

      const adInput = { propertyId: property.id, title: 'Quảng bá khu trọ QA', kind: 'ADVERTISEMENT',
        description: program.description, startsAt: program.startsAt, endsAt: program.endsAt };
      const ad = await step('post', ownerBase, 201, host, adInput);
      const pendingAd = await step('post', ownerBase + '/' + ad.id + '/submit', 200, host, { version: ad.version });
      await step('post', '/v1/admin/campaigns/' + ad.id + '/decision', 200, admin, { status: 'APPROVED', version: pendingAd.version });
      assert.equal((await home(ad.id))[0].listing.id, listing.id);
      assert.equal((await home(ad.id))[0].campaign.firstMonthRent, null);
      await tx.campaign.update({ where: { id: ad.id }, data: { endsAt: new Date(Date.now() - 1000) } });
      assert.deepEqual(await home(ad.id), []);
      const form = { roomId: room.id, listingId: listing.id, name: 'Khách QA', phone: '0900000000',
        promotion: { campaignId: offer.id, approvedVersion: offer.approvedVersion, originalRent: offer.originalRent } };
      const inquiry = await step('post', '/inquiries', 201, tenant, form);
      assert.equal((await step('post', '/inquiries', 200, tenant, form)).id, inquiry.id);
      await step('patch', '/inquiries/' + inquiry.id + '/status', 200, host, { status: 'accepted' });
      await step('get', publicPath, 404);
      assert.deepEqual(await home(draft.id), []);
      const startDate = new Date().toISOString().slice(0, 10);
      const nextMonth = new Date(Date.UTC(Number(startDate.slice(0, 4)), Number(startDate.slice(5, 7)), 1)).toISOString().slice(0, 7);
      const lease = { roomId: room.id, tenantId: tenant.tenantId, inquiryId: inquiry.id, startDate, deposit: '0' };
      await step('post', '/contracts', 409, host, { ...lease, monthlyRent: '2100000' });
      const contract = await step('post', '/contracts', 201, host, { ...lease, monthlyRent: '2000000' });
      assert.equal(contract.monthlyRent, '2000000');
      assert.equal(contract.deposit, '0');
      await step('post', decision, 200, admin, { status: 'HIDDEN', version: approved.version, reason: 'Ẩn chương trình để kiểm tra' });
      // Simulate the clock passing the promotion's end after the contract was committed.
      await tx.campaign.update({ where: { id: draft.id }, data: { endsAt: new Date(Date.now() - 1000) } });
      process.env.CAMPAIGN_MODE = 'billing';
      const invoiceBody = { contractId: contract.id, electricityOld: '0', electricityNew: '1', waterOld: '0', waterNew: '0' };
      await step('post', '/invoices', 201, host, { ...invoiceBody, period: nextMonth }).then(invoice => {
        assert.equal(invoice.rent, '2000000');
        assert.equal(invoice.total, '2003000.00');
      });
      const period = startDate.slice(0, 7);
      const invoice = await step('post', '/invoices', 201, host, { ...invoiceBody, period });
      assert.equal(invoice.rent, '1750000');
      assert.equal(invoice.promotion.discountAmount, '250000');
      const payment = await step('post', '/invoices/' + invoice.id + '/payment-report', 201, tenant, { idempotencyKey: randomUUID() });
      assert.equal(payment.amount, '1753000');
      await step('patch', '/payments/' + payment.id + '/review', 200, host, { status: 'confirmed' });
      await step('post', '/invoices', 409, host, { ...invoiceBody, period });
      const paid = await step('get', '/invoices/' + invoice.id, 200, tenant);
      assert.equal(paid.status, 'paid');
      assert.equal(paid.total, '1753000.00');
      const revenue = await step('get', '/v1/landlord/statistics', 200, host);
      assert.equal(revenue.length, 1);
      assert.equal(Number(revenue[0].amount), 1753000);
      assert.equal(revenue[0].paidInvoices, 1);
      assert.equal(await tx.invoicePromotion.count({ where: { invoiceId: invoice.id } }), 1);
      throw rollback;
    }, { timeout: 60_000, maxWait: 20_000 }).catch(error => {
      if (error !== rollback) throw error;
    });
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    console.log('PASS campaign, first-period invoice, confirmed payment, revenue and rollback on trohome_test');
  } finally {
    await db.$disconnect();
  }
}

void main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : error?.code ?? error?.name ?? 'Integration failed');
  process.exitCode = 1;
});
