# Refreshes sql/darts-dump.sql (git-ignored) from the live database.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'sql\darts-dump.sql'
cmd /c "ssh dartscorator ""mysqldump --single-transaction --routines --triggers -udart -pdart darts"" > ""$out"""
if ($LASTEXITCODE) { throw 'Dump failed' }
Write-Host "Wrote $out"
