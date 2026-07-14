param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFile,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$file = Resolve-Path $BackupFile
if (-not $Force) {
  $answer = Read-Host 'Restore will replace current application data. Type RESTORE to continue'
  if ($answer -ne 'RESTORE') { Write-Output 'Restore cancelled.'; exit 1 }
}
Push-Location $root
try {
  docker compose cp $file postgres:/tmp/anime-agent.dump
  if ($LASTEXITCODE -ne 0) { throw 'docker compose cp failed' }
  docker compose exec -T postgres pg_restore -U anime_agent -d anime_agent --clean --if-exists --no-owner /tmp/anime-agent.dump
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed' }
  docker compose exec -T postgres rm -f /tmp/anime-agent.dump
  Write-Output 'Restore completed.'
} finally {
  Pop-Location
}