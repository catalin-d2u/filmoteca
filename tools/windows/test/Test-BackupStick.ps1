# Runs Backup-Stick.ps1 against a real SMB share on this Windows machine (CI: windows-latest, as administrator).
# Usage: powershell -ExecutionPolicy Bypass -File tools\windows\test\Test-BackupStick.ps1   (also under pwsh)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$script = Join-Path $PSScriptRoot '..\Backup-Stick.ps1'
$tag = 'ps' + $PSVersionTable.PSVersion.Major
$base = "C:\hhtest-$tag"; $data = "$base\share"; $hp = "$data\HouseholdPlayer"; $bk = "$base\backup"
$shareName = "hhusb$tag"
$fails = 0
function Check($ok, $what) { if ($ok) { Write-Host "  ok   $what" -ForegroundColor Green } else { Write-Host "  FAIL $what" -ForegroundColor Red; $script:fails++ } }
function Put($rel, $text) { $p = Join-Path $hp $rel; New-Item -ItemType Directory -Force (Split-Path -Parent $p) | Out-Null; [IO.File]::WriteAllText($p, $text, (New-Object Text.UTF8Encoding($false))) }
function Entries($zip) { $z = [IO.Compression.ZipFile]::OpenRead($zip); try { return @($z.Entries | ForEach-Object { $_.FullName }) } finally { $z.Dispose() } }
function Zips { @(Get-ChildItem -LiteralPath $bk -Filter 'Filmoteca-*.zip' -File -ErrorAction SilentlyContinue | Sort-Object Name) }

# ---------- fixture: a stick with app data, a probe leftover and pictures ----------
if (Test-Path $base) { Remove-Item -Recurse -Force $base }
Put 'v1/profiles/p_ana~000001764000000-0001-lgb3.json' '{"name":"Ana Ștefănescu","sum":"x"}'
Put 'v1/profiles/p_dan~000001764000001-0000-ip17pm.json' '{"name":"Dan"}'
Put 'v1/progress-p_ana/f1_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa~000001764000002-0000-lgb3.json' '{"pos":1200}'
Put 'v1/prefs/p_ana~000001764000003-0000-lgb3.json' '{"sub":"ro"}'
Put 'v1/probe/probe-win-XYZ~1.json' '{"stage":"created"}'
Put 'diagnostics/lgb3-2026-11-29.txt' "raport`r`nîncercare"
Put 'tmdb-key' 'not-a-real-key'
New-Item -ItemType Directory -Force "$hp\art" | Out-Null
$rnd = New-Object byte[] 300000; (New-Object Random 7).NextBytes($rnd); [IO.File]::WriteAllBytes("$hp\art\cover1.jpg", $rnd)
(Get-Item -LiteralPath "$hp\diagnostics\lgb3-2026-11-29.txt").LastWriteTime = [datetime]'1975-01-01'   # router clock not set yet
New-Item -ItemType Directory -Force "$data\Seriale" | Out-Null; [IO.File]::WriteAllText("$data\Seriale\film.mkv", 'video')
$expected = @('v1/profiles/p_ana~000001764000000-0001-lgb3.json', 'v1/profiles/p_dan~000001764000001-0000-ip17pm.json',
  'v1/progress-p_ana/f1_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa~000001764000002-0000-lgb3.json',
  'v1/prefs/p_ana~000001764000003-0000-lgb3.json', 'diagnostics/lgb3-2026-11-29.txt', 'tmdb-key', 'art/cover1.jpg') | Sort-Object

