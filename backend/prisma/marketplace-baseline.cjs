// Preserve the source database and verify its dump in a fresh isolated database.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
process.loadEnvFile(path.resolve('.env'));
const source = new URL(process.env.DATABASE_URL);
if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1'].includes(source.hostname) || source.pathname !== '/trohome_db') throw Error('Only local trohome_db is supported.');
const pgBin = process.env.PG_BIN || 'C:/Program Files/PostgreSQL/15/bin';
const env = { ...process.env, PGHOST: source.hostname, PGPORT: source.port || '5432', PGUSER: decodeURIComponent(source.username), PGPASSWORD: decodeURIComponent(source.password) };
function pg(tool, args, database = 'trohome_db') {
  const result = spawnSync(path.join(pgBin, tool + (process.platform === 'win32' ? '.exe' : '')), args, { env: { ...env, PGDATABASE: database }, encoding: 'utf8' });
  if (result.status !== 0) throw Error(tool + ' failed; credentials and server output withheld. Source database was not modified.');
  return result.stdout.trim();
}
function query(sql, database) { return pg('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], database); }
try {
  const stamp = Date.now();
  const directory = path.resolve('backups', 'marketplace-' + stamp);
  fs.mkdirSync(directory, { recursive: true });
  const dump = path.join(directory, 'database.dump');
  pg('pg_dump', ['-Fc', '-f', dump]);
  pg('pg_restore', ['--list', dump]);
  const restoreDb = 'trohome_restore_' + stamp;
  query('CREATE DATABASE ' + restoreDb, 'postgres');
  pg('pg_restore', ['--exit-on-error', '--no-owner', '--no-privileges', '-d', restoreDb, dump], restoreDb);
  const tables = JSON.parse(query("SELECT coalesce(json_agg(tablename ORDER BY tablename),'[]') FROM pg_tables WHERE schemaname='public'", restoreDb));
  const counts = {};
  for (const table of tables) {
    const quoted = '"' + table.replaceAll('"', '""') + '"';
    counts[table] = Number(query('SELECT count(*) FROM public.' + quoted, restoreDb));
  }
  const migrations = JSON.parse(query("SELECT coalesce(json_agg(migration_name ORDER BY migration_name),'[]') FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL", restoreDb));
  const finance = JSON.parse(query(`SELECT json_build_object('rent', coalesce(sum(rent),0)::text, 'other', coalesce(sum(other),0)::text, 'invoices', count(*), 'paidInvoices', count(*) FILTER (WHERE status='paid')) FROM "Invoice"`, restoreDb));
  const uploads = path.resolve(process.env.MEDIA_DIRECTORY || 'uploads');
  if (fs.existsSync(uploads)) fs.cpSync(uploads, path.join(directory, 'uploads'), { recursive: true, errorOnExist: true });
  const result = { createdAt: new Date().toISOString(), restoreDatabase: restoreDb, dump: path.relative(process.cwd(), dump), counts, migrations, finance, restoredSuccessfully: true, mediaCopied: fs.existsSync(uploads) };
  fs.writeFileSync(path.join(directory, 'baseline.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(result, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
