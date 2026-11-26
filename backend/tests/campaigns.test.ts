import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma, type Campaign, type PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { bestPromotionForListing, publicCampaigns, rentDiscount, promotionToCommit } from '../src/services/campaigns';
import { createInvoice } from '../src/services/rental';
import { Sessions } from '../src/services/sessions';

process.env.CAMPAIGN_MODE = 'enabled';
process.env.MARKETPLACE_ENABLED = 'true';
process.env.JWT_SECRET = '';
const decimal = (s: string | number) => new Prisma.Decimal(s);
const [campaignId, ownerId, propertyId, roomId, inquiryId, contractId, adminId, otherId, secondAdminId] =
  Array.from({ length: 9 }, (_, index) => '10000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'));
const owner = { id: ownerId, role: 'host' as const, tenantId: null };
const draft = {
  id: campaignId, ownerId, propertyId, roomId, kind: 'PROMOTION',
  title: 'Ưu đãi tháng đầu', description: 'Áp dụng cho người thuê mới.', conditions: '',
  startsAt: new Date(Date.now() - 60000), endsAt: new Date(Date.now() + 3600000),
  discountType: 'PERCENT', discountValue: decimal(12.5), discountPeriods: 1, status: 'PENDING_REVIEW',
  version: 2, approvedVersion: null, decisionReason: '', createdAt: new Date(), updatedAt: new Date(),
} satisfies Campaign;

test('campaign discount floors to đồng and preserves at least one đồng of rent', () => {
  assert.equal(rentDiscount(draft, decimal(101))?.toString(), '12');
  assert.equal(rentDiscount({ ...draft, discountType: 'FIXED', discountValue: decimal(100) }, decimal(101))?.toString(), '100');
  assert.equal(rentDiscount({ ...draft, discountType: 'FIXED', discountValue: decimal(101) }, decimal(101)), null);
  assert.equal(rentDiscount({ ...draft, discountValue: decimal(-1) }, decimal(101)), null);
  assert.equal(rentDiscount({ ...draft, discountValue: decimal(100) }, decimal(101)), null);
  assert.equal(rentDiscount({ ...draft, kind: 'ADVERTISEMENT' }, decimal(101)), null);
  const cents = 999999999999009999n;
  assert.equal(rentDiscount({ ...draft, discountValue: decimal('99.99') }, decimal('9999999999990099.99'))?.toString(),
    String(cents * 9999n / 1000000n));
});

test('campaign public lookup uses approved state, eligible target and half-open time window', async () => {
  const time = new Date();
  const db = { campaign: { async findMany({ where }: { where: Prisma.CampaignWhereInput }) {
    assert.deepEqual(where, {
      status: 'APPROVED', approvedVersion: { not: null }, ownerId, propertyId,
      OR: [{ roomId: null }, { roomId }], startsAt: { lte: time }, endsAt: { gt: time },
    });
    return [
      { ...draft, status: 'APPROVED', approvedVersion: 3 },
      { ...draft, status: 'APPROVED', approvedVersion: 3, id: otherId, discountType: 'FIXED', discountValue: decimal(102) },
      { ...draft, status: 'APPROVED', approvedVersion: 3, endsAt: time },
      { ...draft, status: 'HIDDEN', approvedVersion: 3 },
      { ...draft, status: 'APPROVED', approvedVersion: 3, startsAt: new Date(time.getTime() + 1) },
    ];
  } } } as unknown as PrismaClient;
  const programs = await publicCampaigns(db, { roomId, price: decimal(101), room: { propertyId, property: { owner: { id: ownerId } } } }, time);
  assert.equal(programs.length, 1);
  assert.equal(programs[0].firstMonthRent?.toString(), '89');
});

test('automatic promotion compares total savings and excludes previous tenants and residents', async () => {
  let history: 'contract' | 'tenancy' | undefined;
  const db = {
    roomListing: { findFirst: async () => ({
      roomId, price: decimal(2000000), room: { propertyId, property: { owner: { id: ownerId } } },
    }) },
    contract: { findFirst: async () => history === 'contract' ? { id: contractId } : null },
    tenancy: { findFirst: async () => history === 'tenancy' ? { id: inquiryId } : null },
    campaign: { findMany: async () => [
      { ...draft, status: 'APPROVED', approvedVersion: 3, discountType: 'FIXED', discountValue: decimal(600000) },
      { ...draft, id: otherId, status: 'APPROVED', approvedVersion: 3, discountPeriods: 3 },
    ] },
  } as unknown as PrismaClient;
  const { promotion } = await bestPromotionForListing(db, roomId, otherId);
  assert.equal(promotion?.id, otherId);
  assert.equal(promotion?.estimatedSavings?.toString(), '750000');
  assert.equal(promotion?.firstMonthRent?.toString(), '1750000');
  history = 'contract';
  assert.equal((await bestPromotionForListing(db, roomId, otherId)).promotion, null);
  history = 'tenancy';
  assert.equal((await bestPromotionForListing(db, roomId, otherId)).promotion, null);
});

