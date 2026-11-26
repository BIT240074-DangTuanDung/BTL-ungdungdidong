const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const artifact = path.resolve(process.env.TROHOME_V23_HOTFIX_ARTIFACT);
assert.equal(path.dirname(artifact).toLowerCase(), path.resolve(__dirname, '../node_modules/.cache').toLowerCase());
const { advertisementContactBody, sendAdvertisementContact, privateAdvertisementContact } =
  require(path.join(artifact, 'dist/services/advertisement-contacts.js'));
process.env.CAMPAIGN_MODE = 'enabled';
process.env.MARKETPLACE_ENABLED = 'true';

const uuid = index => '48df1665-4c45-4424-8b60-a0b3bcfa01' + String(index).padStart(2, '0');
const actor = { id: uuid(1), role: 'tenant', tenantId: uuid(2) };
const input = { roomId: uuid(3), tenancyId: uuid(4), approvedVersion: 2, consent: true, fullName: 'Khách QA', phone: '+84 912 345 678' };

function fixture({ ownsStay = true, member = true, approved = true, eligible = true } = {}) {
  const saved = [], audited = [];
  const ownerId = uuid(7);
  const tx = {
    $queryRaw: async () => [],
    campaign: { findFirst: async () => approved ? {
      id: uuid(8), ownerId, property: { id: uuid(9), ownerId, name: 'Khu QA', owner: { landlordProfile: null } },
      title: 'Chương trình QA', approvedVersion: 2,
      conditions: eligible ? 'Cho phép người đang thuê gửi thông tin giới thiệu người thuê mới.' : 'Chỉ quảng bá khu trọ.',
    } : null },
    tenancy: {
      findMany: async () => [{ id: uuid(6), roomId: input.roomId, tenant: { fullName: 'Người gửi QA' },
        room: { code: '101', property: { ownerId, name: 'Khu QA' } } }],
      findFirst: async ({ where }) => where.id ? member && { id: input.tenancyId, tenant: { fullName: 'Thành viên QA' } } : ownsStay && { id: uuid(6) },
    },
    notification: {
      createMany: async ({ data: [row] }) => {
        if (saved.some(item => item.eventKey === row.eventKey)) return { count: 0 };
        saved.push(row); return { count: 1 };
      },
      findFirst: async ({ where }) => saved.find(row => row.id === where.id && row.userId === where.userId && row.type === where.type) ?? null,
    },
    auditLog: { create: async ({ data }) => audited.push(data) },
  };
  return { db: { $transaction: callback => callback(tx) }, tx, saved, audited, ownerId };
}

test('contact goes only to the landlord, records the actual sender, and deduplicates normalized phone', async () => {
  const { db, tx, ownerId, saved, audited } = fixture();
  assert.deepEqual(await sendAdvertisementContact(db, actor, uuid(8), advertisementContactBody.parse(input)), { alreadySent: false });
  assert.deepEqual(await sendAdvertisementContact(db, actor, uuid(8), advertisementContactBody.parse({ ...input, phone: '0912345678' })), { alreadySent: true });
  assert.equal(saved.length, 1);
  assert.equal(audited.length, 1);
  assert.equal(audited[0].actorId, actor.id);
  assert.equal(audited[0].details.creditedTenancyId, input.tenancyId);
  assert.equal(audited[0].details.submitterTenancyId, uuid(6));
  assert.match(saved[0].body, /0912345678/);
  assert.equal(await privateAdvertisementContact(tx, { role: 'host', id: uuid(12) }, saved[0].id), null);
  assert.ok(await privateAdvertisementContact(tx, { role: 'host', id: ownerId }, saved[0].id));
  assert.throws(() => privateAdvertisementContact(tx, actor, saved[0].id), { code: 'FORBIDDEN' });
});

test('rejects missing consent, cross-room selection, inactive and ordinary ads', async () => {
  assert.throws(() => advertisementContactBody.parse({ ...input, consent: false }));
  for (const [flags, code] of [[{ ownsStay: false }, 'NOT_FOUND'], [{ member: false }, 'MEMBER_UNAVAILABLE'],
    [{ approved: false }, 'NOT_FOUND'], [{ eligible: false }, 'ADVERTISEMENT_CHANGED']]) {
    const { db, saved } = fixture(flags);
    await assert.rejects(() => sendAdvertisementContact(db, actor, uuid(8), advertisementContactBody.parse(input)), { code });
    assert.equal(saved.length, 0);
  }
});
