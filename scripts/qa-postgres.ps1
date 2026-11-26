[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [ValidateSet('Start', 'Stop', 'Migrate', 'Verify', 'Test', 'TestReferral', 'TestContractTerms', 'CreateAdmin', 'Serve', 'Check')]
  [string]$Action,
  [string]$LanHost = '127.0.0.1',
  [ValidateRange(1024, 65535)][int]$ApiPort = 41894,
  [ValidateRange(1024, 65535)][int]$MetroPort = 8094,
  [switch]$AllowWrites,
  [switch]$AllowAccountDeletion,
  [switch]$NoWatch
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$backendRoot = Join-Path $repoRoot 'backend'
$pgBin = Join-Path $env:ProgramFiles 'PostgreSQL/15/bin'
$qaRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TroHome-qa-postgres-55432'
$dataPath = Join-Path $qaRoot 'data'
$credentialPath = Join-Path $qaRoot 'credential.dpapi'
$logPath = Join-Path $qaRoot 'postgres.log'
$qaPort = 55432
$qaUser = 'trohome_qa'
$qaDb = 'trohome_test'

function Invoke-PostgresTool([string]$Tool, [string[]]$ToolArgs) {
  & (Join-Path $pgBin "$Tool.exe") @ToolArgs
  if ($LASTEXITCODE -ne 0) { throw "$Tool failed (exit $LASTEXITCODE)." }
}

function Assert-LocalDirectories {
  foreach ($path in @($qaRoot, $dataPath, $credentialPath, $logPath)) {
    if (Test-Path -LiteralPath $path) {
      $entry = Get-Item -LiteralPath $path -Force
      if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "QA path is a reparse point: $path" }
    }
  }
}

function Read-ClusterId {
  $control = Invoke-PostgresTool 'pg_controldata' @($dataPath)
  $match = [regex]::Match(($control -join "`n"), '(?m)^Database system identifier:\s+(\d+)\s*$')
  if (!$match.Success) { throw 'Cannot identify the isolated cluster from its local data directory.' }
  return $match.Groups[1].Value
}

function Invoke-QaSql([string]$Database, [string]$Sql) {
  $env:PGPASSWORD = $qaPassword
  try {
    Invoke-PostgresTool 'psql' @('-X', '-w', '-h', '127.0.0.1', '-p', "$qaPort", '-U', $qaUser,
      '-d', $Database, '-v', 'ON_ERROR_STOP=1', '-tA', '-c', $Sql)
  } finally { Remove-Item -LiteralPath 'Env:PGPASSWORD' -ErrorAction SilentlyContinue }
}

function Assert-QaTarget([string]$Database, [string]$ClusterId) {
  $identity = (Invoke-QaSql $Database @'
SELECT json_build_object('database', current_database(), 'schema', current_schema(),
  'address', host(inet_server_addr()), 'port', inet_server_port(),
  'directory', current_setting('data_directory'), 'cluster', (pg_control_system()).system_identifier::text);
'@) | ConvertFrom-Json
  if ($identity.database -ne $Database -or $identity.schema -ne 'public' -or
      $identity.address -ne '127.0.0.1' -or $identity.port -ne $qaPort -or
      $identity.cluster -cne $ClusterId -or
      [IO.Path]::GetFullPath($identity.directory) -ne [IO.Path]::GetFullPath($dataPath)) {
    throw 'Unexpected PostgreSQL identity. Aborting.'
  }
}

function Assert-AvailablePort {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $qaPort)
  $listener.ExclusiveAddressUse = $true
  try { $listener.Start() }
  catch { throw "Port $qaPort is occupied. The script will not use another port." }
  finally { $listener.Stop() }
}