test('campaign moderation rejects foreign actions and records only the winning decision before an edit returns to draft', async () => {
  let row: Campaign = { ...draft };
  const events: string[] = [];
  const sessions = new Sessions();
  const adminToken = sessions.issue(adminId).token;
  const secondAdminToken = sessions.issue(secondAdminId).token;
  const otherToken = sessions.issue(otherId).token;
  const ownerToken = sessions.issue(ownerId).token;
  const db = {
    $queryRaw: async () => [],
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
    user: { findUnique: async ({ where }: { where: { id: string } }) => ({
      id: where.id, role: [adminId, secondAdminId].includes(where.id) ? 'admin' : 'host', passwordHash: '', tenantId: null, disabled: false,
    }) },
    landlordProfile: { findUnique: async () => ({ status: 'APPROVED' }) },
    property: { findFirst: async () => ({ id: propertyId }) },
    room: { findFirst: async () => ({ id: roomId }) },
    roomListing: { findMany: async () => [{ price: decimal(3000000) }] },
    campaign: {
      findFirst: async ({ where }: { where: { ownerId?: string } }) => !where.ownerId || where.ownerId === row.ownerId ? { ...row } : null,
      updateMany: async ({ where, data }: { where: { status: string; version: number }; data: Partial<Campaign> }) => {
        if (where.version !== row.version || where.status !== row.status) return { count: 0 };
        row = { ...row, ...data, version: row.version + 1 };
        return { count: 1 };
      },
      findUniqueOrThrow: async () => row,
    },
    auditLog: { create: async ({ data }: { data: { action: string } }) => { events.push(data.action); } },
  };
  const api = request(createApp(db as unknown as PrismaClient, { sessions }));
  const decision = '/api/v1/admin/campaigns/' + campaignId + '/decision';
  const auth = (token: string) => 'Bearer ' + token;
  await api.post(decision).set('Authorization', auth(otherToken)).send({ status: 'APPROVED', version: 2 }).expect(403);
  await api.get('/api/v1/landlord/campaigns/' + campaignId).set('Authorization', auth(otherToken)).expect(404);
  await api.post(decision).set('Authorization', auth(adminToken)).send({ status: 'REJECTED', version: 2 }).expect(400);
  const replies = await Promise.all([
    api.post(decision).set('Authorization', auth(secondAdminToken)).send({ status: 'APPROVED', version: 2 }),
    api.post(decision).set('Authorization', auth(adminToken)).send({ status: 'APPROVED', version: 2 }),
  ]);
  assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 409]);
  assert.equal(row.approvedVersion, 3);
  await api.patch('/api/v1/landlord/campaigns/' + campaignId).set('Authorization', auth(ownerToken)).send({
    version: 3, propertyId, roomId, kind: 'PROMOTION', title: 'Nội dung sửa', description: draft.description,
    startsAt: draft.startsAt.toISOString(), endsAt: draft.endsAt.toISOString(), discountType: 'FIXED', discountValue: '10000',
  }).expect(200);
  assert.equal(row.status, 'DRAFT');
  assert.equal(row.approvedVersion, null);
  assert.deepEqual(events, ['campaign.approved', 'campaign.edited']);
});

test('promotion checks accepted selection, saved price and version before commitment', async () => {
  let approval = { ...draft, status: 'APPROVED', approvedVersion: 3 };
  const selection = { id: otherId, campaignId, approvedVersion: 3, acceptedListingVersion: 7,
    contractId: null, originalRent: decimal(2000000), discountAmount: decimal(250000),
    conditionsSnapshot: null as string | null, createdAt: new Date() };
  const db = {
    $queryRaw: async () => [],
    promotionApplication: { findUnique: async () => selection },
    contract: { findFirst: async () => null },
    tenancy: { findFirst: async () => null },
    campaign: { findUnique: async () => ({ ...approval, property: {
      ownerId, owner: { disabled: false, landlordProfile: { status: 'APPROVED' } },
    } }) },
  } as unknown as Prisma.TransactionClient;
  const target = { ownerId, propertyId, roomId };
  assert.deepEqual(await promotionToCommit(db, inquiryId, target, '2000000'), { id: selection.id, endsAt: approval.endsAt });
  await assert.rejects(promotionToCommit(db, inquiryId, target, '2000001'), { code: 'PROMOTION_PRICE_CHANGED' });
  approval = { ...approval, endsAt: new Date(0) };
  await assert.rejects(promotionToCommit(db, inquiryId, target, '2000000'), { code: 'PROMOTION_UNAVAILABLE' });
  approval = { ...approval, endsAt: draft.endsAt, status: 'HIDDEN' };
  await assert.rejects(promotionToCommit(db, inquiryId, target, '2000000'), { code: 'PROMOTION_UNAVAILABLE' });
  approval = { ...approval, status: 'APPROVED', approvedVersion: 4 };
  await assert.rejects(promotionToCommit(db, inquiryId, target, '2000000'), { code: 'PROMOTION_UNAVAILABLE' });
  selection.conditionsSnapshot = 'Ảnh chụp điều kiện đã xác nhận';
  assert.deepEqual(await promotionToCommit(db, inquiryId, target, '2000000', otherId), { id: selection.id });
  await assert.rejects(promotionToCommit(db, inquiryId, target, '2000001', otherId), { code: 'PROMOTION_PRICE_CHANGED' });
});

