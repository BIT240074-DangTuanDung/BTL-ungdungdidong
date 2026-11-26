# Windows PowerShell 5.1 / PowerShell 7. Run from any directory.
[CmdletBinding()]
param(
    [switch]$Interactive,
    [guid]$OtherTenantContractId,
    [guid]$EndedContractId,
    [guid]$PrivateImageId
)

$ErrorActionPreference = 'Stop'
$backend = Join-Path (Split-Path $PSScriptRoot) 'backend'
$results = [Collections.Generic.List[object]]::new()
function Record($item, $state, $detail) {
    $results.Add([pscustomobject]@{ Check = $item; Result = $state; Detail = $detail })
}

Add-Type -AssemblyName System.Net.Http
$handler = [Net.Http.HttpClientHandler]::new()
$handler.AllowAutoRedirect = $false
$handler.UseProxy = $false
$handler.UseCookies = $false
$client = [Net.Http.HttpClient]::new($handler)
$client.BaseAddress = [uri]'http://127.0.0.1:3001/'
$client.Timeout = [TimeSpan]::FromSeconds(5)

function Read-Api($path, [Security.SecureString]$token, [switch]$Json) {
    $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Get, $path)
    $response = $null
    try {
        if ($token -and $token.Length) {
            $plain = [Net.NetworkCredential]::new('', $token).Password
            $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $plain)
            $plain = $null
        }
        $response = $client.SendAsync($request, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        $data = $null
        if ($Json -and [int]$response.StatusCode -eq 200) {
            $data = ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json).data
        }
        return [pscustomobject]@{ Code = [int]$response.StatusCode; Data = $data
            Mime = $response.Content.Headers.ContentType.MediaType
            Rate = $response.Headers.Contains('RateLimit') }
    } catch {
        return [pscustomobject]@{ Code = 0; Data = $null; Mime = ''; Rate = $false }
    } finally {
        if ($response) { $response.Dispose() }
        $request.Dispose()
    }
}
function Expect($name, $actual, $expected, [switch]$Authenticated) {
    if (!$actual -or $actual -eq 429 -or ($Authenticated -and $actual -eq 401)) {
        Record $name BLOCKED "No usable response (HTTP $actual; 0 = unavailable)."
    } elseif ($actual -eq $expected) {
        Record $name PASS "HTTP $actual"
    } else { Record $name FAIL "Expected $expected, received $actual." }
}

# Compare the listener's TCP client endpoints with PostgreSQL's own session view.
# The probe's separate Prisma connection alone cannot identify the running API.
$probe = @'
const { PrismaClient } = require('@prisma/client');
const dotenv = require('dotenv');
dotenv.config({ quiet: true });
const db = new PrismaClient();
async function check() {
  const url = new URL(process.env.DATABASE_URL);
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return 'BLOCKED';
  const peers = JSON.parse(Buffer.from(process.argv[2], 'base64').toString());
  return db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [identity] = await tx.$queryRawUnsafe('SELECT current_database() AS db, inet_server_port() AS port');
    const sessions = await tx.$queryRawUnsafe("SELECT datname, host(client_addr) AS addr, client_port FROM pg_stat_activity WHERE client_addr IN ('127.0.0.1'::inet, '::1'::inet)");
    const sockets = peers.filter(p => p.remote === identity.port);
    if (!sockets.length) return 'BLOCKED';
    const matched = sockets.map(p => sessions.find(s => s.addr === p.addr && s.client_port === p.port));
    if (matched.some(s => s && s.datname !== 'trohome_db')) return 'FAIL';
    if (matched.some(s => !s) || identity.db !== 'trohome_db') return 'BLOCKED';
    if (process.argv[3] === 'image') {
      const [roomId, tenantId, imageId] = process.argv.slice(4);
      const day = new Date(); day.setUTCHours(0,0,0,0);
      const room = await tx.room.findFirst({where:{
        id: roomId, images:{has:'/api/media/'+imageId+'.jpg'},
        listings:{none:{status:'PUBLISHED',images:{has:'/api/media/'+imageId+'.jpg'}}},
        contracts:{none:{tenantId, active:true, startDate:{lte:day}, OR:[{endDate:null},{endDate:{gt:day}}]}}
      },select:{id:true}});
      return room ? 'PASS' : 'BLOCKED';
    }
    return 'PASS';
  });
}
check().then(console.log).catch(()=>console.log('BLOCKED')).finally(()=>db.$disconnect());
'@
function Database-Probe([string[]]$extra) {
    Push-Location -LiteralPath $backend
    try {
        $processIds = @(Get-NetTCPConnection -State Listen -LocalPort 3001 |
            Where-Object LocalAddress -in '127.0.0.1','0.0.0.0','::','::ffff:127.0.0.1' |
            Select-Object -ExpandProperty OwningProcess -Unique)
        if ($processIds.Count -ne 1 -or (Get-Process -Id $processIds[0]).ProcessName -ne 'node') { return 'BLOCKED' }
        $peers = @(Get-NetTCPConnection -State Established -OwningProcess $processIds[0] |
            Where-Object RemoteAddress -in '127.0.0.1','::1','::ffff:127.0.0.1' |
            ForEach-Object {
                @{ addr = $_.LocalAddress -replace '^::ffff:', ''; port = [int]$_.LocalPort; remote = [int]$_.RemotePort }
            })
        # Base64 avoids native argument quoting differences on Windows PowerShell 5.1.
        $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $peers -Compress)))
        $value = @($probe | node - $encoded @extra 2>$null)
        if ($LASTEXITCODE -eq 0 -and $value.Count -eq 1 -and $value[0] -in 'PASS','FAIL') { return $value[0] }
        return 'BLOCKED'
    } catch { return 'BLOCKED' } finally { Pop-Location }
}

