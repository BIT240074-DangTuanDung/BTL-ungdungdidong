const { spawn, spawnSync } = require('node:child_process');
const { appendFileSync, closeSync, existsSync, openSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const API_REVISION = 'host-property-registration-v1';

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

function stopOutdatedTroHomeApi() {
  if (process.platform !== 'win32') return false;
  const ps = String.raw`
    $listeners = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
    $stopped = $false
    foreach ($listener in $listeners) {
      $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
      if ($process.Name -eq 'node.exe' -and $process.CommandLine -match 'tsx.*src[\\/]server\.ts') {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
        $stopped = $true
      }
    }
    if ($stopped) { 'stopped' } else { 'not-managed' }
  `;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {encoding: 'utf8', windowsHide: true});
  return result.status === 0 && result.stdout.includes('stopped');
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
    if (!stopOutdatedTroHomeApi()) {
      throw new Error('Đang có backend phiên bản cũ trên cổng 3001. Hãy dừng tiến trình TroHome cũ rồi chạy lại npm start.');
    }
    await delay(700);
  }
  const cwd = path.resolve('backend');
  const logFile = path.join(cwd, '.dev-api.log');
  console.log('Đang khởi động máy chủ ThuêTrọ…');
  const migration = spawnSync(process.execPath, [path.join(cwd, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd, encoding: 'utf8', windowsHide: true,
  });
  const migrationOutput = [migration.stdout, migration.stderr].filter(Boolean).join('\n');
  if (migrationOutput) appendFileSync(logFile, `\n[${new Date().toISOString()}] Migration\n${migrationOutput}\n`);
  if (migration.error || migration.status !== 0) {
    const detail = String(migration.error?.message ?? migrationOutput ?? 'Không rõ nguyên nhân.')
      .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@/\s]+@/gi, '$1[REDACTED]@');
    throw new Error(`Không áp dụng được migration cho Backend: ${detail}`);
  }
  const childArgs = ['node_modules/tsx/dist/cli.mjs', 'watch', 'src/server.ts'];
  let child;
  if (foreground) {
    child = spawn(process.execPath, childArgs, {cwd, windowsHide: true, stdio: 'inherit'});
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => { process.exitCode = code ?? 1; resolve(); });
    });
    return;
  }
  const logHandle = openSync(logFile, 'a');
  child = spawn(process.execPath, childArgs, {cwd, detached: true, windowsHide: true, stdio: ['ignore', logHandle, logHandle]});
  closeSync(logHandle);
  let spawnError;
  child.on('error', error => { spawnError = error; });
  child.unref();
  for (let i = 0; i < 30; i++) {
    await delay(500);
    if (await healthy()) return;
    if (child.exitCode !== null || spawnError) break;
  }
  const logTail = existsSync(logFile) ? readFileSync(logFile, 'utf8').slice(-3000).replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@/\s]+@/gi, '$1[REDACTED]@').trim() : '';
  throw new Error(`Máy chủ chưa sẵn sàng.${spawnError ? ` ${spawnError.message}` : ''}${logTail ? `\n${logTail}` : '\nKiểm tra PostgreSQL và backend/.env.'}`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
