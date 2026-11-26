const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const cache = path.resolve(__dirname, '../node_modules/.cache');
const build = fs.realpathSync(process.env.TROHOME_V23_ARTIFACT);
assert.equal(path.dirname(build).toLowerCase(), cache.toLowerCase());
assert.match(path.basename(build), /^trohome-v23-[a-f0-9]{8}$/);
const { Prisma } = require(path.join(build, 'client'));
const { createRentalInvoice, rentalInvoiceContext } = require(path.join(build, 'dist/services/room-rentals.js'));
const { rentalInvoiceBody } = require(path.join(build, 'dist/validators/index.js'));
const money = value => new Prisma.Decimal(value);
const ids = {
  host: 'd1349ca9-9bbf-42ab-bf69-3d0a98aec4f9',
  room: 'd1349ca9-9bbf-42ab-bf69-3d0a98aec4fa',
  payer: 'd1349ca9-9bbf-42ab-bf69-3d0a98aec4fb',
  rental: 'd1349ca9-9bbf-42ab-bf69-3d0a98aec4fc',
};
const actor = { role: 'host', id: ids.host };
const charges = { roomRentalId: ids.rental, period: '2026-11', electricityOld: '1', electricityNew: '11',
  waterOld: '0', waterNew: '2', other: '60000', otherNote: 'Dịch vụ' };
const fixture = () => {
  const room = { id: ids.room, electricityRate: money('4000'), waterRate: money('15000') };
  const promotion = { id: 'promotion', title: 'Ưu đãi', originalRent: money('2000000'), discountAmount: money('1000000'),
    period: '2026-11', discountPeriods: 3 };
  const rental = { id: ids.rental, roomId: ids.room, payerTenantId: ids.payer, monthlyRent: money('2000000'),
    startDate: new Date('2026-11-01'), payer: { tenant: { fullName: 'Người thuê QA' }, startedAt: new Date('2026-11-01'), endedAt: null }, promotion };
  const invoices = new Map();
  let snapshots = 0;
  let latest = Promise.resolve();
  const tx = {
    room: { findFirst: async () => room },
    roomRental: { findFirst: async args => args.where.id ? args.where.room.property.ownerId === ids.host ? rental : null : rental },
    promotionApplication: { findFirst: async () => promotion },
    invoice: { findUnique: async ({ where }) => invoices.get(where.roomId_period.period),
      create: async ({ data }) => {
        assert.ok(!Object.hasOwn(data, 'contractId'));
        assert.equal(data.tenantId, ids.payer);
        for (const key of ['electricityOld', 'electricityNew', 'waterOld', 'waterNew', 'other']) data[key] = money(data[key]);
        const row = { ...data, id: 'invoice-' + data.period };
        invoices.set(data.period, row);
        return row;
      } },
    invoicePromotion: { create: async () => { snapshots++; } },
    $queryRaw: async () => [],
  };
  return { tx, rental, invoices, snapshots: () => snapshots,
    db: { $transaction: work => { const next = latest.then(() => work(tx)); latest = next.catch(() => undefined); return next; } } };
};

test('invoice uses the explicit payer, applies three rent discounts, and leaves utility/service charges unchanged', async () => {
  const { db, invoices, snapshots } = fixture();
  for (const [period, expectedRent] of [['2026-11', '1000000'], ['2026-12', '1000000'], ['2027-01', '1000000'], ['2027-02', '2000000']]) {
    const row = await createRentalInvoice(db, actor, rentalInvoiceBody.parse({ ...charges, period }));
    assert.equal(row.rent.toFixed(0), expectedRent);
    assert.equal(row.electricityRate.toFixed(0), '4000');
    assert.equal(row.waterRate.toFixed(0), '15000');
    assert.equal(row.other.toFixed(0), '60000');
  }
  assert.equal(invoices.size, 4);
  assert.equal(snapshots(), 3);
});

test('identical retries reuse the invoice and a changed amount conflicts for the same room and period', async () => {
  const { db, invoices, snapshots } = fixture();
  const request = rentalInvoiceBody.parse(charges);
  const [first, second] = await Promise.all([createRentalInvoice(db, actor, request), createRentalInvoice(db, actor, request)]);
  assert.equal(first.id, second.id);
  await assert.rejects(() => createRentalInvoice(db, actor, { ...request, other: '60001' }), { code: 'INVOICE_PERIOD_EXISTS' });
  assert.equal(invoices.size, 1);
  assert.equal(snapshots(), 1);
});

test('another landlord and a room with a departed payer cannot issue an invoice', async () => {
  const { db, tx, rental, invoices } = fixture();
  const request = rentalInvoiceBody.parse(charges);
  await assert.rejects(() => createRentalInvoice(db, { ...actor, id: ids.payer }, request), { code: 'NOT_FOUND' });
  rental.payer.endedAt = new Date();
  assert.equal((await rentalInvoiceContext(tx, ids.room)).canInvoice, false);
  await assert.rejects(() => createRentalInvoice(db, actor, request), { code: 'RENTAL_NOT_BILLABLE' });
  assert.equal(invoices.size, 0);
});