function Initialize-QaCluster {
  Assert-AvailablePort
  if ((Test-Path -LiteralPath $dataPath) -or (Test-Path -LiteralPath $credentialPath)) {
    throw 'An incomplete QA directory already exists. Review it before proceeding.'
  }
  New-Item -ItemType Directory -Path $qaRoot -Force | Out-Null
  Assert-LocalDirectories
  $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
  $protected = ConvertFrom-SecureString (ConvertTo-SecureString $password -AsPlainText -Force)
  $pwFile = Join-Path $qaRoot ('initdb-' + [Guid]::NewGuid().ToString('N') + '.tmp')
  try {
    [IO.File]::WriteAllText($pwFile, $password)
    Invoke-PostgresTool 'initdb' @('-D', $dataPath, '-U', $qaUser, '--auth=scram-sha-256',
      '--encoding=UTF8', '--locale=C', "--pwfile=$pwFile")
    [IO.File]::WriteAllText($credentialPath, $protected)
  } finally {
    Remove-Item -LiteralPath $pwFile -ErrorAction SilentlyContinue
  }
}

function Invoke-Node([string[]]$NodeArgs) {
  & node @NodeArgs
  if ($LASTEXITCODE -ne 0) { throw "QA command failed (exit $LASTEXITCODE)." }
}

if ($ApiPort -in @(3001, 5432, $qaPort) -or $MetroPort -in @(3001, 5432, $qaPort) -or $ApiPort -eq $MetroPort) {
  throw 'Choose separate QA ports for API and Metro.'
}
if ($AllowWrites -and $Action -ne 'Serve') { throw 'AllowWrites applies only to Serve.' }
if ($AllowAccountDeletion -and !$AllowWrites) { throw 'AllowAccountDeletion requires Serve with AllowWrites.' }
if ($NoWatch -and $Action -ne 'Serve') { throw 'NoWatch applies only to Serve.' }
Assert-LocalDirectories

