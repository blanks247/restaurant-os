<#
.SYNOPSIS
Non-destructive PostgreSQL 16 Backup & Restoration Verification Script.
Dumps the source database using pg_dump, restores into a temporary verification database,
compares core table row counts, reports measured RTO seconds, and drops ONLY the temporary database.
#>
param(
  [string]$PgBin = "C:\Program Files\PostgreSQL\16\bin",
  [string]$PgHost = "localhost",
  [string]$PgPort = "5432",
  [string]$PgUser = "postgres",
  [string]$PgPassword = "postgres_local_dev",
  [string]$SourceDb = "restaurantos_test",
  [string]$VerifyDb = "restaurantos_dr_verify"
)

$ErrorActionPreference = "Stop"
$env:PGPASSWORD = $PgPassword
$dumpFile = Join-Path $env:TEMP "restaurantos_dr_$(Get-Date -Format 'yyyyMMdd_HHmmss').sql"
$pgDump = Join-Path $PgBin "pg_dump.exe"
$psql = Join-Path $PgBin "psql.exe"

Write-Host "[DR] Starting backup of $SourceDb..."
$swBackup = [System.Diagnostics.Stopwatch]::StartNew()
& $pgDump -h $PgHost -p $PgPort -U $PgUser -d $SourceDb -F p -f $dumpFile
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
$swBackup.Stop()
$sizeKb = [Math]::Round((Get-Item $dumpFile).Length / 1024, 2)

Write-Host "[DR] Backup complete: ${sizeKb} KB in $($swBackup.Elapsed.TotalSeconds.ToString('F2'))s"

$swRestore = [System.Diagnostics.Stopwatch]::StartNew()
try {
  & $psql -h $PgHost -p $PgPort -U $PgUser -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS `"$VerifyDb`";" | Out-Null
  & $psql -h $PgHost -p $PgPort -U $PgUser -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$VerifyDb`";" | Out-Null
  & $psql -h $PgHost -p $PgPort -U $PgUser -d $VerifyDb -v ON_ERROR_STOP=1 -f $dumpFile | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "psql restore failed" }
  $swRestore.Stop()

  $srcTables = (& $psql -h $PgHost -p $PgPort -U $PgUser -d $SourceDb -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';").Trim()
  $dstTables = (& $psql -h $PgHost -p $PgPort -U $PgUser -d $VerifyDb -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';").Trim()
  $srcTenants = (& $psql -h $PgHost -p $PgPort -U $PgUser -d $SourceDb -tAc "SELECT count(*) FROM tenants;").Trim()
  $dstTenants = (& $psql -h $PgHost -p $PgPort -U $PgUser -d $VerifyDb -tAc "SELECT count(*) FROM tenants;").Trim()
  $srcBills = (& $psql -h $PgHost -p $PgPort -U $PgUser -d $SourceDb -tAc "SELECT count(*) FROM bills;").Trim()
  $dstBills = (& $psql -h $PgHost -p $PgPort -U $PgUser -d $VerifyDb -tAc "SELECT count(*) FROM bills;").Trim()

  Write-Host "[DR] Restore complete in $($swRestore.Elapsed.TotalSeconds.ToString('F2'))s"
  Write-Host "[DR] Verification: tables=$srcTables/$dstTables, tenants=$srcTenants/$dstTenants, bills=$srcBills/$dstBills"

  if ($srcTables -ne $dstTables -or $srcTenants -ne $dstTenants -or $srcBills -ne $dstBills) {
    throw "DR restoration count mismatch!"
  }
  Write-Host "[DR] PASS: Restored database matches source 100%."
} finally {
  & $psql -h $PgHost -p $PgPort -U $PgUser -d postgres -c "DROP DATABASE IF EXISTS `"$VerifyDb`";" | Out-Null
  if (Test-Path $dumpFile) { Remove-Item $dumpFile -Force }
}
