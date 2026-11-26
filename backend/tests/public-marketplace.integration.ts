import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Prisma, PrismaClient, type LandlordStatus, type ListingStatus, type RoomStatus } from '@prisma/client';
import { parse } from 'dotenv';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../src/app';
import { Sessions } from '../src/services/sessions';

function testTarget() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  const explicit = process.env.TEST_DATABASE_URL ||
    (existsSync('.env.test') ? parse(readFileSync('.env.test')).DATABASE_URL : undefined);
  const url = new URL(explicit || process.env.DATABASE_URL || parse(readFileSync('.env')).DATABASE_URL);
  if (!explicit) url.pathname = '/trohome_test';
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol) && ['localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/trohome_test');
  assert.equal(url.searchParams.get('schema') ?? 'public', 'public');
  return url;
}

async function assertTarget(tx: Prisma.TransactionClient) {
  const [identity] = await tx.$queryRaw<{ database: string; schema: string }[]>`
    SELECT current_database() AS database, current_schema() AS schema
  `;
  assert.deepEqual(identity, { database: 'trohome_test', schema: 'public' });
}

async function preflight(db: PrismaClient) {
  await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await assertTarget(tx);
    const columns = await tx.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'
    `;
    const present = new Set(columns.map(row => row.table_name + '.' + row.column_name));
    const models = new Set(['User', 'LandlordProfile', 'Property', 'Room', 'RoomListing', 'Contract']);
    for (const model of Prisma.dmmf.datamodel.models.filter(item => models.has(item.name))) {
      for (const field of model.fields.filter(item => item.kind !== 'object')) {
        const column = (model.dbName ?? model.name) + '.' + (field.dbName ?? field.name);
        assert.ok(present.has(column), 'Missing column: ' + column);
      }
    }
  });
}

async function main() {
  const url = testTarget();
  const db = new PrismaClient({ datasourceUrl: url.toString() });
  try {
    await preflight(db);
    console.log(`PASS preflight ${url.hostname}:${url.port || '5432'}/trohome_test.public (credentials hidden)`);
    const marker = 'p02e_' + randomUUID();
    const rollback = new Error('ROLLBACK_PUBLIC_MARKETPLACE');
    const mediaDirectory = await mkdtemp(path.join(tmpdir(), 'trohome-p02c-'));
    try {
      const jpeg = await sharp({ create: { width: 24, height: 18, channels: 3, background: 'white' } }).jpeg().toBuffer();
      async function photo() {
        const name = randomUUID() + '.jpg';
        await writeFile(path.join(mediaDirectory, name), jpeg, { flag: 'wx' });
        return '/api/media/' + name;
      }
      // All writes stay in this transaction. No test fixture or history is committed.
      await db.$transaction(async tx => {
        await assertTarget(tx);
        async function property(label: string, status: LandlordStatus, disabled = false) {
          const owner = await tx.user.create({ data: {
            username: marker + '_' + label, role: 'host', fullName: 'Tên tài khoản QA ' + label,
            email: label + '@' + marker.replace('_', '-') + '.invalid', phone: '0900000000',
            passwordHash: 'qa-placeholder-not-used-for-login', disabled,
            landlordProfile: { create: { status, statusReason: 'Private QA review', displayName: 'Chủ trọ ' + label,
              bio: 'Giới thiệu công khai', publicPhone: label === 'a' ? '0911111111' : null } },
          } });
          return tx.property.create({ data: {
            ownerId: owner.id, name: 'Khu Xanh ' + marker + ' ' + label,
            address: (label === 'a' ? 'Phường An Tây' : 'Phường An Đông') + ' ' + marker,
            description: 'Private property metadata',
          } });
        }
        const ownerA = await property('a', 'APPROVED');
        const ownerB = await property('b', 'APPROVED');
        const pendingOwner = await property('pending', 'PENDING');
        const suspendedOwner = await property('suspended', 'SUSPENDED');
        const disabledOwner = await property('disabled', 'APPROVED', true);
        const tenant = await tx.user.create({ data: { username: marker + '_tenant', role: 'tenant',
          fullName: 'QA Tenant', phone: '', passwordHash: 'qa-tenant-session' } });

        type Fixture = {
          property: typeof ownerA; title: string; code: string; price?: number; area?: number;
          maxOccupants?: number; status?: ListingStatus; roomStatus?: RoomStatus;
          expiresAt?: Date | null; publishedAgo?: number; amenities?: string[];
          images?: string[]; privateImages?: string[];
        };
        const now = Date.now();
        async function fixture(options: Fixture) {
          const { property, title, code, price = 2500000, area = 25, maxOccupants = 2, status = 'PUBLISHED',
            roomStatus = 'vacant', expiresAt = new Date(now + 3_600_000), publishedAgo = 1000,
            amenities = [], images = [], privateImages = [] } = options;
          const room = await tx.room.create({ data: {
            propertyId: property.id, code, area, price, maxOccupants, status: roomStatus,
            floor: 1, deposit: 0, electricityRate: 0, waterRate: 0, images: [...images, ...privateImages],
          } });
          return tx.roomListing.create({ data: {
            roomId: room.id, title: marker + ' ' + title, address: property.address, description: 'Mô tả đã duyệt',
            area, price, amenities, images, status, expiresAt,
            submittedAt: new Date(now - 60_000),
            publishedAt: status === 'PUBLISHED' ? new Date(now - publishedAgo) : null,
            decisionNote: 'Private QA decision note',
          } });
        }
        const publicPhoto = await photo();
        const privatePhoto = await photo();
        const hiddenPhoto = await photo();
        const expiredPhoto = await photo();
        const a = await fixture({ property: ownerA, title: 'Phòng Ban Công', code: marker + ' A-PHONG',
          area: 22, publishedAgo: 3000, amenities: ['WiFi'], images: [publicPhoto], privateImages: [privatePhoto] });
        const b = await fixture({ property: ownerB, title: 'Phòng Gác Lửng', code: 'QA-B', price: 1800000,
          area: 28, maxOccupants: 4, publishedAgo: 2000, amenities: ['Chỗ để xe'] });
        const c = await fixture({ property: ownerB, title: 'Phòng Sân Chung', code: 'QA-C',
          area: 32, maxOccupants: 3, expiresAt: null, amenities: ['WiFi', 'Chỗ để xe'] });
        const restricted = await Promise.all([
          fixture({ property: ownerA, title: 'Pending review', code: 'PENDING', status: 'PENDING_REVIEW' }),
          fixture({ property: ownerA, title: 'Rejected', code: 'REJECTED', status: 'REJECTED' }),
          fixture({ property: ownerA, title: 'Hidden', code: 'HIDDEN', status: 'HIDDEN', images: [hiddenPhoto] }),
          fixture({ property: ownerA, title: 'Past expiry', code: 'EXPIRED-AT', expiresAt: new Date(now - 1000), images: [expiredPhoto] }),
          fixture({ property: ownerB, title: 'Expired status', code: 'EXPIRED', status: 'EXPIRED' }),
          fixture({ property: ownerB, title: 'Draft', code: 'DRAFT', status: 'DRAFT' }),
          fixture({ property: pendingOwner, title: 'Pending owner', code: 'PENDING-OWNER' }),
          fixture({ property: suspendedOwner, title: 'Suspended owner', code: 'SUSPENDED-OWNER' }),
          fixture({ property: disabledOwner, title: 'Disabled owner', code: 'DISABLED-OWNER' }),
          fixture({ property: ownerB, title: 'Occupied room', code: 'OCCUPIED', roomStatus: 'occupied' }),
        ]);
        const sessions = new Sessions();
        const tenantAuth = { Authorization: 'Bearer ' + sessions.issue(tenant.id, tenant.passwordHash).token };
        const api = request(createApp(tx as unknown as PrismaClient, { mediaDirectory, sessions }));
        const endpoint = '/api/v1/public/listings';
        const ids = (response: { data: { id: string }[] }) => response.data.map(item => item.id);
        async function search(query: Record<string, string | number> = {}) {
          return (await api.get(endpoint).query({ q: marker, ...query }).expect(200)).body;
        }

        const list = await search();
        assert.deepEqual(ids(list), [c.id, b.id, a.id]);
        assert.deepEqual(new Set(list.data.map((item: { room: { property: { owner: { id: string } } } }) => item.room.property.owner.id)),
          new Set([ownerA.ownerId, ownerB.ownerId]));
        assert.deepEqual(ids((await api.get(endpoint).set(tenantAuth).query({ q: marker }).expect(200)).body), ids(list));
        for (const item of restricted) {
          await api.get(endpoint + '/' + item.id).expect(404);
          await api.get(endpoint + '/' + item.id).set(tenantAuth).expect(404);
        }
        const ownerListings = await api.get('/api/v1/public/landlords/' + ownerB.ownerId + '/listings').expect(200);
        assert.deepEqual(ids(ownerListings.body), [c.id, b.id]);
        console.log('PASS A–H, K: two approved landlords and identical public eligibility for list and direct ID');

        assert.deepEqual(ids(await search({ q: a.title.toLowerCase() })), [a.id]);
        assert.deepEqual(ids(await search({ q: ownerA.address })), [a.id]);
        assert.deepEqual(ids(await search({ q: ownerA.name })), [a.id]);
        assert.deepEqual(ids(await search({ q: marker + ' a-phong' })), [a.id]);
        assert.deepEqual(ids(await search({ location: 'Phường An Đông' })), [c.id, b.id]);
        assert.deepEqual(ids(await search({ minPrice: 2000000, maxPrice: 2500000 })), [c.id, a.id]);
        assert.deepEqual(ids(await search({ minArea: 23, maxArea: 30 })), [b.id]);
        assert.deepEqual(ids(await search({ minOccupants: 3 })), [c.id, b.id]);
        assert.deepEqual(ids(await search({ amenity: ' WiFi ' })), [c.id, a.id]);
        assert.deepEqual(ids(await search({ landlordId: ownerB.ownerId, minOccupants: 3, amenity: 'WiFi',
          minPrice: 2200000, maxArea: 35 })), [c.id]);
        for (const query of [{ minOccupants: 0 }, { minOccupants: 101 }, { minOccupants: 1.5 },
          { minPrice: 3, maxPrice: 2 }, { minArea: 3, maxArea: 2 }]) {
          await api.get(endpoint).query({ q: marker, ...query }).expect(400);
        }
        const tied = [a.id, c.id].sort();
        const pages: string[] = [];
        for (let page = 1; page <= 4; page++) {
          const result = await search({ sort: 'price_asc', page, limit: 1 });
          assert.deepEqual(result.pagination, { page, limit: 1, total: 3, hasMore: page < 3 });
          pages.push(...ids(result));
        }
        assert.deepEqual(pages, [b.id, ...tied]);
        assert.deepEqual(ids(await search({ sort: 'price_desc' })), [...tied, b.id]);
        console.log('PASS I–J: keyword/address/area search, combined filters, invalid inputs, sort and duplicate-free pages');

        const detail = (await api.get(endpoint + '/' + a.id).expect(200)).body.data;
        assert.deepEqual(detail, list.data.find((row: { id: string }) => row.id === a.id));
        assert.deepEqual(detail.room.property, { name: ownerA.name, owner: { id: ownerA.ownerId, landlordProfile: {
          displayName: 'Chủ trọ a', bio: 'Giới thiệu công khai', publicPhone: '0911111111',
        } } });
        assert.equal(detail.decisionNote, undefined);
        assert.deepEqual(detail.images, [publicPhoto]);
        const downloaded = await api.get(publicPhoto).expect(200).expect('Content-Type', /image\/jpeg/);
        assert.equal((await sharp(downloaded.body).metadata()).width, 24);
        for (const uri of [privatePhoto, hiddenPhoto, expiredPhoto]) {
          await api.get(uri).expect(401);
          await api.get(uri).set(tenantAuth).expect(404);
        }
        console.log('PASS L: reviewed image bytes, private images denied, and only approved public profile fields returned');

        const offsetFirst = await search({ sort: 'newest', page: 1, limit: 1 });
        assert.deepEqual(ids(offsetFirst), [c.id]);
        await tx.roomListing.update({ where: { id: c.id }, data: { status: 'HIDDEN' } });
        const offsetNext = await search({ sort: 'newest', page: 2, limit: 1 });
        assert.deepEqual(ids(offsetNext), [a.id]);
        assert.deepEqual(ids(await search({ sort: 'newest', page: 1, limit: 1 })), [b.id]);
        console.log('REPRODUCED legacy offset: hiding page 1 made page 2 skip the next eligible listing');

        const cursorQuery = { q: marker + ' Cursor', landlordId: ownerA.ownerId, minOccupants: 3,
          amenity: 'WiFi', minArea: 22, maxArea: 26 };
        const cursorFixture = (label: string, price: number, publishedAgo = 1000) => fixture({
          property: ownerA, title: 'Cursor ' + label, code: 'CURSOR-' + label,
          price, publishedAgo, maxOccupants: 3, amenities: ['WiFi'],
        });
        const first = await cursorFixture('first', 100, 3000);
        const samePriceA = await cursorFixture('tie-a', 200.25, 2000);
        const samePriceB = await cursorFixture('tie-b', 200.25, 2000);
        const expiring = await cursorFixture('expiring', 250);
        const last = await cursorFixture('last', 300, 500);
        await fixture({ property: ownerB, title: 'Cursor other owner', code: 'CURSOR-OTHER',
          price: 225, maxOccupants: 3, amenities: ['WiFi'] });
        const samePrice = [samePriceA.id, samePriceB.id].sort();
        const asc = { ...cursorQuery, sort: 'price_asc', limit: 2 };
        const token = (response: { pagination: { nextCursor: unknown } }) => {
          const next = response.pagination.nextCursor;
          assert.ok(typeof next === 'string' && next.length > 0);
          return next;
        };
        const head = await search({ ...asc, cursor: '' });
        assert.deepEqual(ids(head), [first.id, samePrice[0]]);
        assert.equal(head.pagination.hasMore, true);
        const continuation = token(head);
        for (const query of [{ cursor: 'not-a-cursor' }, { cursor: continuation, sort: 'price_desc' },
          { cursor: continuation, minOccupants: 4 }, { cursor: continuation, page: 2 }]) {
          const invalid = await api.get(endpoint).query({ ...asc, ...query }).expect(400);
          assert.equal(invalid.body.error.code, 'INVALID_CURSOR');
        }
        // New inserts on both sides of the boundary, an expired row and a hidden anchor.
        const addedBefore = await cursorFixture('before', 150);
        const addedAfter = await cursorFixture('after', 275);
        await tx.roomListing.updateMany({ where: { id: { in: [first.id, samePrice[0]] } }, data: { status: 'HIDDEN' } });
        await tx.roomListing.update({ where: { id: expiring.id }, data: { expiresAt: new Date(now - 1) } });

        const middle = await search({ ...asc, cursor: continuation });
        assert.deepEqual(ids(middle), [samePrice[1], addedAfter.id]);
        const tail = await search({ ...asc, cursor: token(middle) });
        assert.deepEqual(ids(tail), [last.id]);
        assert.deepEqual(tail.pagination, { limit: 2, hasMore: false, nextCursor: null });
        const all = [...ids(head), ...ids(middle), ...ids(tail)];
        assert.equal(new Set(all).size, all.length);
        assert.deepEqual(ids(await search({ ...asc, cursor: '', limit: 20 })), [addedBefore.id, samePrice[1], addedAfter.id, last.id]);
        await api.get(endpoint + '/' + samePrice[0]).expect(404);
        await api.get(endpoint + '/' + expiring.id).expect(404);

        const samePublishedAt = [addedBefore.id, addedAfter.id].sort();
        for (const [sort, expected] of [
          ['price_desc', [last.id, addedAfter.id, samePrice[1], addedBefore.id]],
          ['newest', [last.id, ...samePublishedAt, samePrice[1]]],
        ] as const) {
          const actual: string[] = [];
          let cursor: string | null = '';
          while (cursor !== null) {
            assert.ok(actual.length < expected.length, 'Pagination did not terminate');
            const result = await search({ ...cursorQuery, sort, limit: 1, cursor });
            assert.equal(result.data.length, 1);
            actual.push(...ids(result));
            cursor = result.pagination.hasMore ? token(result) : null;
          }
          assert.deepEqual(actual, expected);
        }
        const empty = await search({ ...asc, q: marker + ' no match', cursor: '' });
        assert.deepEqual(empty, { data: [], pagination: { limit: 2, hasMore: false, nextCursor: null } });
        console.log('PASS cursor: inserts, hidden anchor, expiry, tied prices and publications, filters, no duplicate IDs');
        throw rollback;
      }, { timeout: 60000 });
    } catch (error) {
      if (error !== rollback) throw error;
    } finally {
      for (const file of await readdir(mediaDirectory)) await unlink(path.join(mediaDirectory, file));
      await rmdir(mediaDirectory);
    }
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    assert.equal(await db.roomListing.count({ where: { title: { startsWith: marker } } }), 0);
    console.log('PASS rollback: no fixtures for ' + marker);
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => {
  if (error instanceof Prisma.PrismaClientInitializationError) console.error(error.errorCode ?? error.name);
  else console.error(error);
  process.exitCode = 1;
});
