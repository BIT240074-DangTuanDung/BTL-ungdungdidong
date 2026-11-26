const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { createServer } = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');

const root = path.resolve(__dirname, '..');
const backend = path.join(root, 'backend');
const admin = path.join(root, 'admin-web');
const cacheRoot = path.join(backend, 'node_modules', '.cache', 'trohome-qa');
const children = new Set();
const shutdown = new AbortController();
const stop = () => {
  shutdown.abort();
  for (const child of children) child.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

function parsePort(value) {
  const port = Number(value);
  assert.ok(/^\d+$/.test(value) && port >= 1024 && port <= 65535 && port !== 3001, 'Use a QA port other than 3001.');
  return port;
}

function run(args, cwd, env, stdio = 'inherit') {
  const child = spawn(process.execPath, args, { cwd, env, stdio, signal: shutdown.signal, windowsHide: true });
  children.add(child);
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => {
      children.delete(child);
      if (code === 0 || shutdown.signal.aborted) resolve();
      else reject(new Error(`${path.basename(args[0])} exited with code ${code}.`));
    });
  });
  // Some callers need to wait for readiness before awaiting the exit.
  exited.catch(() => {});
  return exited;
}

function freePort(host, port) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(port, host, () => probe.close(resolve));
  });
}

function backendBuildId(dir) {
  const hash = createHash('sha256');
  for (const file of fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(item => item.isFile()).map(item => path.join(item.parentPath, item.name)).sort()) {
    hash.update(path.relative(dir, file).replaceAll('\\', '/')).update('\0');
    hash.update(createHash('sha256').update(fs.readFileSync(file)).digest());
  }
  return hash.digest('hex');
}

async function waitForHttp(url, exit, { timeout = 60_000, probeTimeout = 2000,
  ready = response => response.ok } = {}) {
  const retry = new AbortController();
  let readyResponse = false;
  try {
    return await Promise.race([exit.then(() => { throw new Error('Service stopped before becoming ready at ' + url); }), (async () => {
      const deadline = performance.now() + timeout;
      let lastResult = 'no response';
      while (!shutdown.signal.aborted && performance.now() < deadline) {
        const budget = Math.min(probeTimeout, Math.max(1, Math.ceil(deadline - performance.now())));
        try {
          const response = await fetch(url, {
            signal: AbortSignal.any([retry.signal, shutdown.signal, AbortSignal.timeout(budget)]),
          });
          if (response.ok && await ready(response)) {
            readyResponse = true;
            return response;
          }
          lastResult = response.ok ? `HTTP ${response.status}, readiness marker missing` : `HTTP ${response.status}`;
          if (!response.bodyUsed) await response.body?.cancel();
        } catch (error) {
          lastResult = error.name === 'TimeoutError' ? 'HTTP request or response body timed out' :
            error.cause?.code ?? error.name;
        }
        const remaining = deadline - performance.now();
        if (remaining > 0) await delay(Math.min(450, remaining), undefined, { signal: retry.signal });
      }
      throw new Error(`QA readiness timed out at ${url} after ${timeout / 1000}s (last probe: ${lastResult}).`);
    })()]);
  } finally {
    if (!readyResponse) retry.abort();
  }
}

