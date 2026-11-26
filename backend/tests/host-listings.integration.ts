import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { parse } from 'dotenv';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../src/app';

function testDatabaseUrl() {
  assert.notEqual(process.env.NODE_ENV, 'production');
  const explicit = process.env.TEST_DATABASE_URL ||
    (existsSync('.env.test') ? parse(readFileSync('.env.test')).DATABASE_URL : undefined);
  const source = explicit || process.env.DATABASE_URL || parse(readFileSync('.env')).DATABASE_URL;
  const url = new URL(source);
  assert.ok(['postgresql:', 'postgres:'].includes(url.protocol), 'Expected a PostgreSQL connection');
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Expected local PostgreSQL');
  if (!explicit) url.pathname = '/trohome_test';
  assert.ok(url.pathname === '/trohome_test' && (url.searchParams.get('schema') ?? 'public') === 'public',
    'Expected trohome_test.public');
  return url;
}

async function assertTestDatabase(tx: Prisma.TransactionClient) {
  const [identity] = await tx.$queryRaw<{ name: string; schema: string }[]>`
    SELECT current_database() AS name, current_schema() AS schema
  `;
  assert.deepEqual(identity, { name: 'trohome_test', schema: 'public' });
}

async function preflight(db: PrismaClient) {
  await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await assertTestDatabase(tx);
    const columns = await tx.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'
    `;
    const present = new Set(columns.map(row => row.table_name + '.' + row.column_name));
    const models = new Set(['User', 'LandlordProfile', 'Property', 'Room', 'RoomListing', 'ListingDecision',
      'AuditLog', 'Notification', 'MediaAsset', 'RoomImage', 'Amenity', 'RoomAmenity']);
    for (const model of Prisma.dmmf.datamodel.models.filter(item => models.has(item.name))) {
      for (const field of model.fields.filter(item => item.kind !== 'object')) {
        const column = (model.dbName ?? model.name) + '.' + (field.dbName ?? field.name);
        assert.ok(present.has(column), 'Missing column: ' + column);
      }
    }
    const indexes = await tx.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Room'
    `;
    assert.ok(indexes.some(row => row.indexdef.includes('UNIQUE') && row.indexdef.includes('("propertyId", code)')),
      'Room codes must be unique within each property');
  });
}

