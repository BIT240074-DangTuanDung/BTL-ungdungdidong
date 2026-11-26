import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../src/app';
import { Sessions } from '../src/services/sessions';

const url = new URL(process.env.TEST_DATABASE_URL ?? parse(readFileSync('.env.test')).DATABASE_URL);
assert.ok(
  process.env.NODE_ENV !== 'production' &&
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
  url.pathname === '/trohome_test',
  'Integration tests are restricted to the isolated local trohome_test database.',
);

const db = new PrismaClient({ datasourceUrl: url.toString() });
const prefix = '/api/v1/tenancies';
const rollbackFixtures = new Error('ROLLBACK_TEST_FIXTURES');

async function run() {
  try {
    await db.$transaction(async (tx) => {
      const apiDb = new Proxy(tx, {
        get(target, key) {
          if (key === '$transaction') return async (callback: (client: typeof tx) => unknown) => callback(tx);
          return Reflect.get(target, key);
        },
      });
      const sessions = new Sessions();
      const api = request(createApp(apiDb as unknown as PrismaClient, { sessions }));
      async function user(role: 'host' | 'tenant') {
        const account = await tx.user.create({ data: {
          role,
          username: randomUUID(),
          fullName: 'QA',
          phone: '0900000000',
          passwordHash: randomUUID(),
          ...(role === 'host'
            ? { landlordProfile: { create: { status: 'APPROVED', displayName: 'QA' } } }
            : { tenant: { create: { fullName: 'QA', phone: '0900000000' } } }),
        } });
        return { ...account, auth: 'Bearer ' + sessions.issue(account.id, account.passwordHash).token };
      }

      const [host, other, a, b] = await Promise.all([user('host'), user('host'), user('tenant'), user('tenant')]);
      const property = await tx.property.create({ data: { ownerId: host.id, name: 'QA', address: 'QA' } });
      const room = await tx.room.create({ data: {
        propertyId: property.id, code: '101', floor: 1, area: 20, price: 100,
        electricityRate: 1, waterRate: 1, deposit: 0, maxOccupants: 1,
      } });
      const issuePath = `${prefix}/rooms/${room.id}/invitations`;
      const issue = async () => (await api.post(issuePath).set('Authorization', host.auth).expect(201)).body.data;
      const claim = (code: string, auth: string) => api.post(`${prefix}/invitations/claim`).set('Authorization', auth).send({ code });
      const decide = (id: string, action: string, auth = host.auth) =>
        api.post(`${prefix}/invitations/${id}/decision`).set('Authorization', auth).send({ action });

      await api.post(issuePath).set('Authorization', other.auth).expect(404);
      await api.post(issuePath).set('Authorization', a.auth).expect(403);
      const expired = await issue();
      await tx.tenantInvitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
      await claim(expired.code, a.auth).expect(409);
      const revoked = await issue();
      await decide(revoked.id, 'revoked').expect(200);
      await claim(revoked.code, a.auth).expect(409);

      const first = await issue();
      const second = await issue();
      const preview = (await api.post(`${prefix}/invitations/preview`).set('Authorization', a.auth).send({ code: first.code }).expect(200)).body.data;
      assert.equal(preview.room.property.id, property.id);
      assert.equal(preview.room.property.owner.landlordProfile.displayName, 'QA');
      assert.deepEqual((await api.get(`${prefix}/me/invitations`).set('Authorization', a.auth).expect(200)).body.data, []);
      await api.post(`${prefix}/invitations/preview`).set('Authorization', a.auth).send({ code: first.code, roomId: room.id }).expect(400);

      await claim(first.code, a.auth).expect(200);
      await claim(first.code, b.auth).expect(409);
      await claim(second.code, b.auth).expect(200);
      for (const person of [a, b]) {
        const invitations = (await api.get(`${prefix}/me/invitations`).set('Authorization', person.auth).expect(200)).body.data;
        assert.equal(invitations.length, 1);
        assert.equal(invitations[0].status, 'pending');
        assert.deepEqual((await api.get(`${prefix}/me`).set('Authorization', person.auth).expect(200)).body.data, []);
      }

      await decide(first.id, 'approved', other.auth).expect(404);
      await decide(first.id, 'approved').expect(200);
      await decide(second.id, 'approved').expect(409);
      const residentsPath = `${prefix}/rooms/${room.id}/residents`;
      await api.get(residentsPath).set('Authorization', other.auth).expect(404);
      const residents = (await api.get(residentsPath).set('Authorization', host.auth).expect(200)).body.data;
      assert.equal(residents.length, 1);
      const outsider = residents[0].tenant.id === a.tenantId ? b : a;
      const resident = outsider === a ? b : a;
      const mine = (await api.get(`${prefix}/me`).set('Authorization', resident.auth).expect(200)).body.data;
      assert.equal(mine[0].room.id, room.id);
      assert.equal(mine[0].endedAt, null);
      await decide(second.id, 'rejected').expect(200);
      assert.equal((await api.get(`${prefix}/me/invitations`).set('Authorization', outsider.auth).expect(200)).body.data[0].status, 'rejected');
      assert.deepEqual((await api.get(`${prefix}/me`).set('Authorization', outsider.auth)).body.data, []);

      await api.post(`${prefix}/residents/${residents[0].id}/end`).set('Authorization', host.auth).expect(204);
      assert.equal((await tx.room.findUniqueOrThrow({ where: { id: room.id } })).currentOccupantsCount, 0);
      assert.ok((await tx.tenancy.findUniqueOrThrow({ where: { id: residents[0].id } })).endedAt);
      throw rollbackFixtures;
    }, { timeout: 60000 });
  } catch (error) {
    if (error !== rollbackFixtures) throw error;
  }
  console.log('Invitation lifecycle, role isolation and transaction rollback checks passed.');
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
