import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { parse } from 'dotenv';
import sharp from 'sharp';
import request from 'supertest';
import { createApp } from '../src/app';

function targetUrl() {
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

async function assertTestTarget(tx: Prisma.TransactionClient) {
  const [identity] = await tx.$queryRaw<{ database: string; schema: string }[]>`
    SELECT current_database() AS database, current_schema() AS schema
  `;
  assert.deepEqual(identity, { database: 'trohome_test', schema: 'public' });
}

async function preflight(db: PrismaClient) {
  await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await assertTestTarget(tx);
    const columns = await tx.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'
    `;
    const present = new Set(columns.map(row => row.table_name + '.' + row.column_name));
    const models = new Set(['User', 'LandlordProfile', 'Property', 'Room', 'RoomListing', 'ListingDecision', 'AuditLog', 'Notification']);
    for (const model of Prisma.dmmf.datamodel.models.filter(item => models.has(item.name))) {
      for (const field of model.fields.filter(item => item.kind !== 'object')) {
        const column = (model.dbName ?? model.name) + '.' + (field.dbName ?? field.name);
        assert.ok(present.has(column), 'Missing column: ' + column);
      }
    }
    const indexes = await tx.$queryRaw<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename IN ('RoomListing', 'Notification')
    `;
    assert.ok(indexes.some(index => index.indexname === 'RoomListing_one_published_room' && index.indexdef.includes('UNIQUE')));
    assert.ok(indexes.some(index => index.indexname === 'Notification_userId_eventKey_key' && index.indexdef.includes('UNIQUE')));
  });
}

