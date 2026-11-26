param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string] $BuildId,
  [string] $LogDirectory,
  [switch] $AddressOnly
)
$ErrorActionPreference = 'Stop'

function Select-TroHomeWifiAddress($adapters, $addresses) {
  $indices = @($adapters | Where-Object {
    $_.Status -eq 'Up' -and [string]$_.NdisPhysicalMedium -match '802\.11|Wireless LAN|^(1|9)$'
  } | Select-Object -ExpandProperty ifIndex)
  $matches = @($addresses | Where-Object {
    $_.InterfaceIndex -in $indices -and $_.AddressState -eq 'Preferred' -and !$_.SkipAsSource -and
      $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)'
  } | Select-Object -ExpandProperty IPAddress -Unique)
  if ($matches.Count -ne 1) { throw 'Cần đúng một IPv4 Wi-Fi đang hoạt động của máy này.' }
  return $matches[0]
}

$wifi = Select-TroHomeWifiAddress @(Get-NetAdapter -Physical) @(Get-NetIPAddress -AddressFamily IPv4)
if ($AddressOnly) { return $wifi }
if (!(Test-Path -LiteralPath $LogDirectory -PathType Container)) { throw 'Chưa có thư mục lưu log Metro.' }
if (Get-NetTCPConnection -State Listen -LocalPort 8137 -ErrorAction SilentlyContinue) { throw 'Metro 8137 đang được sử dụng.' }

$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$expo = Join-Path $workspace 'node_modules/expo/bin/cli'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$variables = @{
  EXPO_NO_DOTENV = '1'
  EXPO_NO_DEV_MENU = '1'
  EXPO_OFFLINE = '1'
  CI = '1'
  NODE_ENV = 'development'
  EXPO_PUBLIC_TROHOME_ENVIRONMENT = 'main'
  EXPO_PUBLIC_TROHOME_BUILD = $BuildId
  EXPO_PUBLIC_MARKETPLACE_ENABLED = 'true'
  EXPO_PUBLIC_API_URL = "http://${wifi}:3001/api"
  REACT_NATIVE_PACKAGER_HOSTNAME = $wifi
}
$remove = @((Get-ChildItem Env:).Name | Where-Object {
  $_ -match '^(EXPO_PUBLIC_|DATABASE_URL$|TEST_DATABASE_URL$|JWT_SECRET$|REQUEST_REPLAY_|RESEND_|PGPASSWORD$|NODE_PATH$|EXPO_PACKAGER_PROXY_URL$|EXPO_NO_CLIENT_ENV_VARS$)'
})
$saved = @{}
foreach ($name in @($variables.Keys) + $remove) {
  if (!$saved.ContainsKey($name)) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
}
try {
  foreach ($name in $remove) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
  foreach ($item in $variables.GetEnumerator()) { [Environment]::SetEnvironmentVariable($item.Key, $item.Value, 'Process') }
  Start-Process -FilePath $node -ArgumentList @(('"{0}"' -f $expo), 'start', '--go', '--lan', '--port', '8137', '--max-workers', '2', '--clear') `
    -WorkingDirectory $workspace -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $LogDirectory 'metro.log') -RedirectStandardError (Join-Path $LogDirectory 'metro.error.log')
} finally {
  foreach ($item in $saved.GetEnumerator()) { [Environment]::SetEnvironmentVariable($item.Key, $item.Value, 'Process') }
}
