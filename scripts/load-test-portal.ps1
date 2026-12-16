# Portal load test (build plan M7.3): the portal's production build (`next build` + `next start`)
# in front of a disposable load-test API, with k6 (in Docker) loading full pages as staff do.
#   npm run load:portal                       # 1,000 users, 3-minute hold after a 2-minute ramp
#   $env:LOAD_USERS=200; npm run load:portal  # fewer users
# Needs Docker. Uses ports 8190 (API) and 3190 (portal), a throwaway PostgreSQL container and the
# build folder front-end/.next/load; nothing else is touched.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$users = if ($env:LOAD_USERS) { [int]$env:LOAD_USERS } else { 1000 }
$hold = if ($env:LOAD_HOLD) { $env:LOAD_HOLD } else { "3m" }
$log = Join-Path $root "backend/load/.api.log"
$portalLog = Join-Path $root "backend/load/.portal.log"
$front = Join-Path $root "front-end"

function Stop-Tree($proc) {
  if ($proc) { taskkill /PID $proc.Id /T /F 2>$null | Out-Null }
}
function Stop-Port($port) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { taskkill /PID $_.OwningProcess /T /F 2>$null | Out-Null }
}

$env:NEXT_DIST_DIR = ".next/load"
$env:NEXT_TELEMETRY_DISABLED = "1"
# NODE_OPTIONS (for example a heap cap like production's) is meant for the running portal only:
# the build's type check and the load-test API must not inherit it (a 384 MB cap made the build
# run out of memory). It is put back just for `next start` below.
$portalNodeOptions = $env:NODE_OPTIONS
Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue
if ($env:LOAD_SKIP_BUILD -and (Test-Path (Join-Path $front ".next/load/BUILD_ID"))) {
  Write-Host "Reusing the portal build in front-end/.next/load."
} else {
  Write-Host "Building the portal (production)..."
  Push-Location $front
  try { npx next build; if ($LASTEXITCODE -ne 0) { throw "next build failed" } } finally { Pop-Location }
}

$env:LOAD_USERS = "$users"
$env:E2E_API_PORT = "8190"
$env:E2E_PORTAL_ORIGIN = "http://localhost:3190"
$api = $null
$portal = $null
try {
  $api = Start-Process -FilePath "npm.cmd" -ArgumentList "run", "e2e:api", "-w", "backend" -WorkingDirectory $root `
    -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -WindowStyle Hidden
  for ($i = 0; $i -lt 300; $i++) {
    if ((Test-Path "$log.err") -and (Select-String -Path "$log.err" -Pattern "e2e API on :8190" -Quiet)) { break }
    if ($api.HasExited) { throw "The load-test API stopped; see $log.err" }
    Start-Sleep -Seconds 2
  }

  $env:NODE_ENV = "production"
  $env:API_INTERNAL_URL = "http://localhost:8190/v1"
  $env:PORTAL_ORIGIN = "http://localhost:3190"
  # 65 s keep-alive, as the production image sets (KEEP_ALIVE_TIMEOUT in front-end/Dockerfile).
  if ($portalNodeOptions) { $env:NODE_OPTIONS = $portalNodeOptions }
  $portal = Start-Process -FilePath "npx.cmd" -ArgumentList "next", "start", "--port", "3190", "--keepAliveTimeout", "65000" -WorkingDirectory $front `
    -RedirectStandardOutput $portalLog -RedirectStandardError "$portalLog.err" -PassThru -WindowStyle Hidden
  Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue
  for ($i = 0; $i -lt 60; $i++) {
    try { Invoke-WebRequest "http://localhost:3190/login" -UseBasicParsing -TimeoutSec 5 | Out-Null; break } catch { Start-Sleep -Seconds 1 }
  }
  Write-Host "Portal and API ready with $users accounts. Ramp 2m, hold $hold."
  docker run --rm -i -v "$(Join-Path $root 'backend/load'):/load" -e HOLD=$hold grafana/k6 run --summary-export /load/.portal-summary.json /load/portal.k6.js
  exit $LASTEXITCODE
} finally {
  Stop-Tree $portal
  Stop-Tree $api
  Stop-Port 3190
  Stop-Port 8190
  docker rm -f hope-e2e-postgres 2>$null | Out-Null
}