function requestDatabase(tx: Prisma.TransactionClient) {
  return new Proxy(tx, {
    get(target, key) {
      if (key !== '$transaction') return Reflect.get(target, key);
      return async (action: (client: Prisma.TransactionClient) => Promise<unknown>) => {
        await tx.$executeRaw`SAVEPOINT admin_moderation_request`;
        try {
          return await action(tx);
        } catch (error) {
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT admin_moderation_request`;
          throw error;
        } finally {
          await tx.$executeRaw`RELEASE SAVEPOINT admin_moderation_request`;
        }
      };
    },
  }) as unknown as PrismaClient;
}

async function main() {
  const url = targetUrl();
  const db = new PrismaClient({ datasourceUrl: url.toString() });
  try {
    await preflight(db);
    console.log(`PASS preflight ${url.hostname}:${url.port || '5432'}/trohome_test.public (credentials hidden)`);
    process.env.NODE_ENV = 'test';
    delete process.env.JWT_SECRET;
    delete process.env.RESEND_API_KEY;
    const marker = 'p02b_' + randomUUID();
    const [ownerId, firstAdminId, secondAdminId, propertyId, roomId, publishId, rejectId, raceId, ineligibleId] =
      Array.from({ length: 9 }, () => randomUUID());
    const listingIds = [publishId, rejectId, raceId, ineligibleId];
    const users = [
      { id: ownerId, username: marker + '_owner', fullName: 'QA Owner', role: 'host' },
      { id: firstAdminId, username: marker + '_a', fullName: 'QA Admin A', role: 'admin' },
      { id: secondAdminId, username: marker + '_b', fullName: 'QA Admin B', role: 'admin' },
    ] as const;
    const directory = await mkdtemp(path.join(tmpdir(), 'trohome-p02b-'));
    const fileName = randomUUID() + '.jpg';
    const imagePath = path.join(directory, fileName);
    const image = '/api/media/' + fileName;
    const password = randomUUID();
    const rollback = new Error('ROLLBACK_ADMIN_MODERATION');
    try {
      await sharp({ create: { width: 40, height: 30, channels: 3, background: 'white' } }).jpeg().toFile(imagePath);
      const passwordHash = await bcrypt.hash(password, 10);
      // Review history is append-only. Fixture history must never be committed.
      await db.$transaction(async tx => {
        await assertTestTarget(tx);
        await tx.user.createMany({ data: users.map(user => ({ ...user, phone: '', passwordHash })) });
        await tx.landlordProfile.create({ data: { userId: ownerId, displayName: users[0].fullName, status: 'APPROVED' } });
        await tx.property.create({ data: { id: propertyId, ownerId, name: marker, address: '12 QA Street' } });
        await tx.room.create({ data: { id: roomId, propertyId, code: 'QA-B', floor: 1, area: 25, maxOccupants: 3,
          price: 2500000, deposit: 0, electricityRate: 0, waterRate: 0, images: [image] } });
        await tx.roomListing.createMany({ data: listingIds.map(listingId => ({
          id: listingId, roomId, title: marker + ' ' + listingId.slice(0, 8), status: 'PENDING_REVIEW',
          description: 'QA moderation description', address: '12 QA Street', price: 2500000, area: 25,
          images: [image], amenities: ['WiFi'], submittedAt: new Date(),
        })) });

        const api = request(createApp(requestDatabase(tx), { mediaDirectory: directory }));
        async function login(user: (typeof users)[number]) {
          const path = user.role === 'admin' ? '/api/auth/admin-login' : '/api/auth/login';
          const response = await api.post(path).send({ username: user.username, password }).expect(200);
          return { Authorization: 'Bearer ' + response.body.data.token };
        }
        const [owner, adminA, adminB] = await Promise.all(users.map(login));
        const listPath = '/api/v1/admin/listings';
        const publicPath = '/api/v1/public/listings';
        const itemPath = (listingId: string) => listPath + '/' + listingId;
        const decide = (listingId: string, headers: typeof adminA, status: 'PUBLISHED' | 'REJECTED' | 'HIDDEN', version: number, reason: string) =>
          api.post(itemPath(listingId) + '/decision').set(headers).send({ status, version, reason });
        const queue = await api.get(listPath).set(adminA).query({ status: 'PENDING_REVIEW', q: marker }).expect(200);
        assert.deepEqual(new Set(queue.body.data.map((item: { id: string }) => item.id)), new Set(listingIds));
        const row = queue.body.data.find((item: { id: string }) => item.id === publishId);
        assert.equal(row.room.property.owner.fullName, users[0].fullName);
        assert.equal(row.room.property.name, marker);
        assert.equal(row.room.code, 'QA-B');
        assert.equal(row.room.maxOccupants, 3);
        assert.equal(row.price, '2500000');
        assert.equal(row.area, '25');
        assert.equal(row.description, 'QA moderation description');
        assert.deepEqual(row.amenities, ['WiFi']);
        assert.deepEqual(row.images, [image]);
        await api.get(image).expect(401);
        await api.get(image).set(adminA).expect(200).expect('Content-Type', /image\/jpeg/);
        console.log('PASS A–B: Admin login, pending queue, all review fields and protected image');

        await api.get(listPath).expect(401);
        await api.get(listPath).set(owner).expect(403);
        await api.get(itemPath(publishId)).set(owner).expect(403);
        await api.get(itemPath(publishId) + '/history').set(owner).expect(403);
        await decide(publishId, owner, 'PUBLISHED', 1, 'Forbidden attempt').expect(403);
        const approved = await decide(publishId, adminA, 'PUBLISHED', 1, 'Đủ thông tin').expect(200);
        assert.equal(approved.body.data.status, 'PUBLISHED');
        const persisted = await tx.roomListing.findUniqueOrThrow({ where: { id: publishId } });
        assert.equal(persisted.version, 2);
        assert.ok(persisted.publishedAt && persisted.expiresAt);
        await api.get(publicPath + '/' + publishId).expect(200);
        const hidden = await decide(publishId, adminB, 'HIDDEN', 2, 'Ẩn theo yêu cầu').expect(200);
        assert.equal(hidden.body.data.status, 'HIDDEN');
        await api.get(publicPath + '/' + publishId).expect(404);
        const visible = await api.get(publicPath).query({ q: marker }).expect(200);
        assert.deepEqual(visible.body.data, []);
        console.log('PASS C–D, G–I: publish, hide, public visibility and authorization');

        const reason = 'Cần bổ sung ảnh và mô tả';
        const rejected = await decide(rejectId, adminA, 'REJECTED', 1, reason).expect(200);
        assert.equal(rejected.body.data.status, 'REJECTED');
        assert.equal(rejected.body.data.decisionNote, reason);
        await decide(rejectId, adminA, 'REJECTED', 1, reason).expect(409);
        const ownerListing = await api.get('/api/v1/landlord/listings/' + rejectId).set(owner).expect(200);
        assert.equal(ownerListing.body.data.decisionNote, reason);
        const notifications = await api.get('/api/notifications').set(owner).expect(200);
        const rejectionNotes = notifications.body.data.filter((note: { eventKey: string }) => note.eventKey.startsWith('listing:' + rejectId + ':'));
        assert.equal(rejectionNotes.length, 1);
        assert.equal(rejectionNotes[0].title, 'Tin đăng đã bị từ chối');
        assert.equal(rejectionNotes[0].body, reason);
        const historyPath = itemPath(publishId) + '/history';
        for (const [page, actor, version, status, reason] of [
          [1, users[2], 2, 'HIDDEN', 'Ẩn theo yêu cầu'],
          [2, users[1], 1, 'PUBLISHED', 'Đủ thông tin'],
        ] as const) {
          const history = await api.get(historyPath).set(adminB).query({ page, limit: 1 }).expect(200);
          const [entry] = history.body.data;
          assert.equal(entry.status, status);
          assert.equal(entry.reason, reason);
          assert.equal(entry.version, version);
          assert.deepEqual(entry.actor, { id: actor.id, fullName: actor.fullName, username: actor.username });
          assert.ok(Date.parse(entry.createdAt));
          assert.equal(history.body.pagination.hasMore, page === 1);
        }
        console.log('PASS E–F, M–N: rejection, owner reason, review history, authors and duplicate notification guard');

        for (const status of ['PENDING', 'SUSPENDED'] as const) {
          await tx.landlordProfile.update({ where: { userId: ownerId }, data: { status } });
          const denied = await decide(ineligibleId, adminA, 'PUBLISHED', 1, 'Kiểm tra hồ sơ').expect(409);
          assert.equal(denied.body.error.code, 'LANDLORD_NOT_APPROVED');
          assert.equal(await tx.listingDecision.count({ where: { listingId: ineligibleId } }), 0);
        }
        await tx.landlordProfile.update({ where: { userId: ownerId }, data: { status: 'APPROVED' } });
        const [viewA, viewB] = await Promise.all([
          api.get(itemPath(raceId)).set(adminA).expect(200),
          api.get(itemPath(raceId)).set(adminB).expect(200),
        ]);
        assert.equal(viewA.body.data.version, viewB.body.data.version);
        await decide(raceId, adminA, 'PUBLISHED', viewA.body.data.version, 'Duyệt từ Admin A').expect(200);
        const stale = await decide(raceId, adminB, 'REJECTED', viewB.body.data.version, 'Từ chối từ Admin B').expect(409);
        assert.equal(stale.body.error.code, 'STALE_VERSION');
        const fresh = await api.get(itemPath(raceId)).set(adminB).expect(200);
        assert.deepEqual(fresh.body.data, { id: raceId, status: 'PUBLISHED', version: 2 });
        const decisions = await tx.listingDecision.findMany({ where: { listingId: raceId } });
        assert.equal(decisions.length, 1);
        assert.equal(decisions[0].actorId, firstAdminId);
        assert.equal(decisions[0].status, fresh.body.data.status);
        assert.equal(await tx.auditLog.count({ where: { entityType: 'RoomListing', entityId: raceId } }), 1);
        assert.equal(await tx.notification.count({ where: { userId: ownerId, eventKey: { startsWith: 'listing:' + raceId + ':' } } }), 1);
        console.log('PASS J–K, M–N: ineligible owners denied; stale second Admin produced no extra decision, audit or notification');
        throw rollback;
      }, { timeout: 60000 });
    } catch (error) {
      if (error !== rollback) throw error;
    } finally {
      await unlink(imagePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await rmdir(directory);
    }
    assert.equal(await db.user.count({ where: { username: { startsWith: marker } } }), 0);
    assert.equal(await db.roomListing.count({ where: { id: { in: listingIds } } }), 0);
    assert.equal(await db.listingDecision.count({ where: { listingId: { in: listingIds } } }), 0);
    assert.equal(await db.auditLog.count({ where: { entityId: { in: listingIds } } }), 0);
    assert.equal(await db.notification.count({ where: { userId: ownerId } }), 0);
    console.log('PASS fixture rollback');
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => {
  if (error instanceof Prisma.PrismaClientInitializationError) console.error(error.errorCode ?? error.name);
  else console.error(error);
  process.exitCode = 1;
});