# ---------- SMB share with a separate account, as on the router with Secure Sharing ----------
$pw = 'Hh-' + [guid]::NewGuid().ToString('N').Substring(0, 12) + '!a1'
$user = "hhbk$tag"
cmd /c "net user $user /delete >nul 2>&1" 
& net user $user $pw /add /y | Out-Null
if ($LASTEXITCODE -ne 0) { throw "net user /add failed" }
Get-SmbShare -Name $shareName -ErrorAction SilentlyContinue | Remove-SmbShare -Force
New-SmbShare -Name $shareName -Path $data -FullAccess 'Everyone' | Out-Null
& icacls $data /grant "Everyone:(OI)(CI)F" /T /Q | Out-Null
$unc = "\\localhost\$shareName\HouseholdPlayer"   # fixture changes go through the share, so the SMB client cache sees them
$cred = New-Object System.Management.Automation.PSCredential("$env:COMPUTERNAME\$user", (ConvertTo-SecureString $pw -AsPlainText -Force))

try {
  Write-Host "== $tag : wrong password (before any good session to that host) ==" -ForegroundColor Cyan
  $bad = New-Object System.Management.Automation.PSCredential("$env:COMPUTERNAME\$user", (ConvertTo-SecureString 'wrong-password-1' -AsPlainText -Force))
  & $script -Share "\\127.0.0.1\$shareName" -Destinatie $bk -Credential $bad
  Check ($LASTEXITCODE -eq 1 -and (Zips).Count -eq 0) 'wrong password -> exit 1, no zip'
  & $script -Share "\\10.255.255.1\$shareName" -Destinatie $bk -Credential $bad
  Check ($LASTEXITCODE -eq 1) 'router not answering -> exit 1'

  Write-Host "== $tag : backup through the share (current Windows login) ==" -ForegroundColor Cyan
  & $script -Share "\\localhost\$shareName" -Destinatie $bk -Pastreaza 2
  Check ($LASTEXITCODE -eq 0) 'exit code 0'
  $z = Zips; Check ($z.Count -eq 1) 'one zip'
  $names = Entries $z[0].FullName | Sort-Object
  Check ((Compare-Object $expected $names) -eq $null) "zip holds the app data only, no probe, no videos ($($names -join ', '))"
  $zz = [IO.Compression.ZipFile]::OpenRead($z[0].FullName)
  try {
    $r = New-Object IO.StreamReader($zz.GetEntry('v1/profiles/p_ana~000001764000000-0001-lgb3.json').Open(), [Text.Encoding]::UTF8); $t = $r.ReadToEnd(); $r.Dispose()
    Check ($t -eq '{"name":"Ana Ștefănescu","sum":"x"}') 'Romanian text intact'
    $ms = New-Object IO.MemoryStream; $s = $zz.GetEntry('art/cover1.jpg').Open(); $s.CopyTo($ms); $s.Dispose()
    Check ([Convert]::ToBase64String($ms.ToArray()) -eq [Convert]::ToBase64String($rnd)) 'binary picture intact'
  } finally { $zz.Dispose() }
  Check (@(Get-ChildItem $bk -Filter '*.partial').Count -eq 0) 'no .partial left'

  Write-Host "== $tag : backup with an account (New-PSDrive -Credential), without pictures ==" -ForegroundColor Cyan
  Start-Sleep -Milliseconds 1100
  & $script -Share "\\127.0.0.1\$shareName\" -Destinatie $bk -Pastreaza 2 -Credential $cred -FaraPoze
  Check ($LASTEXITCODE -eq 0) 'exit code 0'
  $z = Zips; Check ($z.Count -eq 2) 'two zips'
  $names = Entries $z[-1].FullName
  Check (-not ($names -contains 'art/cover1.jpg') -and $names.Count -eq 6) '-FaraPoze leaves pictures out'

  Write-Host "== $tag : rotation keeps the newest 2 ==" -ForegroundColor Cyan
  $first = (Zips)[0].Name
  [IO.File]::WriteAllText("$bk\altceva.zip", 'not ours')
  Start-Sleep -Milliseconds 1100
  & $script -Share "\\localhost\$shareName" -Destinatie $bk -Pastreaza 2
  Check ($LASTEXITCODE -eq 0) 'exit code 0'
  $z = Zips
  Check ($z.Count -eq 2 -and -not ($z.Name -contains $first)) 'oldest zip removed, two left'
  Check (Test-Path "$bk\altceva.zip") 'other files in the folder untouched'

  Write-Host "== $tag : restore puts back only what is missing ==" -ForegroundColor Cyan
  Remove-Item -LiteralPath "$unc\v1\profiles\p_dan~000001764000001-0000-ip17pm.json"
  Remove-Item -LiteralPath "$unc\v1\progress-p_ana" -Recurse
  Put 'v1/prefs/p_ana~000001764000003-0000-lgb3.json' '{"sub":"en","changed":"on the stick"}'
  Put 'v1/prefs/p_ana~000001764000009-0000-lgb3.json' '{"sub":"newer"}'
  & $script -Share "\\localhost\$shareName" -Destinatie $bk -Restaureaza ultimul
  Check ($LASTEXITCODE -eq 0) 'exit code 0'
  Check (Test-Path "$hp\v1\profiles\p_dan~000001764000001-0000-ip17pm.json") 'deleted profile back'
  Check (Test-Path "$hp\v1\progress-p_ana\f1_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa~000001764000002-0000-lgb3.json") 'deleted folder back'
  Check ([IO.File]::ReadAllText("$hp\v1\prefs\p_ana~000001764000003-0000-lgb3.json") -match 'on the stick') 'existing file not overwritten'
  Check (Test-Path "$hp\v1\prefs\p_ana~000001764000009-0000-lgb3.json") 'newer file kept'

  Write-Host "== $tag : restore with an account ==" -ForegroundColor Cyan
  Remove-Item -LiteralPath "\\127.0.0.1\$shareName\HouseholdPlayer\tmdb-key"   # through the same server name the restore uses
  & $script -Share "\\127.0.0.1\$shareName" -Destinatie $bk -Restaureaza ((Zips)[-1].FullName) -Credential $cred
  Check ($LASTEXITCODE -eq 0 -and (Test-Path "$hp\tmdb-key")) 'file back through the account'

  Write-Host "== $tag : restore refuses entries that climb out of HouseholdPlayer ==" -ForegroundColor Cyan
  $evil = "$base\evil.zip"
  $za = [IO.Compression.ZipFile]::Open($evil, [IO.Compression.ZipArchiveMode]::Create)
  try { foreach ($n in @('../escaped.txt', 'v1/../../escaped2.txt', 'v1/ok~1.json')) { $w = New-Object IO.StreamWriter($za.CreateEntry($n).Open()); $w.Write('x'); $w.Dispose() } } finally { $za.Dispose() }
  & $script -Share "\\localhost\$shareName" -Destinatie $bk -Restaureaza $evil
  Check ($LASTEXITCODE -eq 0) 'exit code 0'
  Check (-not (Test-Path "$data\escaped.txt") -and -not (Test-Path "$data\escaped2.txt") -and (Test-Path "$hp\v1\ok~1.json")) 'escaping entries skipped, normal one restored'

  Write-Host "== $tag : errors ==" -ForegroundColor Cyan
  Rename-Item -LiteralPath $unc 'HP-moved'
  & $script -Share "\\localhost\$shareName" -Destinatie $bk
  Check ($LASTEXITCODE -eq 1) 'missing HouseholdPlayer folder -> exit 1'
  Rename-Item -LiteralPath "\\localhost\$shareName\HP-moved" 'HouseholdPlayer'
  & $script -Share "\\localhost\$shareName" -Destinatie $bk -Restaureaza 'C:\nu-exista.zip'
  Check ($LASTEXITCODE -eq 1) 'missing zip -> exit 1'
} finally {
  Get-SmbShare -Name $shareName -ErrorAction SilentlyContinue | Remove-SmbShare -Force
  & net user $user /delete | Out-Null
}
if ($fails) { Write-Host "$fails check(s) failed" -ForegroundColor Red; exit 1 }
Write-Host "All checks passed ($tag)" -ForegroundColor Green
