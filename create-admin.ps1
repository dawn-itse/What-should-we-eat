$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoRoot

$EnvFile = Join-Path $RepoRoot 'backend\.env'
$ComposeFile = Join-Path $RepoRoot 'backend\compose.yaml'

if (-not (Test-Path $EnvFile)) {
  Write-Host '[ERROR] Không tìm thấy backend/.env.' -ForegroundColor Red
  exit 1
}

[Console]::OutputEncoding = [Text.Encoding]::UTF8
foreach ($line in [IO.File]::ReadAllLines($EnvFile, [Text.Encoding]::UTF8)) {
  $trimmed = $line.Trim()
  if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
  $parts = $trimmed -split '=', 2
  if ($parts.Length -eq 2 -and $parts[0].Trim() -in @('AUTH_ADMIN_EMAIL', 'AUTH_ADMIN_PASSWORD', 'AUTH_ADMIN_NAME')) {
    Set-Item -Path ("Env:" + $parts[0].Trim()) -Value ($parts[1].Trim().Trim('"').Trim("'"))
  }
}

Write-Host "[INFO] Đang tạo tài khoản Admin ($env:AUTH_ADMIN_EMAIL) trong container auth..." -ForegroundColor Cyan
docker compose --env-file $EnvFile -f $ComposeFile exec -e AUTH_ADMIN_EMAIL -e AUTH_ADMIN_PASSWORD -e AUTH_ADMIN_NAME auth node services/auth-service/src/index.js --create-admin
