const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const API_REVISION = 'api-only-v2';

async function healthData() {
  try {
    const res = await fetch('http://127.0.0.1:3001/api/health', {signal: AbortSignal.timeout(1500)});
    return res.ok ? (await res.json()).data : null;
  } catch {
    return null;
  }
}

async function healthy() {
  const data = await healthData();
  return data?.database === 'connected' && data?.apiRevision === API_REVISION;
}

async function main() {
  const foreground = process.argv.includes('--foreground');
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  if (!foreground && process.env.EXPO_PUBLIC_API_URL !== 'local') return;
  if (await healthy()) {
    if (foreground) console.log('Backend hiện tại đã sẵn sàng trên cổng 3001; không khởi động bản trùng.');
    return;
  }
  const prior = await healthData();
  if (prior?.database === 'connected' && prior?.apiRevision !== API_REVISION) {
    throw new Error('Đang có backend phiên bản cũ trên cổng 3001. Hãy dừng tiến trình TroHome cũ rồi chạy lại npm start.');
  }
  if (!foreground) {
    throw new Error('Backend chua san sang tai cong 3001. Kiem tra tac vu TroHome Backend roi chay lai npm start.');
  }
  const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'watch', 'src/server.ts'], {
    cwd: path.resolve('backend'), windowsHide: true, stdio: 'inherit',
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => { process.exitCode = code ?? 1; resolve(); });
  });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
