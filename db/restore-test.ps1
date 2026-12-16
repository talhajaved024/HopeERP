<#
.SYNOPSIS
  Restore drill (build plan M8.3): proves that a backup of the HOPE ERP database can actually be
  restored and that the restored data is consistent.

.DESCRIPTION
  1. Takes a logical backup (pg_dump, custom format) of the database named in
     MIGRATION_DATABASE_URL (read from .env — the password is never printed).
  2. Restores it into a throwaway PostgreSQL container.
  3. Compares row counts table by table and runs the money consistency check from
     docs/03-database.md §8 (stored amount_paid must equal the sum of non-reversed payments).
  4. Removes the container and the dump file.

  The source database is only read. Exit code 0 = restore verified.

  In production the backups themselves are pgBackRest / the managed service's point-in-time
  recovery (docs/runbook.md §6); run this same check against a database restored from those.

.EXAMPLE
  pwsh db/restore-test.ps1
#>
param(
  [string]$EnvFile = (Join-Path $PSScriptRoot "..\.env"),
  [string]$PgBin = "C:\Program Files\PostgreSQL\17\bin",
  [string]$Image = "postgres:18"
)
$ErrorActionPreference = "Stop"

$line = Get-Content $EnvFile | Where-Object { $_ -match '^MIGRATION_DATABASE_URL=' } | Select-Object -First 1
if (-not $line) { throw "MIGRATION_DATABASE_URL is not set in $EnvFile" }
$uri = [Uri]($line -replace '^MIGRATION_DATABASE_URL=', '')
$user, $password = $uri.UserInfo -split ':', 2
$database = $uri.AbsolutePath.TrimStart('/')
$sourcePort = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }

$container = "hope-restore-test"
$dump = Join-Path ([IO.Path]::GetTempPath()) "hope-restore-test-$PID.dump"
$counts = @"
SELECT string_agg(t || '=' || n, ', ' ORDER BY t) FROM (
  SELECT c.relname AS t, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM app.%I', c.relname), false, true, '')))[1]::text AS n
  FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
  WHERE s.nspname = 'app' AND c.relkind = 'r') x
"@
$consistency = @"
SELECT count(*) FROM (
  SELECT d.id FROM app.donations d
  LEFT JOIN app.payments p ON p.donation_id = d.id AND NOT p.is_reversed
  GROUP BY d.id HAVING d.amount_paid <> COALESCE(sum(p.amount), 0)) x
"@

try {
  Write-Host "1/4  Backing up '$database' ..."
  $env:PGPASSWORD = $password
  & "$PgBin\pg_dump.exe" -h $uri.Host -p $sourcePort -U $user -d $database --format=custom --no-owner --no-privileges --schema=app --schema=staging --file $dump
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
  $sourceCounts = & "$PgBin\psql.exe" -h $uri.Host -p $sourcePort -U $user -d $database -At -c $counts
  Write-Host ("     dump size: {0:N0} bytes" -f (Get-Item $dump).Length)

  Write-Host "2/4  Restoring into a throwaway $Image container ..."
  docker rm -f $container 2>$null | Out-Null
  docker run -d --name $container -e POSTGRES_PASSWORD=restore -e POSTGRES_DB=restored $Image | Out-Null
  for ($i = 0; $i -lt 60; $i++) {
    docker exec $container pg_isready -U postgres -d restored 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Milliseconds 500
  }
  docker cp $dump "${container}:/tmp/backup.dump" | Out-Null
  # The extensions live in schema public, which the dump (app + staging only) does not carry.
  docker exec $container psql -U postgres -d restored -q -c "CREATE EXTENSION pgcrypto; CREATE EXTENSION pg_trgm; CREATE EXTENSION citext;" | Out-Null
  docker exec $container pg_restore -U postgres -d restored --no-owner --no-privileges --exit-on-error /tmp/backup.dump
  if ($LASTEXITCODE -ne 0) { throw "pg_restore failed" }

  Write-Host "3/4  Comparing row counts ..."
  $restoredCounts = docker exec $container psql -U postgres -d restored -At -c $counts
  if ($sourceCounts -ne $restoredCounts) {
    Write-Host "     source:   $sourceCounts"
    Write-Host "     restored: $restoredCounts"
    throw "Row counts differ between the source and the restored database"
  }
  Write-Host "     identical: $restoredCounts"

  Write-Host "4/4  Money consistency check on the restored database ..."
  $mismatched = docker exec $container psql -U postgres -d restored -At -c $consistency
  if ($mismatched -ne "0") { throw "$mismatched donation(s) have an amount_paid that disagrees with their payments" }
  $triggers = docker exec $container psql -U postgres -d restored -At -c "SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'app' AND NOT t.tgisinternal"
  Write-Host "     0 mismatched donations; $triggers triggers restored"
  Write-Host "RESTORE VERIFIED"
}
finally {
  $env:PGPASSWORD = $null
  docker rm -f $container 2>$null | Out-Null
  Remove-Item $dump -ErrorAction SilentlyContinue
}