test('repeating the same promotion inquiry returns its original ID without stacking or rewriting its quote', async () => {
  const sessions = new Sessions();
  const token = sessions.issue(otherId).token;
  const tenant = { id: otherId, role: 'tenant', tenantId: otherId, passwordHash: '', disabled: false };
  let inquiry: { id: string; listingId: string } | undefined;
  let selection: unknown;
  let creates = 0;
  let notices = 0;
  const db = {
    $queryRaw: async () => [],
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
    user: { findUnique: async () => tenant, findUniqueOrThrow: async () => tenant },
    contract: { findFirst: async () => null },
    tenancy: { findFirst: async () => null },
    room: { findFirst: async () => ({ id: roomId, code: 'P01', property: { ownerId } }) },
    roomListing: { findFirst: async () => ({
      id: roomId, roomId, version: 7, price: decimal(2000000), room: { propertyId, property: { ownerId, owner: { id: ownerId } } },
    }) },
    campaign: { findMany: async () => [{ ...draft, status: 'APPROVED', approvedVersion: 3, discountPeriods: 3 }],
      findUnique: async () => ({
      ...draft, status: 'APPROVED', approvedVersion: 3, discountPeriods: 3, property: {
        ownerId, owner: { disabled: false, landlordProfile: { status: 'APPROVED' } },
      },
    }) },
    inquiry: {
      findFirst: async () => inquiry && { ...inquiry, promotion: selection },
      create: async () => { creates++; inquiry = { id: inquiryId, listingId: roomId }; return inquiry; },
    },
    promotionApplication: {
      findUnique: async () => selection ?? null,
      create: async ({ data }: { data: unknown }) => { selection = data; return data; },
    },
    notification: { upsert: async () => { notices++; } },
  } as unknown as PrismaClient;
  const api = request(createApp(db, { sessions }));
  const form = { roomId, listingId: roomId, name: 'Người thuê', phone: '0901234567' };
  const quote = { campaignId, approvedVersion: 3, originalRent: '2000000', discountPeriods: 3, discountAmount: '250000' };
  const send = (promotion: unknown) => api.post('/api/inquiries').set('Authorization', 'Bearer ' + token)
    .send({ ...form, promotionConfirmed: true, promotion });
  await send({ ...quote, originalRent: '2000001' }).expect(409);
  await send([quote, quote]).expect(400);
  assert.equal((await send(quote).expect(201)).body.data.id, inquiryId);
  assert.equal((await send(quote).expect(200)).body.data.id, inquiryId);
  await send({ ...quote, approvedVersion: 4 }).expect(409);
  await send({ ...quote, discountPeriods: 2 }).expect(409);
  assert.equal(creates, 1);
  assert.equal(notices, 1);
});

test('invoice preserves history and applies the committed amount to exactly three consecutive periods', async () => {
  const issued = new Map<string, object>();
  let snapshotWrites = 0;
  const committed = { id: inquiryId, title: draft.title, period: '2026-11', discountPeriods: 3,
    originalRent: decimal(2000000), discountAmount: decimal(250000) };
  const db = {
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
    $queryRaw: async () => [],
    contract: { findFirst: async () => ({
      id: contractId, roomId, tenantId: otherId, startDate: new Date('2026-11-27'),
      endDate: null, monthlyRent: decimal(2000000), room: { electricityRate: decimal(3000), waterRate: decimal(10000) },
    }) },
    promotionApplication: { findFirst: async () => committed },
    invoice: { findUnique: async ({ where }: { where: { roomId_period: { period: string } } }) => issued.get(where.roomId_period.period),
      create: async ({ data }: { data: { period: string; rent: Prisma.Decimal } }) => {
      assert.ok(!issued.has(data.period), 'duplicate invoice');
      const row = { ...data, id: data.period, electricityOld: decimal(0), electricityNew: decimal(1),
        waterOld: decimal(0), waterNew: decimal(0), other: decimal(0) };
      issued.set(data.period, row);
      return row;
    } },
    invoicePromotion: { create: async ({ data }: { data: unknown }) => { snapshotWrites++; return data; } },
  } as unknown as PrismaClient;
  const base = { contractId, electricityOld: '0', electricityNew: '1', waterOld: '0', waterNew: '0', other: '0', otherNote: '' };
  for (const period of ['2026-12', '2026-11', '2027-01']) {
    assert.equal((await createInvoice(db, owner, { ...base, period })).total, '1753000.00');
  }
  assert.equal((await createInvoice(db, owner, { ...base, period: '2027-02' })).total, '2003000.00');
  await assert.rejects(createInvoice(db, owner, { ...base, period: '2026-11' }), /duplicate invoice/);
  assert.equal((await createInvoice(db, owner, { ...base, period: '2026-11' }, true)).total, '1753000.00');
  committed.discountPeriods = 1;
  assert.equal((await createInvoice(db, owner, { ...base, period: '2027-01' }, true)).total, '1753000.00');
  assert.equal(snapshotWrites, 3);
});
