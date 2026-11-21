<#
.SYNOPSIS
  Generates the synthetic test clips from tools\test-clips.json with ffmpeg (same matrix as the Linux/CI script).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\tools\windows\Make-TestClips.ps1 -Out 'E:\'           # straight onto the USB stick
  powershell -ExecutionPolicy Bypass -File .\tools\windows\Make-TestClips.ps1 -Out "$env:USERPROFILE\Videos\clips" -Group acceptance
#>
param([Parameter(Mandatory = $true)][string]$Out, [string]$Group = '')
$ErrorActionPreference = 'Stop'
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { throw 'ffmpeg missing: winget install Gyan.FFmpeg  (then open a new PowerShell window)' }
$tools = Resolve-Path (Join-Path $PSScriptRoot '..')
$spec = Get-Content -Raw -Encoding UTF8 (Join-Path $tools 'test-clips.json') | ConvertFrom-Json
$subs = Join-Path $tools 'test-clips\subs'
foreach ($c in $spec.clips) {
  if ($Group -and $c.group -ne $Group) { continue }
  $dst = Join-Path $Out ($c.path -replace '/', '\')
  New-Item -ItemType Directory -Force -Path (Split-Path $dst) | Out-Null
  $ffArgs = @('-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', $c.video, '-f', 'lavfi', '-i', $c.audio)
  $embed = @(); if ($c.embed_subs) { $embed = @($c.embed_subs) }
  foreach ($s in $embed) { $ffArgs += @('-i', (Join-Path $subs $s)) }
  if ($embed.Count -gt 0 -and -not $c.explicitMap) { $ffArgs += @('-map', '0:v', '-map', '1:a'); for ($i = 0; $i -lt $embed.Count; $i++) { $ffArgs += @('-map', [string]($i + 2)) } }
  $ffArgs += @('-t', [string]$c.seconds) + @($c.args) + @($dst)
  & ffmpeg @args
  if ($LASTEXITCODE -eq 0) { Write-Host "ok   $($c.path)" -ForegroundColor Green } else { Write-Host "FAIL $($c.path)" -ForegroundColor Red }
  if ($c.sidecars) { foreach ($p in $c.sidecars.PSObject.Properties) { Copy-Item (Join-Path $subs $p.Value) (Join-Path (Split-Path $dst) $p.Name) -Force } }
}
