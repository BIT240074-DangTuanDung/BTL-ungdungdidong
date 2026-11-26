/* global __dirname */
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');

test('normal launchers exclude migration and worker entry points', () => {
  const backend = JSON.parse(read('backend/package.json')).scripts;
  const root = JSON.parse(read('package.json')).scripts;
  assert.equal(backend.dev, 'tsx watch src/server.ts');
  assert.equal(backend.start, 'node dist/server.js');
  assert.equal(backend['db:migrate:deploy'], 'prisma migrate deploy');
  assert.equal(backend['jobs:run'], 'node dist/worker.js');
  assert.equal(root.prestart, 'node scripts/ensure-local-api.cjs');
  assert.equal(root.start, 'expo start');
  assert.equal(root['dev:api'], 'node scripts/ensure-local-api.cjs --foreground');
  for (const [scripts, names] of [[backend, ['dev', 'start']], [root, ['dev:api', 'start']]]) {
    for (const name of names) {
      if (scripts !== root || name !== 'start') assert.equal(scripts['pre' + name], undefined);
      assert.equal(scripts['post' + name], undefined);
    }
  }
  const launcher = read('scripts/ensure-local-api.cjs');
  assert.doesNotMatch(launcher, /prisma|migrate|worker|jobs:run/i);
  assert.match(launcher, /'watch', 'src\/server\.ts'/);
  assert.doesNotMatch(read('backend/src/server.ts'), /setInterval|worker|closeExpiredContracts|processOverdueInvoices|roomListing/);
  const revision = /const API_REVISION = '([^']+)'/.exec(launcher)[1];
  assert.ok(read('backend/src/app.ts').includes(JSON.stringify(revision)));
});

// Run the worker entry point with fake Prisma, services, signals and clock.
// The second tick requests shutdown so the test never sleeps or opens a socket.
const worker = ts.transpileModule(read('backend/src/worker.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

async function simulate(env) {
  const calls = [];
  const proc = Object.assign(new EventEmitter(), { env });
  let ticks = 0;
  const modules = {
    'node:timers/promises': { setTimeout: async ms => {
      assert.equal(ms, 60_000);
      if (++ticks === 2) proc.emit('SIGTERM');
    } },
    './config/env': { readConfig: () => calls.push('config') },
    './config/prisma': { prisma: {
      $connect: async () => calls.push('connect'),
      $disconnect: async () => calls.push('disconnect'),
      roomListing: { updateMany: async () => calls.push('listing') },
    } },
    './services/invoice-overdue': { processOverdueInvoices: async () => calls.push('invoice') },
  };
  vm.runInNewContext(worker, {
    exports: {}, require: id => { assert.ok(Object.hasOwn(modules, id)); return modules[id]; },
    process: proc, AbortController, console: { log() {}, error() {} },
  });
  await new Promise(resolve => setImmediate(resolve));
  return { calls, status: proc.exitCode ?? 0 };
}

test('empty selection and test environment never connect', async () => {
  for (const env of [{}, { NODE_ENV: 'production' }, { NODE_ENV: 'test', SCHEDULED_JOBS: 'invoice-overdue' }]) {
    assert.deepEqual(await simulate(env), { calls: [], status: 0 });
  }
});

test('unknown selection fails before connecting or dispatching any job', async () => {
  assert.deepEqual(await simulate({ SCHEDULED_JOBS: 'invoice-overdue,typo' }), { calls: [], status: 1 });
});

test('automatic contract closing is unavailable to the worker', async () => {
  assert.deepEqual(await simulate({ SCHEDULED_JOBS: 'contract-expiry' }), { calls: [], status: 1 });
});

test('worker dispatches only selected jobs and respects marketplace configuration', async () => {
  assert.deepEqual(await simulate({ SCHEDULED_JOBS: 'invoice-overdue, listing-expiry' }), {
    calls: ['config', 'connect', 'invoice', 'disconnect'], status: 0,
  });
  assert.deepEqual(await simulate({ SCHEDULED_JOBS: 'invoice-overdue,listing-expiry,invoice-overdue', MARKETPLACE_ENABLED: 'true' }), {
    calls: ['config', 'connect', 'invoice', 'listing', 'disconnect'], status: 0,
  });
});
