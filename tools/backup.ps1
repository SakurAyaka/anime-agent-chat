param(
  [string]$OutputDirectory = "$(Join-Path $PSScriptRoot '..\backups')"
)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$targetDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
[System.IO.Directory]::CreateDirectory($targetDirectory) | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$file = Join-Path $targetDirectory "anime-agent-$timestamp.dump"
Push-Location $root
try {
  docker compose exec -T postgres pg_dump -U anime_agent -d anime_agent -Fc -f /tmp/anime-agent.dump
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
  docker compose cp postgres:/tmp/anime-agent.dump $file
  if ($LASTEXITCODE -ne 0) { throw 'docker compose cp failed' }
  docker compose exec -T postgres rm -f /tmp/anime-agent.dump
  Write-Output "Backup created: $file"
} finally {
  Pop-Location
}