$scopedVars = @('PGPASSWORD', 'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGSERVICE', 'PGSERVICEFILE',
  'PGOPTIONS', 'PGPASSFILE', 'PGSSLMODE', 'LC_MESSAGES', 'DATABASE_URL', 'TEST_DATABASE_URL', 'CAMPAIGN_MODE', 'REFERRAL_MODE',
  'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'CI', 'EXPO_OFFLINE', 'CONTRACT_TERMS_MODE', 'ACCOUNT_DELETION_ENABLED')
$previousEnv = @{}
foreach ($envName in $scopedVars) {
  $previousEnv[$envName] = [Environment]::GetEnvironmentVariable($envName, 'Process')
  Remove-Item -LiteralPath "Env:$envName" -ErrorAction SilentlyContinue
}
try {
  $env:LC_MESSAGES = 'C'
  $env:PGSSLMODE = 'disable'
  $env:PGHOST = '127.0.0.1'
  $env:PGHOSTADDR = '127.0.0.1'
  $env:PGPORT = "$qaPort"
  if ($Action -eq 'Start' -and !(Test-Path -LiteralPath (Join-Path $dataPath 'PG_VERSION'))) {
    Initialize-QaCluster
  }
  if (!(Test-Path -LiteralPath (Join-Path $dataPath 'PG_VERSION')) -or !(Test-Path -LiteralPath $credentialPath)) {
    throw 'Isolated QA is not initialized. Run Start first.'
  }
  $clusterId = Read-ClusterId
  & (Join-Path $pgBin 'pg_ctl.exe') status -D $dataPath *> $null
  $running = $LASTEXITCODE -eq 0
  if ($Action -eq 'Start' -and !$running) {
    Assert-AvailablePort
    Invoke-PostgresTool 'pg_ctl' @('start', '-D', $dataPath, '-l', $logPath, '-w', '-t', '30',
      '-o', "-h 127.0.0.1 -p $qaPort")
    $running = $true
  }
  if (!$running) { throw 'The isolated cluster is stopped. Run Start first.' }
  $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($credentialPath))
  $qaPassword = [Net.NetworkCredential]::new('', $secure).Password
  Assert-QaTarget 'postgres' $clusterId
  if ($Action -eq 'Stop') {
    Invoke-PostgresTool 'pg_ctl' @('stop', '-D', $dataPath, '-w', '-m', 'fast')
    return
  }
  if ($Action -eq 'Start' -and (Invoke-QaSql 'postgres' "SELECT count(*) FROM pg_database WHERE datname = 'trohome_test';") -eq '0') {
    Invoke-QaSql 'postgres' 'CREATE DATABASE "trohome_test" TEMPLATE template0;'
  }
  Assert-QaTarget $qaDb $clusterId
  Write-Host "PASS isolated PostgreSQL 127.0.0.1:$qaPort/$qaDb.public, cluster $clusterId"
  Write-Host "QA data directory: $dataPath"

  $env:TEST_DATABASE_URL = "postgresql://${qaUser}:${qaPassword}@127.0.0.1:${qaPort}/${qaDb}?schema=public"
  $env:DATABASE_URL = $env:TEST_DATABASE_URL
  $env:CAMPAIGN_MODE = 'enabled'
  $env:REFERRAL_MODE = 'enabled'
  $env:CONTRACT_TERMS_MODE = 'enabled'
  $verifier = Join-Path $backendRoot 'scripts/verify-campaign-qa.cjs'
  if ($Action -in @('Migrate', 'Verify', 'Test', 'TestReferral', 'TestContractTerms', 'CreateAdmin', 'Serve', 'Check')) {
    Push-Location -LiteralPath $backendRoot
    try {
      if ($Action -eq 'Migrate') {
        Invoke-Node @($verifier, 'before-migration')
        Assert-QaTarget $qaDb $clusterId
        Invoke-Node @('node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma')
      }
      Invoke-Node @($verifier, 'after-migration')
      if ($Action -eq 'Test') {
        Assert-QaTarget $qaDb $clusterId
        Invoke-Node @('node_modules/tsx/dist/cli.mjs', 'tests/campaigns.integration.ts')
      }
      if ($Action -eq 'TestReferral') {
        Assert-QaTarget $qaDb $clusterId
        Invoke-Node @('node_modules/tsx/dist/cli.mjs', 'tests/referrals.integration.ts')
      }
      if ($Action -eq 'TestContractTerms') {
        Assert-QaTarget $qaDb $clusterId
        Invoke-Node @('node_modules/tsx/dist/cli.mjs', 'tests/contract-terms.integration.ts')
      }
      if ($Action -eq 'CreateAdmin') {
        $env:ADMIN_USERNAME = Read-Host 'QA Admin username'
        $adminPassword = Read-Host 'QA Admin password' -AsSecureString
        $env:ADMIN_PASSWORD = [Net.NetworkCredential]::new('', $adminPassword).Password
        Assert-QaTarget $qaDb $clusterId
        Invoke-Node @('node_modules/tsx/dist/cli.mjs', 'prisma/create-admin.ts')
      }
    } finally { Pop-Location }
  }
  if ($Action -in @('Serve','Check')) {
    Push-Location -LiteralPath $repoRoot
    try {
      $runnerArgs = @('scripts/qa.cjs', '--host', $LanHost, '--api-port', "$ApiPort", '--metro-port', "$MetroPort",
        '--metro-workers', '2')
      if ($Action -eq 'Check' -or $NoWatch) {
        $env:CI = '1'
        $env:EXPO_OFFLINE = '1'
      }
      if ($Action -eq 'Check') { $runnerArgs += '--check-only' }
      if ($AllowWrites) { $runnerArgs += '--allow-writes' }
      Assert-QaTarget $qaDb $clusterId
      if ($AllowAccountDeletion) { $env:ACCOUNT_DELETION_ENABLED = 'true' }
      Invoke-Node $runnerArgs
    } finally { Pop-Location }
  }
} finally {
  foreach ($envName in $scopedVars) {
    if ($null -eq $previousEnv[$envName]) {
      Remove-Item -LiteralPath "Env:$envName" -ErrorAction SilentlyContinue
    } else {
      [Environment]::SetEnvironmentVariable($envName, $previousEnv[$envName], 'Process')
    }
  }
}
