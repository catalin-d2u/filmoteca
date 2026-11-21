<#
.SYNOPSIS
  Builds the LG webOS app (.ipk) with the official webOS CLI and optionally installs it on a TV in Developer Mode.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\tools\windows\Build-WebOS.ps1
  powershell -ExecutionPolicy Bypass -File .\tools\windows\Build-WebOS.ps1 -Install -Device tv-oled
#>
param([switch]$Install, [string]$Device = '')
$ErrorActionPreference = 'Stop'
$Root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$Out = Join-Path $Root 'dist'; $Stage = Join-Path $Out 'stage'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js LTS is required: winget install OpenJS.NodeJS.LTS' }
if (-not (Get-Command ares-package -ErrorAction SilentlyContinue)) {
  Write-Host 'Installing the official webOS CLI (@webos-tools/cli)...' -ForegroundColor Cyan
  npm install -g @webos-tools/cli
}
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory -Force -Path $Stage, $Out | Out-Null
Copy-Item -Recurse (Join-Path $Root 'webos\app') (Join-Path $Stage 'app')
New-Item -ItemType Directory -Force (Join-Path $Stage 'app\core') | Out-Null
Copy-Item (Join-Path $Root 'core\src\*.js') (Join-Path $Stage 'app\core')
Remove-Item (Join-Path $Stage 'app\core\index.js')
Copy-Item -Recurse (Join-Path $Root 'webos\service') (Join-Path $Stage 'service')
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $Stage 'service\test'), (Join-Path $Stage 'service\node_modules')
New-Item -ItemType Directory -Force (Join-Path $Stage 'service\core') | Out-Null
Copy-Item (Join-Path $Root 'core\src\*.js') (Join-Path $Stage 'service\core')
Push-Location (Join-Path $Stage 'service'); npm install --omit=dev --no-audit --no-fund --no-package-lock | Out-Null; Pop-Location
ares-package (Join-Path $Stage 'app') (Join-Path $Stage 'service') -o $Out
$ipk = Get-ChildItem $Out -Filter '*.ipk' | Sort-Object LastWriteTime | Select-Object -Last 1
Write-Host "Built: $($ipk.FullName)" -ForegroundColor Green
if ($Install) {
  if (-not $Device) { ares-setup-device --list; $Device = Read-Host 'Device name to install on' }
  ares-install --device $Device $ipk.FullName
  ares-launch --device $Device com.household.player
}
