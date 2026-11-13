const { PrismaClient } = require('@prisma/client');
require('tsx/cjs');
const { syncRoomDetails } = require('../src/services/room-details.ts');
const { lockRoom } = require('../src/services/access.ts');
process.loadEnvFile('.env');
const target = process.argv[2];
if (!/^trohome_restore_\d+$/.test(target || '') && !(target === 'trohome_db' && process.argv[3] === '--source')) throw Error('Specify a restored database, or explicit source rollout.');
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw Error('Local database required.');
url.pathname = '/' + target;
const db = new PrismaClient({ datasourceUrl: url.toString() });
async function main() {
  const before = await db.$queryRawUnsafe('SELECT count(*)::int AS count, sum(rent)::text AS rent, sum(other)::text AS other FROM "Invoice"');
  const rooms = await db.room.findMany({ include: { property: true } });
  for (const user of await db.user.findMany({ where: { role: 'host' } })) {
    await db.landlordProfile.upsert({ where: { userId: user.id }, create: { userId: user.id, displayName: user.fullName, status: 'PENDING', statusReason: 'Hồ sơ cũ cần được rà soát trước khi chuyển sang Marketplace.' }, update: {} });
  }
  for (const room of rooms) {
    if (room.listed) await db.roomListing.upsert({ where: { legacyKey: 'room:' + room.id }, create: { legacyKey: 'room:' + room.id, roomId: room.id, title: 'Phòng ' + room.code, description: room.description, price: room.price, address: room.property.address, area: room.area, images: room.images, amenities: room.amenities, status: 'DRAFT', decisionNote: 'Tin chuyển từ dữ liệu cũ; chưa được coi là đã duyệt.' }, update: {} });
    await db.$transaction(async tx => {
      await lockRoom(tx, room.id);
      await syncRoomDetails(tx, await tx.room.findUniqueOrThrow({ where: { id: room.id } }));
    });
  }
  const after = await db.$queryRawUnsafe('SELECT count(*)::int AS count, sum(rent)::text AS rent, sum(other)::text AS other FROM "Invoice"');
  if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('Invoice reconciliation failed.');
  console.log(JSON.stringify({ rooms: rooms.length, profiles: await db.landlordProfile.count(), drafts: await db.roomListing.count({ where: { status: 'DRAFT' } }), images: await db.roomImage.count(), invoicesUnchanged: true }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