// Keep every fixture write in one rollback-only transaction. Each sequential
// HTTP mutation gets a savepoint so expected database conflicts stay isolated.
function requestDatabase(tx: Prisma.TransactionClient) {
  return new Proxy(tx, {
    get(target, key) {
      if (key !== '$transaction') return Reflect.get(target, key);
      return async (action: (client: Prisma.TransactionClient) => Promise<unknown>) => {
        await tx.$executeRaw`SAVEPOINT host_listing_request`;
        try {
          return await action(tx);
        } catch (error) {
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT host_listing_request`;
          throw error;
        } finally {
          await tx.$executeRaw`RELEASE SAVEPOINT host_listing_request`;
        }
      };
    },
  }) as unknown as PrismaClient;
}

async function main() {
  const url = testDatabaseUrl();
  const db = new PrismaClient({ datasourceUrl: url.toString() });
  let directory: string | undefined;
  try {
    await preflight(db);
    console.log(`PASS preflight ${url.hostname}:${url.port || '5432'}/trohome_test, schema public, credentials hidden`);
    process.env.NODE_ENV = 'test';
    process.env.MARKETPLACE_ENABLED = 'true';
    delete process.env.JWT_SECRET;
    delete process.env.RESEND_API_KEY;
    directory = await mkdtemp(path.join(tmpdir(), 'trohome-p02a-'));
    const mediaDirectory = directory;
    const marker = 'p02a_' + randomUUID();
    const password = randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    const rollback = new Error('ROLLBACK_HOST_LISTING_TEST');
    try {
      await db.$transaction(async tx => {
        await assertTestDatabase(tx);
        const approved = await tx.user.create({ data: { username: marker + '_approved', role: 'host', fullName: 'QA Owner', phone: '', passwordHash } });
        const pending = await tx.user.create({ data: { username: marker + '_pending', role: 'host', fullName: 'QA Pending', phone: '', passwordHash } });
        const admin = await tx.user.create({ data: { username: marker + '_admin', role: 'admin', fullName: 'QA Admin', phone: '', passwordHash } });
        await tx.landlordProfile.createMany({ data: [
          { userId: approved.id, displayName: approved.fullName, status: 'APPROVED' },
          { userId: pending.id, displayName: pending.fullName, status: 'PENDING' },
        ] });
        const property = await tx.property.create({ data: {
          ownerId: approved.id, name: marker, address: '12 QA Street', registeredRoomCount: 2,
        } });
        const foreign = await tx.property.create({ data: {
          ownerId: pending.id, name: marker + '_foreign', address: '14 QA Street',
          rooms: { create: { code: 'QA', floor: 1, area: 20, price: 100, deposit: 0, electricityRate: 0, waterRate: 0 } },
        }, include: { rooms: { select: { id: true } } } });

        const api = request(createApp(requestDatabase(tx), { mediaDirectory }));
        async function login(username: string, isAdmin = false) {
          const response = await api.post('/api/auth/' + (isAdmin ? 'admin-login' : 'login'))
            .send({ username, password }).expect(200);
          return { Authorization: 'Bearer ' + response.body.data.token };
        }
        const ownerAuth = await login(approved.username);
        const pendingAuth = await login(pending.username);
        const adminAuth = await login(admin.username, true);
        const rooms = '/api/rooms';
        const listings = '/api/v1/landlord/listings';
        const publicListings = '/api/v1/public/listings';
        const owned = await api.get('/api/properties').set(ownerAuth).expect(200);
        assert.deepEqual(owned.body.data.map((item: { id: string }) => item.id), [property.id]);
        console.log('PASS login and owner-scoped property list');

        const input = { propertyId: property.id, code: 'A-01', floor: 1, area: '24.5', price: '2750000',
          electricityRate: '3000', waterRate: '15000', maxOccupants: 3, amenities: [marker], description: 'QA room with a window' };
        await api.post(rooms).set(pendingAuth).send({ ...input, propertyId: foreign.id }).expect(403);
        await api.post(rooms).set(ownerAuth).send({ ...input, propertyId: foreign.id }).expect(404);
        for (const invalid of [{ code: ' ' }, { price: '-1' }, { area: '0' }, { maxOccupants: 0 }]) {
          await api.post(rooms).set(ownerAuth).send({ ...input, ...invalid }).expect(400);
        }
        assert.equal(await tx.room.count({ where: { propertyId: property.id } }), 0);
        const { body: { data: room } } = await api.post(rooms).set(ownerAuth).send(input).expect(201);
        const stored = await tx.room.findUniqueOrThrow({ where: { id: room.id } });
        assert.equal(stored.propertyId, property.id);
        assert.equal(stored.code, input.code);
        assert.equal(stored.price.toString(), input.price);
        assert.equal(stored.area.toString(), input.area);
        assert.equal(stored.maxOccupants, input.maxOccupants);
        assert.deepEqual(stored.amenities, input.amenities);
        assert.equal(stored.description, input.description);
        assert.equal(stored.listed, false);
        const duplicate = await api.post(rooms).set(ownerAuth).send(input).expect(409);
        assert.equal(duplicate.body.error.code, 'ROOM_CODE_TAKEN');
        await api.post(rooms).set(ownerAuth).send({ ...input, code: 'A-02' }).expect(201);
        const limit = await api.post(rooms).set(ownerAuth).send({ ...input, code: 'A-03' }).expect(409);
        assert.equal(limit.body.error.code, 'ROOM_LIMIT_REACHED');
        assert.equal(await tx.room.count({ where: { propertyId: property.id } }), 2);
        console.log('PASS A–E and K (rooms): persistence, permission, validation, cap and repeat create');

        const upload = rooms + '/' + room.id + '/images';
        const jpeg = await sharp({ create: { width: 16, height: 12, channels: 3, background: 'white' } }).jpeg().toBuffer();
        const image = { base64: jpeg.toString('base64') };
        await api.post(upload).set(pendingAuth).send(image).expect(404);
        await api.post(rooms + '/' + foreign.rooms[0].id + '/images').set(pendingAuth).send(image).expect(403);
        await api.post(upload).set(ownerAuth).send({ base64: Buffer.from('not an image').toString('base64') }).expect(400);
        await api.post(upload).set(ownerAuth).send({ base64: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64') }).expect(413);
        assert.deepEqual(await readdir(mediaDirectory), []);
        const uploaded = await api.post(upload).set(ownerAuth).send(image).expect(201);
        const [uri] = uploaded.body.data.images as string[];
        assert.match(uri, /^\/api\/media\/[a-f0-9-]+\.jpg$/);
        await api.get(uri).expect(401);
        await api.get(uri).set(ownerAuth).expect(200).expect('Content-Type', /image\/jpeg/);
        const asset = await tx.mediaAsset.findFirstOrThrow({ where: { roomId: room.id } });
        assert.equal(asset.ownerId, approved.id);
        assert.equal(await tx.roomImage.count({ where: { roomId: room.id, url: uri } }), 1);
        console.log('PASS F: image format, 5 MiB limit, ownership, upload and private access');

        const body = { roomId: room.id, title: marker, description: stored.description, price: input.price };
        await api.post(listings).set(pendingAuth).send({ ...body, roomId: foreign.rooms[0].id }).expect(403);
        const { body: { data: draft } } = await api.post(listings).set(ownerAuth).send(body).expect(201);
        assert.equal(draft.status, 'DRAFT');
        assert.equal(draft.address, property.address);
        assert.deepEqual(draft.images, [uri]);
        assert.deepEqual(draft.amenities, input.amenities);
        const repeated = await api.post(listings).set(ownerAuth).send(body).expect(200);
        assert.equal(repeated.body.data.id, draft.id);
        const listingPath = listings + '/' + draft.id;
        const submit = (version: number) => api.post(listingPath + '/submit').set(ownerAuth).send({ version });
        async function assertPrivate() {
          await api.get(publicListings + '/' + draft.id).expect(404);
          const result = await api.get(publicListings).query({ q: marker }).expect(200);
          assert.deepEqual(result.body.data, []);
        }
        await assertPrivate();
        const { body: { data: submitted } } = await submit(draft.version).expect(200);
        assert.equal(submitted.status, 'PENDING_REVIEW');
        assert.equal(submitted.version, draft.version + 1);
        await submit(draft.version).expect(409);
        assert.equal((await api.post(listings).set(ownerAuth).send(body).expect(200)).body.data.id, draft.id);
        assert.equal(await tx.roomListing.count({ where: { roomId: room.id } }), 1);
        await assertPrivate();
        console.log('PASS B, G–I and K (listings): pending owner denied, draft, submit, private visibility and repeat requests');

        const reason = 'QA: mô tả chưa đủ rõ';
        const rejected = await api.post('/api/v1/admin/listings/' + draft.id + '/decision').set(adminAuth)
          .send({ status: 'REJECTED', version: submitted.version, reason }).expect(200);
        assert.equal(rejected.body.data.status, 'REJECTED');
        const history = await api.get(listingPath + '/history').set(ownerAuth).expect(200);
        assert.equal(history.body.data[0].reason, reason);
        const edited = await api.patch(listingPath).set(ownerAuth).send({
          title: body.title, description: 'QA: đã bổ sung thông tin phòng', price: body.price, version: rejected.body.data.version,
        }).expect(200);
        assert.equal(edited.body.data.status, 'DRAFT');
        const resubmitted = await submit(edited.body.data.version).expect(200);
        assert.equal(resubmitted.body.data.status, 'PENDING_REVIEW');
        const list = await api.get(listings).set(ownerAuth).expect(200);
        assert.equal(list.body.data.find((item: { id: string }) => item.id === draft.id)?.status, 'PENDING_REVIEW');
        await assertPrivate();
        const account = await api.get('/api/auth/me').set(ownerAuth).expect(200);
        assert.equal(account.body.data.id, approved.id);
        console.log('PASS J and API portion of L: reject, edit, resubmit, status and session retained after business errors');
        throw rollback;
      }, { timeout: 60000 });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    assert.equal(await db.amenity.count({ where: { name: marker } }), 0);
    console.log('PASS fixture rollback');
  } finally {
    try {
      if (directory) {
        for (const file of await readdir(directory)) await unlink(path.join(directory, file));
        await rmdir(directory);
      }
    } finally {
      await db.$disconnect();
    }
  }
}

main().catch(error => {
  if (error instanceof Prisma.PrismaClientInitializationError) console.error(error.errorCode ?? error.name);
  else console.error(error);
  process.exitCode = 1;
});