$hostToken = $null
$tenantToken = $null
try {
    $health = Read-Api 'api/health' -Json
    Expect 'Health' $health.Code 200
    $dbStatus = Database-Probe
    Record 'Running API database' $dbStatus $(if ($dbStatus -eq 'PASS') { 'Listener PID and PostgreSQL sessions match trohome_db.' }
        elseif ($dbStatus -eq 'FAIL') { 'Listener has a connection to another database on this instance.' }
        else { 'Could not correlate the API listener with trohome_db.' })
    Expect 'Guest /auth/me' (Read-Api 'api/auth/me').Code 401
    if ($health.Code -eq 200) {
        Record 'Local rate-limit header' $(if ($health.Rate) {'PASS'} else {'FAIL'}) 'Checked RateLimit on GET /api/health.'
    } else { Record 'Local rate-limit header' BLOCKED 'Health unavailable.' }
    $appSource = Get-Content -LiteralPath (Join-Path $backend 'src/app.ts') -Raw
    $authSource = Get-Content -LiteralPath (Join-Path $backend 'src/routes/auth.ts') -Raw
    $limits = $appSource -match 'limit:\s*300\b' -and $authSource -match 'limit:\s*20\b'
    Record 'Rate limits in source' $(if ($limits) {'PASS'} else {'BLOCKED'}) 'Expected global 300 and auth 20; no burst requests sent.'
    $proxy = if ($appSource -match 'trust proxy') { 'Review explicit trust proxy configuration.' } else { 'No explicit trust proxy in app.ts; clients may share the proxy limit.' }
    Record 'Tunnel client IP / per-client limits' BLOCKED $proxy

    $ready = $Interactive -and $dbStatus -eq 'PASS' -and $health.Data.apiRevision -eq 'api-only-v2' -and $health.Data.database -eq 'connected'
    if ($ready) {
        $hostToken = Read-Host 'Approved host access token (Enter to skip)' -AsSecureString
        $tenantToken = Read-Host 'Approved tenant access token (Enter to skip)' -AsSecureString
    }
    $accounts = @{}
    foreach ($role in 'host','tenant') {
        $token = if ($role -eq 'host') { $hostToken } else { $tenantToken }
        if ($token -and $token.Length) {
            $me = Read-Api 'api/auth/me' $token -Json
            if ($me.Code -eq 200 -and $me.Data.role -eq $role) { $accounts[$role] = $me.Data }
        }
        if ($accounts[$role]) {
            Expect "$role denied admin" (Read-Api 'api/admin/users' $token).Code 403 -Authenticated
        } else { Record "$role denied admin" BLOCKED 'Need verified runtime and an approved session of the matching role.' }
    }
    $pair = $accounts.host -and $accounts.tenant.tenantId
    if ($pair -and $OtherTenantContractId) {
        $path = "api/contracts/$OtherTenantContractId"
        $control = Read-Api $path $hostToken -Json
        if ($control.Code -eq 200 -and $control.Data.id -eq $OtherTenantContractId.ToString() -and $control.Data.tenantId -and $control.Data.tenantId -ne $accounts.tenant.tenantId) {
            Expect 'Other tenant private contract' (Read-Api $path $tenantToken).Code 404 -Authenticated
        } else { Record 'Other tenant private contract' BLOCKED 'Contract ownership control was not satisfied.' }
    } else { Record 'Other tenant private contract' BLOCKED 'Need both approved sessions and an approved other-tenant contract ID.' }

    $imageChecked = $false
    if ($pair -and $EndedContractId -and $PrivateImageId) {
        $ended = Read-Api "api/contracts/$EndedContractId" $hostToken -Json
        if ($ended.Code -eq 200 -and $ended.Data.id -eq $EndedContractId.ToString() -and $ended.Data.active -eq $false -and $ended.Data.tenantId -eq $accounts.tenant.tenantId) {
            $fixture = Database-Probe @('image', $ended.Data.roomId, $ended.Data.tenantId, $PrivateImageId.ToString())
            if ($fixture -eq 'PASS') {
                $path = "api/media/$PrivateImageId.jpg"
                $owner = Read-Api $path $hostToken
                $guest = Read-Api $path
                if ($guest.Code -eq 200) {
                    Record 'Ended contract private image' FAIL 'The designated private fixture is accessible anonymously.'
                    $imageChecked = $true
                } elseif ($owner.Code -eq 200 -and $owner.Mime -eq 'image/jpeg' -and $guest.Code -eq 401) {
                    Expect 'Ended contract private image' (Read-Api $path $tenantToken).Code 404 -Authenticated
                    $imageChecked = $true
                }
            }
        }
    }
    if (!$imageChecked) { Record 'Ended contract private image' BLOCKED 'Need verified ended contract, matching private image, owner access and no other current contract.' }
} finally {
    if ($hostToken) { $hostToken.Dispose() }
    if ($tenantToken) { $tenantToken.Dispose() }
    $client.Dispose()
}
$results | Format-Table -AutoSize -Wrap
if ($results.Result -contains 'FAIL') { exit 1 }
if ($results.Result -contains 'BLOCKED') { exit 2 }
exit 0
