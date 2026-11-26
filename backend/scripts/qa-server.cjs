const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const express = require('express');
const { parse } = require('dotenv');
const { Prisma, PrismaClient } = require('@prisma/client');

function testDatabaseUrl() {
  const testEnv = existsSync('.env.test') ? parse(readFileSync('.env.test')).DATABASE_URL : undefined;
  const explicit = process.env.TEST_DATABASE_URL || testEnv;
  const url = new URL(explicit || parse(readFileSync('.env')).DATABASE_URL);
  if (!explicit) url.pathname = '/trohome_test';
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol), 'Expected a PostgreSQL URL.');
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'QA PostgreSQL must be local.');
  assert.equal(url.pathname, '/trohome_test', 'QA requires trohome_test.');
  assert.equal(url.searchParams.get('schema') || 'public', 'public', 'QA requires the public schema.');
  // Use only the local endpoint and credentials. Ignore connection overrides.
  url.search = '?schema=public';
  url.hash = '';
  return url;
}

async function checkDatabase(db, campaignsRequired) {
  await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [identity] = await tx.$queryRaw`
      SELECT current_database() AS database, current_schema() AS schema`;
    assert.deepEqual(identity, { database: 'trohome_test', schema: 'public' });
    const columns = await tx.$queryRaw`
      SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`;
    const available = new Set(columns.map(row => row.table_name + '.' + row.column_name));
    const missing = [];
    for (const model of Prisma.dmmf.datamodel.models) {
      if (!campaignsRequired && ['Campaign', 'PromotionApplication', 'InvoicePromotion'].includes(model.name)) continue;
      for (const field of model.fields.filter(item => item.kind !== 'object')) {
        const column = (model.dbName || model.name) + '.' + (field.dbName || field.name);
        if (!available.has(column)) missing.push(column);
      }
    }
    if (missing.length) throw new Error('QA schema missing: ' + missing.join(', '));
  });
}

async function main() {
  const [host, portArg, cache, buildId, metroOrigin, writeMode] = process.argv.slice(2);
  assert.ok(cache && /^[a-f0-9]{64}$/.test(buildId), 'Start QA through scripts/qa.cjs.');
  const port = Number(portArg);
  assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== 3001);
  const url = testDatabaseUrl();
  if (process.env.ACCOUNT_DELETION_ENABLED === 'true') {
    assert.equal(url.hostname + ':' + url.port, '127.0.0.1:55432', 'Use isolated PostgreSQL for account deletion.');
    assert.equal(writeMode, 'write');
  }
  process.env.NODE_ENV = 'test';
  process.env.MARKETPLACE_ENABLED = 'true';
  process.env.SESSION_TTL_SECONDS = '3600';
  process.env.JWT_SECRET = randomBytes(48).toString('base64url');
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_FROM_EMAIL;

  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    const { campaignBillingEnabled } = require(path.join(cache, 'backend', 'services', 'campaigns.js'));
    await checkDatabase(db, campaignBillingEnabled());
    const { createApp } = require(path.join(cache, 'backend', 'app.js'));
    const { JwtSessions } = require(path.join(cache, 'backend', 'services', 'jwt-sessions.js'));
    const origin = 'http://' + host + ':' + port;
    const web = express();
    web.disable('x-powered-by');
    web.use('/qa-admin', express.static(path.join(cache, 'admin')));
    web.use('/api', (_req, res, next) => {
      res.setHeader('X-TroHome-QA-Build', buildId);
      next();
    });
    if (writeMode !== 'write') {
      web.use('/api', (req, res, next) => {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        res.status(405).json({ error: {
          code: 'QA_READ_ONLY', message: 'Phiên QA chỉ đọc. Khởi động với --allow-writes để thử thao tác ghi trên trohome_test.',
        } });
      });
    }
    web.use(createApp(db, {
      origins: [origin, metroOrigin],
      release: { environment: 'qa', build: buildId },
      sessions: new JwtSessions(db, process.env.JWT_SECRET),
      mediaDirectory: path.resolve(cache, '..', 'media'),
    }));
    const server = web.listen(port, host);
    const stop = () => { server.close(); server.closeAllConnections(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await new Promise((resolve, reject) => {
      server.once('listening', () => console.log('QA API', origin, 'trohome_test.public', writeMode));
      server.once('error', reject);
      server.once('close', resolve);
    });
  } finally {
    await db.$disconnect();
  }
}

void main().catch(error => {
  // Environment files and driver errors may contain credentials.
  if (error?.message?.startsWith('QA schema missing: ')) console.error(error.message);
  else console.error('QA startup failed:', error?.errorCode || error?.code || error?.name || 'unknown error');
  process.exitCode = 1;
});
