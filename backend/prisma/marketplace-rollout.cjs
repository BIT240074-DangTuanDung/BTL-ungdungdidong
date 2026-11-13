// Additive local rollout. Never resets, drops, seeds, or restores over the source.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
process.loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL);
if (process.env.NODE_ENV === 'production' || !['localhost','127.0.0.1'].includes(url.hostname) || url.pathname !== '/trohome_db') throw Error('Only local trohome_db is supported.');
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { env, encoding: 'utf8' });
  if (result.status !== 0) throw Error('Rollout command failed. Credentials withheld. No reset or restore attempted.');
  return result.stdout;
}
async function totals() {
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const counts = {};
    for (const name of ['User','Property','Room','Tenant','Contract','Invoice','Inquiry','RepairRequest','Favorite','Payment']) counts[name] = Number((await tx.$queryRawUnsafe('SELECT count(*)::int AS count FROM "' + name + '"'))[0].count);
    const invoice = await tx.$queryRawUnsafe('SELECT coalesce(sum(rent),0)::text AS rent, coalesce(sum(other),0)::text AS other, coalesce(sum(rent + ("electricityNew"-"electricityOld")*"electricityRate" + ("waterNew"-"waterOld")*"waterRate" + other),0)::text AS total FROM "Invoice"');
    return { counts, invoice };
  });
}
async function main() {
  const before = await totals();
  const directory = path.resolve('backups', 'before-marketplace-rollout-' + Date.now());
  fs.mkdirSync(directory, { recursive: true });
  const dump = path.join(directory, 'database.dump');
  const pgEnv = { ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: 'trohome_db' };
  run(path.join(process.env.PG_BIN || 'C:/Program Files/PostgreSQL/15/bin', 'pg_dump.exe'), ['-Fc', '-f', dump], pgEnv);
  run(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy']);
  run(process.execPath, ['prisma/marketplace-backfill.cjs', 'trohome_db', '--source']);
  const after = await totals();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('Source data reconciliation changed. Rollout not enabled; inspect backup.');
  const report = { at: new Date().toISOString(), before, after, backup: path.relative(process.cwd(), dump), marketplaceEnabled: process.env.MARKETPLACE_ENABLED === 'true', profiles: await db.landlordProfile.count(), drafts: await db.roomListing.count({ where: { status: 'DRAFT' } }) };
  fs.writeFileSync(path.join(directory, 'reconciliation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
