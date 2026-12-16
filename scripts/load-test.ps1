# API load test (build plan M7.3): a disposable API with LOAD_USERS accounts and seed data, the
# administrators' live notification streams held open, and k6 (in Docker) playing the staff.
#   npm run load:api                       # 1,000 users, 3-minute hold after a 2-minute ramp
#   $env:LOAD_USERS=200; npm run load:api  # fewer users
# Needs Docker. Uses port 8190 and a throwaway PostgreSQL container; nothing else is touched.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$users = if ($env:LOAD_USERS) { [int]$env:LOAD_USERS } else { 1000 }
$hold = if ($env:LOAD_HOLD) { $env:LOAD_HOLD } else { "3m" }
$log = Join-Path $root "backend/load/.api.log"

$env:LOAD_USERS = "$users"
$env:E2E_API_PORT = "8190"
$env:E2E_PORTAL_ORIGIN = "http://localhost:3190"
$api = Start-Process -FilePath "npm.cmd" -ArgumentList "run", "e2e:api", "-w", "backend" -WorkingDirectory $root `
  -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -WindowStyle Hidden
try {
  for ($i = 0; $i -lt 300; $i++) {
    if ((Test-Path "$log.err") -and (Select-String -Path "$log.err" -Pattern "e2e API on :8190" -Quiet)) { break }
    if ($api.HasExited) { throw "The load-test API stopped; see $log.err" }
    Start-Sleep -Seconds 2
  }
  Write-Host "API ready with $users accounts. Ramp 2m, hold $hold."
  $seconds = 120 + [int]([regex]::Match($hold, "\d+").Value) * 60 + 15
  $streams = Start-Process -FilePath "node" -ArgumentList "load/streams.mjs", "$seconds" -WorkingDirectory (Join-Path $root "backend") -PassThru -NoNewWindow
  docker run --rm -i -v "$(Join-Path $root 'backend/load'):/load" -e HOLD=$hold grafana/k6 run --summary-export /load/.summary.json /load/api.k6.js
  $k6 = $LASTEXITCODE
  $streams.WaitForExit()
  exit $k6
} finally {
  # Stop the whole process tree (npm -> cmd -> tsx -> node): stopping only the direct children
  # orphans the API, which keeps listening on :8190 and holds this script's output open.
  taskkill /PID $api.Id /T /F 2>$null | Out-Null
  Get-NetTCPConnection -LocalPort 8190 -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { taskkill /PID $_.OwningProcess /T /F 2>$null | Out-Null }
  docker rm -f hope-e2e-postgres 2>$null | Out-Null
}
