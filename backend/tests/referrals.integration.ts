import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma, type User } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { vietnamDay } from '../src/services/referrals';
import { Sessions } from '../src/services/sessions';

const marker = 'referral_qa_' + randomUUID();
const rollback = new Error('ROLLBACK_REFERRAL_QA');
const migration = '20261121090000_referral_commissions';

async function assertTarget(tx: Prisma.TransactionClient) {
  const [identity] = await tx.$queryRaw<{ db: string; schema: string; port: number; address: string; cluster: string }[]>
    `SELECT current_database() AS db, current_schema() AS schema, inet_server_port() AS port,
       host(inet_server_addr()) AS address, (pg_control_system()).system_identifier::text AS cluster`;
  assert.deepEqual(identity, { db: 'trohome_test', schema: 'public', port: 55432, address: '127.0.0.1',
    cluster: '7710207452490482384' });
}

async function main() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.ok(process.env.TEST_DATABASE_URL, 'Explicit QA database connection required.');
  const target = new URL(process.env.TEST_DATABASE_URL);
  assert.equal(target.protocol, 'postgresql:');
  assert.equal(target.host, '127.0.0.1:55432');
  assert.equal(target.pathname + target.search + target.hash, '/trohome_test?schema=public');
  const db = new PrismaClient({ datasourceUrl: target.href });
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await assertTarget(tx);
      const [ready] = await tx.$queryRaw<{ applied: boolean; tables: boolean }[]>`
        SELECT EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name = ${migration}
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied,
          to_regclass('public."ReferralProgram"') IS NOT NULL AND to_regclass('public."ReferralCode"') IS NOT NULL
          AND to_regclass('public."Referral"') IS NOT NULL AND to_regclass('public."ReferralPayout"') IS NOT NULL AS tables`;
      assert.ok(ready.applied && ready.tables, 'Referral migration is required before fixture writes.');
    });
    process.env.MARKETPLACE_ENABLED = 'true';
    process.env.CAMPAIGN_MODE = 'enabled';
    process.env.REFERRAL_MODE = 'enabled';
    process.env.REFERRAL_INTAKE_ENABLED = 'true';
    process.env.CONTRACT_TERMS_MODE = 'enabled';
    process.env.JWT_SECRET = '';
    await db.$transaction(async tx => {
      await assertTarget(tx);
      const credentials = { fullName: 'Người dùng QA', phone: '0900000000', passwordHash: 'qa-session-credential' };
      const createUser = (suffix: string, role: User['role']) => tx.user.create({ data: {
        ...credentials, username: marker + '_' + suffix, role,
        ...(role === 'host' ? { landlordProfile: { create: { displayName: 'Chủ trọ QA', status: 'APPROVED' as const } } } : {}),
        ...(role === 'tenant' ? { tenant: { create: { fullName: credentials.fullName, phone: credentials.phone } } } : {}),
      } });
      const host = await createUser('host', 'host'), foreignHost = await createUser('foreign', 'host');
      const admin = await createUser('admin', 'admin'), secondAdmin = await createUser('admin2', 'admin');
      const referrer = await createUser('referrer', 'tenant'), secondReferrer = await createUser('referrer2', 'tenant');
      const firstTenant = await createUser('first', 'tenant'), secondTenant = await createUser('second', 'tenant');
      const cancellingTenant = await createUser('cancel', 'tenant');
      const property = await tx.property.create({ data: { ownerId: host.id, name: marker, address: 'Khu trọ QA' } });
      const createRoom = (code: string) => tx.room.create({ data: { propertyId: property.id, code, floor: 1, area: 24,
        price: 2000000, deposit: 0, electricityRate: 3000, waterRate: 0, maxOccupants: 2 } });
      const createListing = async (code: string) => {
        const room = await createRoom(code);
        const listedAt = new Date();
        const listing = await tx.roomListing.create({ data: { roomId: room.id, title: marker + code, address: property.address,
          price: room.price, area: room.area, status: 'PUBLISHED', submittedAt: listedAt, publishedAt: listedAt,
          expiresAt: new Date(listedAt.getTime() + 3600000) } });
        return { room, listing, path: '/v1/public/listings/' + listing.id };
      };
      const first = await createListing('REF-FIRST'), second = await createListing('REF-SECOND');
      const today = vietnamDay();
      const start = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
      const period = start.slice(0, 7);
      const nextPeriod = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1)).toISOString().slice(0, 7);
      for (const [i, account] of [referrer, secondReferrer].entries()) {
        const room = await createRoom('REF-EXISTING-' + i);
        await tx.contract.create({ data: { roomId: room.id, tenantId: account.tenantId!, startDate: new Date(start),
          monthlyRent: room.price, deposit: 0 } });
      }

      const sessions = new Sessions();
      const transactionDb = new Proxy(tx, { get(object, key, receiver) {
        if (key === '$transaction') return (run: (client: Prisma.TransactionClient) => unknown) => run(tx);
        return Reflect.get(object, key, receiver);
      } }) as unknown as PrismaClient;
      const api = request(createApp(transactionDb, { sessions }));
      async function step(method: 'get' | 'post' | 'patch', path: string, status: number, account?: User, body?: object) {
        await tx.$executeRaw`SAVEPOINT referral_http`;
        const call = api[method]('/api' + path);
        if (account) call.set('Authorization', 'Bearer ' + sessions.issue(account.id, account.passwordHash).token);
        if (body) call.send(body);
        const response = await call;
        if (response.status >= 400) await tx.$executeRaw`ROLLBACK TO SAVEPOINT referral_http`;
        await tx.$executeRaw`RELEASE SAVEPOINT referral_http`;
        assert.equal(response.status, status, method + ' ' + path + ' ' + response.body.error?.code);
        return response.body.data;
      }
      const program = { propertyId: property.id, roomId: null, title: 'Giới thiệu người thuê QA',
        conditions: 'Áp dụng người thuê mới sau khi đã thu đủ kỳ đầu.', rateType: 'PERCENT', rateValue: '12.35',
        startsAt: new Date(Date.now() - 120000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString() };
      const owner = '/v1/landlord/referral-programs', adminBase = '/v1/admin/referral-programs';
      const meCodes = '/v1/me/referral-codes', hostReferrals = '/v1/landlord/referrals', adminReferrals = '/v1/admin/referrals';
      async function approve(id: string, version: number) {
        const pending = await step('post', owner + '/' + id + '/submit', 200, host, { version });
        return await step('post', adminBase + '/' + id + '/decision', 200, admin, { status: 'APPROVED', version: pending.version });
      }
      await step('get', adminBase, 401);
      await step('get', adminBase, 403, host);
      await step('post', owner, 404, foreignHost, program);
      await step('post', owner, 400, host, { ...program, rateValue: '101' });
      const draft = await step('post', owner, 201, host, program);
      assert.deepEqual((await step('get', first.path, 200)).referralPrograms, []);
      const approved = await approve(draft.id, draft.version);
      await step('post', adminBase + '/' + draft.id + '/decision', 409, secondAdmin,
        { status: 'REJECTED', version: approved.version - 1, reason: 'Bản ghi cũ' });
      assert.equal((await step('get', first.path, 200)).referralPrograms[0].id, draft.id);
      const paused = await step('post', owner + '/' + draft.id + '/pause', 200, host, { version: approved.version });
      assert.deepEqual((await step('get', first.path, 200)).referralPrograms, []);
      const resumed = await step('post', owner + '/' + draft.id + '/resume', 200, host, { version: paused.version });
      const edited = await step('patch', owner + '/' + draft.id, 200, host, { ...program, version: resumed.version, title: 'Giới thiệu đã cập nhật' });
      assert.equal(edited.status, 'DRAFT');
      assert.deepEqual((await step('get', first.path, 200)).referralPrograms, []);
      const active = await approve(draft.id, edited.version);
      assert.equal((await step('get', owner + '/' + draft.id + '/history', 200, host)).length, 8);
      assert.equal((await step('get', '/v1/me/referral-programs', 200, referrer))[0].id, draft.id);
      await step('post', meCodes, 409, firstTenant, { programId: draft.id });
      const revoked = await step('post', meCodes, 200, referrer, { programId: draft.id });
      await step('post', meCodes + '/' + revoked.id + '/revoke', 404, secondReferrer);
      await step('post', meCodes + '/' + revoked.id + '/revoke', 204, referrer);
      const firstCode = await step('post', meCodes, 200, referrer, { programId: draft.id });
      assert.match(firstCode.code, /^[A-F0-9]{32}$/);
      assert.equal((await step('post', meCodes, 200, referrer, { programId: draft.id })).id, firstCode.id);
      const codes = await step('get', meCodes, 200, referrer);
      assert.equal(codes.find((item: { id: string }) => item.id === revoked.id).usable, false);
      assert.equal(codes.find((item: { id: string }) => item.id === firstCode.id).usable, true);
      const competing = await step('post', meCodes, 200, secondReferrer, { programId: draft.id });
      const fixed = await step('post', owner, 201, host, { ...program, roomId: second.room.id, rateType: 'FIXED', rateValue: '3000000' });
      const fixedApproved = await approve(fixed.id, fixed.version);
      const fixedCode = await step('post', meCodes, 200, referrer, { programId: fixed.id });

      const ask = (target: typeof first, referralCode: string) => ({
        roomId: target.room.id, listingId: target.listing.id, name: 'Khách QA', phone: '0900000000', referralCode,
      });
      await step('post', '/inquiries', 409, referrer, ask(first, firstCode.code));
      await step('post', '/inquiries', 409, secondReferrer, ask(first, firstCode.code));
      await step('post', '/inquiries', 409, firstTenant, ask(first, revoked.code));
      await step('post', '/inquiries', 409, firstTenant, ask(first, 'A'.repeat(32)));
      await step('post', '/inquiries', 409, firstTenant, ask(first, fixedCode.code));
      const cancelled = await step('post', '/inquiries', 201, cancellingTenant, ask(first, firstCode.code));
      await step('patch', '/inquiries/' + cancelled.id + '/status', 200, cancellingTenant, { status: 'cancelled' });
      assert.equal((await tx.referral.findUniqueOrThrow({ where: { inquiryId: cancelled.id } })).status, 'CANCELLED');

      const promotion = await tx.campaign.create({ data: { ownerId: host.id, propertyId: property.id, roomId: first.room.id,
        kind: 'PROMOTION', title: 'Giảm kỳ đầu QA', description: 'Giảm tiền thuê kỳ đầu.', conditions: '',
        status: 'APPROVED', version: 2, approvedVersion: 2, discountType: 'FIXED', discountValue: 250001,
        startsAt: new Date(program.startsAt), endsAt: new Date(program.endsAt) } });
      const form = { ...ask(first, firstCode.code), promotion: { campaignId: promotion.id, approvedVersion: 2, originalRent: '2000000' } };
      const firstInquiry = await step('post', '/inquiries', 201, firstTenant, form);
      assert.equal((await step('post', '/inquiries', 200, firstTenant, form)).id, firstInquiry.id);
      await step('post', '/inquiries', 409, firstTenant, { ...form, referralCode: competing.code });
      await step('post', '/inquiries', 409, firstTenant, ask(second, fixedCode.code));
      const secondInquiry = await step('post', '/inquiries', 201, secondTenant, ask(second, fixedCode.code));
      async function lease(target: typeof first, account: User, inquiryId: string, endDate?: string) {
        await step('patch', '/inquiries/' + inquiryId + '/status', 200, host, { status: 'accepted' });
        return await step('post', '/contracts', 201, host, { roomId: target.room.id, tenantId: account.tenantId,
          inquiryId, startDate: start, endDate, monthlyRent: '2000000', deposit: '0',
          ...(target === first ? { terms: { landlordAddress: 'Địa chỉ chủ trọ QA', tenantAddress: 'Địa chỉ người thuê QA',
            documentRef: marker + '-contract' } } : {}) });
      }
      const firstContract = await lease(first, firstTenant, firstInquiry.id, today);
      const secondContract = await lease(second, secondTenant, secondInquiry.id);
      const firstReferral = await tx.referral.findUniqueOrThrow({ where: { contractId: firstContract.id } });
      const secondReferral = await tx.referral.findUniqueOrThrow({ where: { contractId: secondContract.id } });
      assert.equal(firstReferral.status, 'AWAITING_PAYMENT');
      assert.equal(firstReferral.approvedVersion, active.approvedVersion);
      await step('get', hostReferrals + '/' + firstReferral.id, 404, foreignHost);
      const tenantRows = await step('get', '/v1/me/referrals', 200, referrer);
      assert.ok(tenantRows.some((item: { id: string }) => item.id === firstReferral.id));
      assert.ok(tenantRows.every((item: object) => !('referred' in item) && !('referredTenantId' in item)));
      await step('post', adminBase + '/' + fixed.id + '/decision', 200, admin,
        { status: 'HIDDEN', version: fixedApproved.version, reason: 'Kiểm tra sau khi chốt' });
      await tx.referralProgram.update({ where: { id: active.id }, data: { endsAt: new Date(Date.now() - 1000) } });
      const available = await createListing('REF-EXPIRED');
      assert.deepEqual((await step('get', available.path, 200)).referralPrograms, []);
      for (let attempt = 0; attempt < 9; attempt++) {
        await step('post', '/inquiries', 409, cancellingTenant, ask(available, firstCode.code));
      }
      await step('post', '/inquiries', 429, cancellingTenant, ask(available, firstCode.code));

      async function invoice(contractId: string, invoicePeriod: string) {
        return await step('post', '/invoices', 201, host, { contractId, period: invoicePeriod,
          electricityOld: '0', electricityNew: '1', waterOld: '0', waterNew: '0' });
      }
      const later = await invoice(firstContract.id, nextPeriod);
      const laterReceipt = { method: 'cash', idempotencyKey: randomUUID() };
      await step('post', '/invoices/' + later.id + '/pay', 200, host, laterReceipt);
      assert.equal((await tx.referral.findUniqueOrThrow({ where: { id: firstReferral.id } })).status, 'AWAITING_PAYMENT');
      const bill = await invoice(firstContract.id, period);
      assert.equal(bill.rent, '1749999');
      const report = await step('post', '/invoices/' + bill.id + '/payment-report', 201, firstTenant, { idempotencyKey: randomUUID() });
      assert.equal(report.amount, '1752999');
      await step('patch', '/payments/' + report.id + '/review', 200, host, { status: 'confirmed' });
      const qualified = await tx.referral.findUniqueOrThrow({ where: { id: firstReferral.id } });
      assert.equal(qualified.status, 'ELIGIBLE');
      const held = await step('post', adminReferrals + '/' + firstReferral.id + '/review', 200, admin,
        { action: 'hold', reason: 'Chờ kiểm tra chứng từ', version: qualified.version });
      const payout = { method: 'cash', paidOn: today, reference: marker + '-receipt', idempotencyKey: randomUUID() };
      await step('post', hostReferrals + '/' + firstReferral.id + '/payout', 409, host, payout);
      assert.equal((await step('get', adminReferrals + '?review=true', 200, admin))[0].id, firstReferral.id);
      const verified = await step('post', adminReferrals + '/' + firstReferral.id + '/review', 200, admin,
        { action: 'clear', reason: 'Đã xác minh biên nhận', version: held.version });
      assert.equal(verified.rentBasis, '1749999');
      assert.equal(verified.amount, '216124');
      assert.equal(verified.paymentId, report.id);
      const termsPath = '/v1/contracts/' + firstContract.id;
      const { versions: [version] } = await step('get', termsPath + '/terms', 200, firstTenant);
      assert.equal(version.content.billing.rent, '2000000');
      const handover = await step('post', termsPath + '/handovers', 201, host, { versionId: version.id, requestKey: randomUUID(),
        previousId: null, kind: 'CHECK_OUT', actualOn: today, condition: 'Bàn giao phòng đúng hạn.',
        keys: 'Đã trả chìa khóa', electricity: '1', water: '0', items: [] });
      const confirm = termsPath + '/handovers/' + handover.id + '/confirmation';
      await step('post', confirm, 200, host, { decision: 'CONFIRMED' });
      await step('post', confirm, 200, firstTenant, { decision: 'CONFIRMED' });
      assert.equal((await tx.contract.findUniqueOrThrow({ where: { id: firstContract.id } })).active, false);
      assert.equal((await tx.invoice.findUniqueOrThrow({ where: { id: bill.id } })).rent.toString(), '1749999');
      assert.equal(await tx.invoicePromotion.count({ where: { invoiceId: bill.id } }), 1);
      assert.equal((await tx.referral.findUniqueOrThrow({ where: { id: firstReferral.id } })).status, 'ELIGIBLE');
      const receipt = await step('post', hostReferrals + '/' + firstReferral.id + '/payout', 200, host, payout);
      assert.equal(receipt.amount, '216124');
      assert.deepEqual(await step('post', hostReferrals + '/' + firstReferral.id + '/payout', 200, host, payout), receipt);
      await step('post', hostReferrals + '/' + firstReferral.id + '/payout', 409, host, { ...payout, reference: 'Xung đột' });
      assert.equal(await tx.referralPayout.count({ where: { referralId: firstReferral.id } }), 1);
      await tx.$executeRaw`SAVEPOINT referral_payout_immutable`;
      await assert.rejects(() => tx.$executeRaw`UPDATE "ReferralPayout" SET amount = 1 WHERE "referralId" = ${firstReferral.id}::uuid`);
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT referral_payout_immutable`;
      await tx.$executeRaw`RELEASE SAVEPOINT referral_payout_immutable`;
      const paid = await tx.referral.findUniqueOrThrow({ where: { id: firstReferral.id } });
      const needsReview = await step('post', adminReferrals + '/' + firstReferral.id + '/review', 200, admin,
        { action: 'hold', reason: 'Kiểm tra sau khi chi', version: paid.version });
      assert.equal(needsReview.status, 'PAID');
      await step('post', adminReferrals + '/' + firstReferral.id + '/review', 409, admin,
        { action: 'cancel', reason: 'Đã chi, chỉ đối soát', version: needsReview.version });
      assert.ok((await step('get', adminReferrals + '/' + firstReferral.id + '/history', 200, admin))
        .some((event: { action: string }) => event.action === 'referral.paid'));

      const direct = await invoice(secondContract.id, period);
      const cash = { method: 'cash', idempotencyKey: randomUUID() };
      const directPayment = await step('post', '/invoices/' + direct.id + '/pay', 200, host, cash);
      assert.equal((await step('post', '/invoices/' + direct.id + '/pay', 200, host, cash)).id, directPayment.id);
      const fixedReferral = await tx.referral.findUniqueOrThrow({ where: { id: secondReferral.id } });
      assert.equal(fixedReferral.amount?.toString(), '2000000');
      assert.equal(fixedReferral.paymentId, directPayment.id);
      assert.equal(await tx.auditLog.count({ where: { entityId: secondReferral.id, action: 'referral.eligible' } }), 1);
      const revenue = await step('get', '/v1/landlord/statistics', 200, host);
      assert.equal(revenue.reduce((sum: number, item: { amount: string }) => sum + Number(item.amount), 0), 5758999);
      console.log('PASS referral moderation, code and permissions, both receipt paths, first-period discount, versioned handover, review, payout and revenue');
      throw rollback;
    }, { timeout: 60_000, maxWait: 20_000 }).catch(error => {
      if (error !== rollback) throw error;
    });
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    console.log('PASS QA fixtures rolled back on isolated PostgreSQL');
  } finally {
    await db.$disconnect();
  }
}

void main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : error?.code ?? error?.name ?? 'Referral integration failed');
  process.exitCode = 1;
});
