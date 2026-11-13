const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
process.loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/trohome_db' || process.env.NODE_ENV === 'production') throw Error('Only local development is supported.');
function update(file, settings) {
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const [key, value] of Object.entries(settings)) {
    const expression = new RegExp('^' + key + '=.*$', 'm');
    if (expression.test(text)) text = text.replace(expression, () => key + '=' + value);
    else text += '\n' + key + '=' + value + '\n';
  }
  fs.writeFileSync(file, text);
}
const origins = new Set((process.env.CORS_ORIGINS || 'http://localhost:8081').split(',').map(x => x.trim()).filter(Boolean));
for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://127.0.0.1:8081']) origins.add(origin);
update('.env', { MARKETPLACE_ENABLED: 'true', JWT_SECRET: process.env.JWT_SECRET || randomBytes(48).toString('base64url'), CORS_ORIGINS: [...origins].join(',') });
const mobileEnv = path.resolve('..', '.env.local');
const existing = fs.existsSync(mobileEnv) ? fs.readFileSync(mobileEnv, 'utf8') : '';
const existingApi = /^EXPO_PUBLIC_API_URL=(.+)$/m.exec(existing)?.[1];
update(mobileEnv, { EXPO_PUBLIC_API_URL: existingApi || 'http://localhost:' + (process.env.PORT || '3001') + '/api', EXPO_PUBLIC_MARKETPLACE_ENABLED: 'true', EXPO_PUBLIC_ADMIN_URL: 'http://localhost:5173' });
console.log('Local Marketplace and JWT enabled. Existing database connection and credentials preserved. Restart development servers to load settings.');
