$ErrorActionPreference = 'Stop'
$EnvFile = Join-Path $PSScriptRoot 'backend/.env'
$ComposeFile = Join-Path $PSScriptRoot 'backend/compose.yaml'

$deleteData = (Read-Host 'Xóa toàn bộ volume dữ liệu MySQL, Prometheus và Grafana? [y/N]').Trim() -match '^(y|yes|c|có)$'
$deleteEnv = (Read-Host 'Xóa file backend/.env chứa cấu hình và API key? [y/N]').Trim() -match '^(y|yes|c|có)$'

try {
  $composeEnv = if (Test-Path -LiteralPath $EnvFile) { $EnvFile } else { "$EnvFile.example" }
  $composeArgs = @('compose', '--env-file', $composeEnv, '-f', $ComposeFile, '--profile', 'ngrok', 'down')
  if ($deleteData) { $composeArgs += '-v' }

  & docker @composeArgs
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose down thất bại (mã $LASTEXITCODE)." }

  Write-Host 'Đã dừng hệ thống Docker.' -ForegroundColor Green
  if ($deleteEnv -and (Test-Path -LiteralPath $EnvFile)) {
    Remove-Item -LiteralPath $EnvFile
    Write-Host 'Đã xóa backend/.env.' -ForegroundColor Green
  }
} catch {
  Write-Host "[ERROR] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