async function checkApi(api, exit, buildId) {
  const health = await waitForHttp(api + '/health', exit);
  assert.equal(health.headers.get('x-trohome-qa-build'), buildId);
  const { data } = await health.json();
  assert.equal(data.database, 'connected');
  assert.equal(data.environment, 'qa');
  assert.equal(data.build, buildId);
  const probe = '/v1/public/listings?q=trohome-qa-cursor-smoke&limit=1&sort=price_asc&cursor=';
  const response = await fetch(api + probe, { signal: AbortSignal.timeout(7000) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-trohome-qa-build'), buildId);
  assert.ok(Object.hasOwn((await response.json()).pagination, 'nextCursor'), 'Cursor response must include nextCursor.');
  const invalid = await fetch(api + probe + 'invalid-cursor', { signal: AbortSignal.timeout(7000) });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'INVALID_CURSOR');
}

async function checkAdmin(origin) {
  const index = await fetch(origin + '/qa-admin/', { signal: AbortSignal.timeout(7000) });
  assert.equal(index.status, 200);
  const script = (await index.text()).match(/src="(\/qa-admin\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script, 'Admin Web bundle is missing.');
  const asset = await fetch(origin + script, { signal: AbortSignal.timeout(7000) });
  assert.equal(asset.status, 200);
  const javascript = await asset.text();
  assert.ok(javascript.includes('/auth/admin-login') && /(["'`])\/api\1\.replace\(/.test(javascript), 'Admin Web must use the same-origin /api.');
}

async function checkMobile(metro, api, buildId, exit) {
  // Expo can bind and flush the status headers while its cold file index is still loading.
  const started = performance.now();
  await waitForHttp(metro + '/status', exit, {
    timeout: 180_000, probeTimeout: 15_000,
    ready: async response => (await response.text()).trim() === 'packager-status:running',
  });
  console.log('PASS Metro /status at', metro, 'after', Math.round((performance.now() - started) / 1000) + 's');
  const manifest = await fetch(metro, {
    headers: { 'expo-platform': 'ios', accept: 'application/json' }, signal: AbortSignal.timeout(15000),
  });
  assert.equal(manifest.status, 200);
  const { launchAsset } = await manifest.json();
  const bundleUrl = new URL(launchAsset.url);
  assert.equal(bundleUrl.origin, metro, 'Expo manifest must point to the same Metro host.');
  const response = await fetch(bundleUrl, { signal: AbortSignal.timeout(300_000) });
  assert.equal(response.status, 200);
  const js = await response.text();
  assert.ok(js.includes(api) && js.includes(buildId) && js.includes('/v1/public/listings?cursor='),
    'iOS bundle must use the verified QA release, API and cursor pagination.');
}

async function main() {
  const { values: options } = parseArgs({ options: {
    host: { type: 'string', default: '127.0.0.1' },
    'api-port': { type: 'string', default: '41878' },
    'metro-port': { type: 'string', default: '8084' },
    'metro-workers': { type: 'string' },
    'allow-writes': { type: 'boolean' },
    'check-only': { type: 'boolean' },
  } });
  const host = options.host;
  const localIPv4 = Object.values(os.networkInterfaces()).flat().some(entry => entry?.family === 'IPv4' && entry.address === host);
  assert.ok(host === '127.0.0.1' || (localIPv4 && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)), 'Use loopback or a private IPv4 assigned to this PC.');
  assert.ok(!(options['check-only'] && options['allow-writes']), '--check-only is read-only.');
  const apiPort = parsePort(options['api-port']);
  const metroPort = parsePort(options['metro-port']);
  const metroWorkers = options['metro-workers'];
  assert.ok(!metroWorkers || /^([1-9]|1[0-6])$/.test(metroWorkers), 'Choose 1 to 16 Metro workers.');
  assert.notEqual(apiPort, metroPort);
  await Promise.all([freePort(host, apiPort), freePort(host, metroPort)]);

  const origin = 'http://' + host + ':' + apiPort;
  const api = origin + '/api';
  const metro = 'http://' + host + ':' + metroPort;
  fs.mkdirSync(cacheRoot, { recursive: true });
  const cache = fs.mkdtempSync(path.join(cacheRoot, 'run-'));
  const backendBuild = path.join(cache, 'backend');
  const expoEnv = { ...process.env };
  for (const key of Object.keys(expoEnv)) {
    if (key.startsWith('EXPO_PUBLIC_') || /^(DATABASE_URL|TEST_DATABASE_URL|JWT_SECRET|RESEND_API_KEY|EXPO_PACKAGER_PROXY_URL|EXPO_NO_CLIENT_ENV_VARS)$/i.test(key)) delete expoEnv[key];
  }
  Object.assign(expoEnv, {
    NODE_ENV: 'development', EXPO_NO_DOTENV: '1', EXPO_PUBLIC_API_URL: api,
    EXPO_NO_DEV_MENU: '1', EXPO_PUBLIC_TROHOME_ENVIRONMENT: 'qa',
    EXPO_PUBLIC_MARKETPLACE_ENABLED: 'true', EXPO_PUBLIC_ADMIN_URL: origin + '/qa-admin/',
    REACT_NATIVE_PACKAGER_HOSTNAME: host,
  });

  try {
    await Promise.all([
      run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--outDir', backendBuild], backend, process.env),
      run(['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.config.mjs',
        '--base', '/qa-admin/', '--outDir', path.join(cache, 'admin')], admin, { ...process.env, VITE_API_URL: '/api' }),
    ]);
    const buildId = backendBuildId(backendBuild);
    expoEnv.EXPO_PUBLIC_TROHOME_BUILD = buildId;
    const apiExit = run(['scripts/qa-server.cjs', host, String(apiPort), cache, buildId, metro,
      options['allow-writes'] ? 'write' : 'read-only'], backend, process.env);
    await checkApi(api, apiExit, buildId);
    await checkAdmin(origin);
    console.log('PASS Backend build', buildId);
    console.log('PASS health, Marketplace cursor, Admin Web at', origin + '/qa-admin/');

    const expoArgs = ['node_modules/expo/bin/cli', 'start', host === '127.0.0.1' ? '--localhost' : '--lan',
      '--go', '--port', String(metroPort)];
    if (metroWorkers) expoArgs.push('--max-workers', metroWorkers);
    const expoExit = run(expoArgs, root, expoEnv, ['ignore', 'inherit', 'inherit']);
    await checkMobile(metro, api, buildId, expoExit);
    console.log('PASS iOS bundle uses', api);
    console.log('Metro:', 'exp://' + host + ':' + metroPort);
    if (!options['check-only']) await Promise.race([apiExit, expoExit]);
  } finally {
    stop();
  }
}

void main().catch(error => {
  stop();
  if (error.name !== 'AbortError') {
    console.error(error.message);
    process.exitCode = 1;
  }
});
