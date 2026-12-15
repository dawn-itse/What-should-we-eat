[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [ValidatePattern('^[a-z0-9][a-z0-9_-]*$')]
  [string]$ProjectName = 'angiday'
)

$ErrorActionPreference = 'Stop'
$composeFile = Join-Path $PSScriptRoot 'backend/compose.yaml'
$composeArgs = @('compose', '-p', $ProjectName, '-f', $composeFile)

if ($PSCmdlet.ShouldProcess($ProjectName, 'Delete the MySQL volume and start the app with seed data')) {
  & docker @composeArgs config --quiet
  if ($LASTEXITCODE -ne 0) { throw 'Docker Compose config failed.' }

  $mysqlVolume = & docker volume ls --quiet --filter "label=com.docker.compose.project=$ProjectName" --filter 'label=com.docker.compose.volume=mysql-data'
  if ($LASTEXITCODE -ne 0) { throw 'Could not locate the Compose MySQL volume.' }
  if ($mysqlVolume -and (@($mysqlVolume).Count -ne 1 -or $mysqlVolume -ne "${ProjectName}_mysql-data")) {
    throw 'Unexpected MySQL volume name.'
  }

  & docker @composeArgs down
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop the Compose project.' }
  if ($mysqlVolume) {
    & docker volume rm $mysqlVolume
    if ($LASTEXITCODE -ne 0) { throw 'Could not remove the MySQL volume.' }
  }

  & docker @composeArgs up -d --build --wait gateway
  if ($LASTEXITCODE -ne 0) { throw 'Could not initialize and start the Compose project.' }
}
