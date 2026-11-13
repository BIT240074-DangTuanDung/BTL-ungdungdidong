const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
process.loadEnvFile(path.resolve('.env'));
const source = new URL(process.env.DATABASE_URL);
const target = process.argv[2];
if (!target || !/^trohome_restore_\d+$/.test(target) || !['localhost','127.0.0.1'].includes(source.hostname)) throw Error('Use an isolated restored database name.');
const baselinePath = path.resolve('backups', 'marketplace-' + target.replace('trohome_restore_', ''), 'baseline.json');
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
if (!baseline.restoredSuccessfully || baseline.restoreDatabase !== target) throw Error('Verified baseline required.');
source.pathname = '/' + target;
const result = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: source.toString() }, encoding: 'utf8' });
if (result.status !== 0) { console.error('Migration failed on isolated copy; source untouched.'); process.exitCode = 1; }
else console.log('Migrations applied on isolated restored database: ' + target);
