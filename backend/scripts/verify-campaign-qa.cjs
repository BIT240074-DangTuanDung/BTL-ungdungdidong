const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { Prisma, PrismaClient } = require('@prisma/client');

const migrations = path.join(__dirname, '../prisma/migrations');
const campaignMigration = '20261120100000_campaigns_and_first_month_promotions';
const referralMigration = '20261121090000_referral_commissions';
const contractMigration = '20261122100000_contract_versions_and_handover';
const models = new Set(['Campaign', 'PromotionApplication', 'InvoicePromotion',
  'ReferralProgram', 'ReferralCode', 'Referral', 'ReferralPayout', 'ContractVersion',
  'ContractVersionReceipt', 'ContractChangeRequest', 'ContractHandover', 'ContractHandoverConfirmation']);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function migrationFiles() {
  return readdirSync(migrations, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => entry.name).sort().map(name => {
      const bytes = readFileSync(path.join(migrations, name, 'migration.sql'));
      const sql = bytes.toString('utf8').replace(/\r\n/g, '\n');
      return { name, sql, hashes: new Set([hash(bytes), hash(sql), hash(sql.replace(/\n/g, '\r\n'))]) };
    });
}

async function verify() {
  const mode = process.argv[2];
  assert.ok(['before-migration', 'after-migration'].includes(mode), 'Unknown QA verification mode.');
  assert.ok(process.env.TEST_DATABASE_URL, 'An explicit isolated QA connection is required.');
  let url;
  try { url = new URL(process.env.TEST_DATABASE_URL); }
  catch { throw new Error('The isolated QA connection is invalid.'); }
  assert.ok(url.protocol === 'postgresql:' && url.hostname === '127.0.0.1' && url.port === '55432' &&
    url.pathname === '/trohome_test' && url.search === '?schema=public', 'Unexpected QA connection target.');

  const local = migrationFiles();
  const featureMigrations = [campaignMigration, referralMigration, contractMigration];
  assert.ok(featureMigrations.every(name => local.some(file => file.name === name)), 'A feature migration file is missing.');
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const [identity] = await tx.$queryRaw`
        SELECT current_database() AS db, current_schema() AS schema,
          inet_server_port() AS port, host(inet_server_addr()) AS address,
          to_regclass('public._prisma_migrations')::text AS history
      `;
      assert.ok(identity.db === 'trohome_test' && identity.schema === 'public' && identity.port === 55432 &&
        identity.address === '127.0.0.1', 'Unexpected PostgreSQL identity.');
      const tables = await tx.$queryRaw`
        SELECT table_name AS name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      `;
      const history = identity.history ? await tx.$queryRaw`
        SELECT migration_name AS name, checksum,
          finished_at IS NOT NULL AND rolled_back_at IS NULL AS applied
        FROM public._prisma_migrations ORDER BY started_at
      ` : [];
      assert.ok(history.length || !tables.some(table => table.name !== '_prisma_migrations'),
        'Untracked application tables exist. Review the QA cluster before migrating.');
      for (const [index, existing] of history.entries()) {
        assert.ok(existing.applied && existing.name === local[index]?.name && local[index].hashes.has(existing.checksum),
          'Unexpected migration state for ' + existing.name + '.');
      }
      if (mode === 'before-migration') {
        console.log('PASS QA migration preflight. Matched migrations:', history.length);
        return;
      }
      assert.equal(history.length, local.length, 'Some QA migrations are missing.');

      const columns = await tx.$queryRaw`
        SELECT table_name AS name, column_name AS column FROM information_schema.columns WHERE table_schema = 'public'
      `;
      const actual = new Set(columns.map(row => row.name + '.' + row.column));
      const prismaModels = Prisma.dmmf.datamodel.models;
      assert.ok([...models].every(name => prismaModels.some(model => model.name === name)),
        'Prisma Client is missing feature models. Generate it from the current schema.');
      const expected = prismaModels.flatMap(model => model.fields.filter(field => field.kind !== 'object')
        .map(field => (model.dbName || model.name) + '.' + (field.dbName || field.name)));
      assert.deepEqual(expected.filter(column => !actual.has(column)), [], 'Prisma columns missing from QA.');

      const enums = await tx.$queryRaw`
        SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
        FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' GROUP BY t.typname
      `;
      for (const item of Prisma.dmmf.datamodel.enums) {
        const observed = enums.find(row => row.name === (item.dbName || item.name));
        const labels = item.values.map(value => value.dbName || value.name);
        // The legacy admin value was appended in PostgreSQL, while Prisma lists it first.
        if (item.name === 'UserRole') {
          assert.deepEqual(observed?.labels.toSorted(), labels.toSorted(), 'Unexpected UserRole values.');
        } else {
          assert.deepEqual(observed?.labels, labels, 'Unexpected enum ' + item.name);
        }
      }

      const ddl = local.filter(file => featureMigrations.includes(file.name)).map(file => file.sql).join('\n');
      const constraints = await tx.$queryRaw`
        SELECT conname AS name, contype::text AS kind, convalidated AS validated
        FROM pg_constraint WHERE connamespace = 'public'::regnamespace
      `;
      const requiredConstraints = [...ddl.matchAll(/CONSTRAINT "([^"]+)" (PRIMARY KEY|FOREIGN KEY|CHECK)/g)];
      const kindCodes = { 'PRIMARY KEY': 'p', 'FOREIGN KEY': 'f', CHECK: 'c' };
      for (const [, name, kind] of requiredConstraints) {
        assert.ok(constraints.some(item => item.name === name && item.kind === kindCodes[kind] && item.validated),
          'Missing or unvalidated QA constraint ' + name);
      }
      const indexes = await tx.$queryRaw`
        SELECT i.relname AS name, x.indisvalid AS valid, x.indisunique AS unique
        FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
        WHERE i.relnamespace = 'public'::regnamespace
      `;
      const requiredIndexes = [...ddl.matchAll(/CREATE (UNIQUE )?INDEX "([^"]+)"/g)];
      for (const [, unique, name] of requiredIndexes) {
        assert.ok(indexes.some(item => item.name === name && item.valid && item.unique === Boolean(unique)),
          'Missing or invalid QA index ' + name);
      }
      const triggers = await tx.$queryRaw`
        SELECT t.tgname AS name, t.tgenabled::text AS enabled
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
      `;
      const requiredTriggers = new Set(local.flatMap(file => [...file.sql.matchAll(/CREATE TRIGGER "([^"]+)"/g)]
        .map(([, name]) => name)));
      for (const name of requiredTriggers) {
        assert.ok(triggers.some(item => item.name === name && ['O','A'].includes(item.enabled)),
          'Missing or disabled QA trigger ' + name);
      }
      console.log('PASS QA PostgreSQL schema:', JSON.stringify({
        migrations: history.length, models: prismaModels.length, columns: expected.length, enums: enums.length,
        featureForeignKeys: requiredConstraints.filter(row => row[2] === 'FOREIGN KEY').length,
        featurePrimaryKeys: requiredConstraints.filter(row => row[2] === 'PRIMARY KEY').length,
        featureChecks: requiredConstraints.filter(row => row[2] === 'CHECK').length,
        featureIndexes: requiredIndexes.length, enabledTriggers: requiredTriggers.size,
      }));
    });
  } finally {
    await db.$disconnect();
  }
}

void verify().catch(error => {
  // Driver errors may contain the connection string.
  console.error(error instanceof assert.AssertionError ? error.message : error.errorCode || error.code || error.name);
  process.exitCode = 1;
});
