<#
.SYNOPSIS
  Ține Sideloadly Daemon pornit pe laptop, ca Filmoteca să se reînnoiască singură pe iPhone și iPad la 7 zile.

.DESCRIPTION
  Cu un Apple ID gratuit, aplicația instalată cu Sideloadly expiră după 7 zile. Sideloadly are deja
  reînnoire automată, făcută de programul lui de fundal, Sideloadly Daemon. Reînnoirea eșuează însă
  pe tăcute dacă daemonul nu rulează (nu a pornit cu Windows, s-a oprit, a fost închis din greșeală).

  Ce face scriptul:
    -Instaleaza (implicit)
      1. Găsește Sideloadly și programul lui de fundal (Sideloadly Daemon).
      2. Se copiază în %LOCALAPPDATA%\Filmoteca\, ca să nu depindă de folderul Descărcări.
      3. Creează în Programatorul de activități (Task Scheduler) sarcina „Filmoteca - reinnoire iOS”,
         care rulează la pornirea sesiunii Windows și apoi la fiecare 30 de minute, ascuns.
      4. Pornește daemonul acum, dacă nu rulează.
    -Verifica   (ce rulează sarcina) pornește daemonul dacă nu rulează și verifică serviciul Apple.
                 Dacă daemonul nu poate fi pornit, afișează o notificare lângă ceas.
    -Stare      arată ce e instalat și ce rulează.
    -Dezinstaleaza  șterge sarcina și folderul %LOCALAPPDATA%\Filmoteca\reinnoire.

  Nu atinge Apple ID-ul, parola sau aplicațiile de pe telefon. Nu are nevoie de drepturi de administrator.

  Ce NU poate face niciun script cu un cont gratuit: limita de 7 zile rămâne. Reînnoirea se face doar
  când laptopul e pornit (nu în somn) și telefonul e văzut de laptop: prin cablu USB sau prin Wi-Fi
  (aceeași rețea, ecranul telefonului aprins, „Sync with this iPhone over Wi-Fi” bifat în iTunes).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Reinnoire-iOS.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Reinnoire-iOS.ps1 -Stare
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Reinnoire-iOS.ps1 -Dezinstaleaza
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Reinnoire-iOS.ps1 -Daemon 'C:\Users\eu\AppData\Local\Sideloadly\sideloadlydaemon.exe'
#>
[CmdletBinding(DefaultParameterSetName = 'Instaleaza')]
param(
  [Parameter(ParameterSetName = 'Instaleaza')][switch]$Instaleaza,
  [Parameter(ParameterSetName = 'Verifica')][switch]$Verifica,
  [Parameter(ParameterSetName = 'Stare')][switch]$Stare,
  [Parameter(ParameterSetName = 'Dezinstaleaza')][switch]$Dezinstaleaza,
  # calea exactă a daemonului, dacă scriptul nu-l găsește singur
  [Parameter(ParameterSetName = 'Instaleaza')][string]$Daemon = '',
  # la câte minute se verifică
  [Parameter(ParameterSetName = 'Instaleaza')][ValidateRange(5, 1440)][int]$Minute = 30
)
$ErrorActionPreference = 'Stop'
$TaskName = 'Filmoteca - reinnoire iOS'
$StateDir = Join-Path $env:LOCALAPPDATA 'Filmoteca\reinnoire'
$ConfigPath = Join-Path $StateDir 'config.json'
$LogPath = Join-Path $StateDir 'reinnoire.log'
$ScriptCopy = Join-Path $StateDir 'Reinnoire-iOS.ps1'
$LauncherPath = Join-Path $StateDir 'ruleaza-ascuns.vbs'
$NotifyPath = Join-Path $StateDir 'ultima-notificare.json'

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Pause-IfWindow {
  # dacă scriptul a fost pornit cu „Run with PowerShell”, fereastra s-ar închide înainte să citești
  if (-not $Verifica -and [Environment]::UserInteractive -and $Host.Name -eq 'ConsoleHost') {
    try { [void](Read-Host 'Apasă Enter pentru a închide') } catch { }
  }
}
function Fail($msg) { Say ''; Say "EROARE: $msg" Red; Pause-IfWindow; exit 1 }
function Log($msg) {
  try {
    if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }
    # jurnal mic: păstrează ultimele ~500 de rânduri
    if ((Test-Path $LogPath) -and ((Get-Item $LogPath).Length -gt 100KB)) {
      $keep = Get-Content $LogPath -Tail 500
      Set-Content -Path $LogPath -Value $keep -Encoding UTF8
    }
    Add-Content -Path $LogPath -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg) -Encoding UTF8
  } catch { }
}

# --- găsirea Sideloadly ------------------------------------------------------------------------

function Get-SideloadlyFolders {
  $dirs = New-Object System.Collections.Generic.List[string]
  $keys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($k in $keys) {
    $items = Get-ItemProperty -Path $k -ErrorAction SilentlyContinue |
      Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -like 'Sideloadly*' }
    foreach ($it in $items) {
      foreach ($prop in 'InstallLocation', 'DisplayIcon', 'UninstallString') {
        if (-not $it.PSObject.Properties[$prop]) { continue }
        $v = [string]$it.$prop
        if (-not $v) { continue }
        # DisplayIcon/UninstallString pot avea ghilimele și ",0" sau argumente la final
        $v = $v.Trim()
        if ($v.StartsWith('"')) { $v = $v.Substring(1); $q = $v.IndexOf('"'); if ($q -ge 0) { $v = $v.Substring(0, $q) } }
        $v = ($v -replace ',\s*-?\d+$', '')
        if ($v -match '\.exe\b') { $v = Split-Path -Parent ($v -replace '(?i)(\.exe)\b.*$', '$1') }
        # doar foldere ale Sideloadly, niciodată Windows\ sau Program Files întreg
        if (-not $v -or $v -notmatch '(?i)sideloadly') { continue }
        if ($env:SystemRoot -and $v.StartsWith($env:SystemRoot, [StringComparison]::OrdinalIgnoreCase)) { continue }
        if (Test-Path -LiteralPath $v -PathType Container) { $dirs.Add($v) }
      }
    }
  }
  foreach ($d in @(
      (Join-Path $env:LOCALAPPDATA 'Sideloadly'),
      (Join-Path $env:LOCALAPPDATA 'Programs\Sideloadly'),
      (Join-Path $env:APPDATA 'Sideloadly'),
      (Join-Path $env:ProgramFiles 'Sideloadly'),
      (Join-Path ${env:ProgramFiles(x86)} 'Sideloadly'))) {
    if ($d -and (Test-Path -LiteralPath $d -PathType Container)) { $dirs.Add($d) }
  }
  return @($dirs | ForEach-Object { (Resolve-Path -LiteralPath $_).Path.TrimEnd('\') } | Sort-Object -Unique)
}

function Find-Daemon {
  # 1) un daemon care rulează deja ne spune exact unde e
  $running = Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessName -like '*sideloadly*daemon*' -or $_.ProcessName -like '*daemon*sideloadly*' }
  foreach ($p in $running) { try { if ($p.Path) { return $p.Path } } catch { } }
  # 2) căutăm în folderele Sideloadly un .exe care are „daemon” în nume
  $all = @(foreach ($d in @(Get-SideloadlyFolders)) {
      Get-ChildItem -LiteralPath $d -Filter '*.exe' -Recurse -Depth 2 -ErrorAction SilentlyContinue
    })
  foreach ($pattern in '*sideloadly*daemon*', '*daemon*') {
    $exe = $all | Where-Object { $_.Name -like $pattern } | Sort-Object { $_.FullName.Length } | Select-Object -First 1
    if ($exe) { return $exe.FullName }
  }
  return $null
}

function Get-DaemonProcess([string]$path) {
  # orice proces cu același nume contează (și o copie veche din alt folder): mai bine nu pornim
  # nimic decât să pornim un al doilea daemon
  $name = [IO.Path]::GetFileNameWithoutExtension($path)
  return @(Get-Process -Name $name -ErrorAction SilentlyContinue)
}

function Read-Config {
  if (-not (Test-Path $ConfigPath)) { return $null }
  try { return (Get-Content $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

# --- verificări ----------------------------------------------------------------------------------

function Test-AppleService {
  # „Apple Mobile Device Service” vine cu iTunes; fără el Sideloadly nu vede telefonul
  $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Apple Mobile Device Service' -or $_.DisplayName -eq 'Apple Mobile Device Service' } | Select-Object -First 1
  if (-not $svc) { return 'lipsă' }
  return [string]$svc.Status
}

function Show-Notification([string]$reason, [string]$title, [string]$text) {
  # aceeași problemă se anunță cel mult o dată la 24 de ore; în jurnal se scrie de fiecare dată
  try {
    $last = $null
    if (Test-Path $NotifyPath) { $last = Get-Content $NotifyPath -Raw -Encoding UTF8 | ConvertFrom-Json }
    if ($last -and $last.reason -eq $reason -and ((Get-Date) - [datetime]$last.at).TotalHours -lt 24) { return }
  } catch { }
  try { @{ reason = $reason; at = (Get-Date).ToString('o') } | ConvertTo-Json | Set-Content -Path $NotifyPath -Encoding UTF8 } catch { }
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Warning
    $n.BalloonTipIcon = 'Warning'
    $n.BalloonTipTitle = $title
    $n.BalloonTipText = $text
    $n.Visible = $true
    $n.ShowBalloonTip(15000)
    Start-Sleep -Seconds 16
    $n.Dispose()
  } catch { Log "notificarea nu a putut fi afișată: $($_.Exception.Message)" }
}

function Start-DaemonIfNeeded([string]$path) {
  if (@(Get-DaemonProcess $path).Count -gt 0) { return 'rula deja' }
  if (-not (Test-Path -LiteralPath $path)) { return 'lipsă' }
  # două verificări în același timp (de ex. la pornirea Windows) nu pornesc doi daemoni
  $mutex = New-Object System.Threading.Mutex($false, 'Local\FilmotecaReinnoireIOS')
  $owned = $false
  try {
    try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { return 'rula deja' }
    if (@(Get-DaemonProcess $path).Count -gt 0) { return 'rula deja' }
    try {
      Start-Process -FilePath $path -WorkingDirectory (Split-Path -Parent $path) | Out-Null
    } catch {
      Log "Start-Process a eșuat: $($_.Exception.Message)"
      return 'nu pornește'
    }
    Start-Sleep -Seconds 5
    if (@(Get-DaemonProcess $path).Count -gt 0) { return 'pornit acum' }
    return 'nu pornește'
  } finally {
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
  }
}

function Invoke-Check {
  try { Invoke-CheckCore } catch {
    Log "EROARE neașteptată: $($_.Exception.Message)"
    Show-Notification 'neasteptat' 'Filmoteca: reînnoirea iOS nu merge' 'Verificarea a dat o eroare. Rulează Reinnoire-iOS.ps1 -Stare pe laptop.'
  }
}

function Invoke-CheckCore {
  $cfg = Read-Config
  $path = $null
  if ($cfg -and $cfg.daemon -and (Test-Path -LiteralPath $cfg.daemon)) { $path = [string]$cfg.daemon }
  if (-not $path) {
    # Sideloadly s-a mutat sau a fost actualizat într-un alt folder: îl căutăm din nou
    $path = Find-Daemon
    if ($path) {
      try { @{ daemon = $path } | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8 } catch { }
      Log "daemon găsit din nou: $path"
    }
  }
  if (-not $path) {
    Log 'EROARE: Sideloadly Daemon nu a fost găsit'
    Show-Notification 'negasit' 'Filmoteca: reînnoirea iOS nu merge' 'Nu găsesc Sideloadly Daemon. Reinstalează Sideloadly sau rulează din nou Reinnoire-iOS.ps1.'
    return
  }
  $r = Start-DaemonIfNeeded $path
  $apple = Test-AppleService
  if ($r -eq 'pornit acum') { Log "daemonul nu rula; l-am pornit ($path)" }
  if ($r -eq 'nu pornește' -or $r -eq 'lipsă') {
    Log "EROARE: daemonul $r ($path)"
    Show-Notification 'nu-porneste' 'Filmoteca: reînnoirea iOS nu merge' 'Sideloadly Daemon nu pornește. Deschide Sideloadly o dată, apoi verifică iar.'
  }
  if ($r -eq 'rula deja' -or $r -eq 'pornit acum') {
    if (Test-Path $NotifyPath) { Remove-Item -LiteralPath $NotifyPath -Force -ErrorAction SilentlyContinue }
  }
  if ($apple -ne 'Running') { Log "atenție: Apple Mobile Device Service: $apple" }
  # un rând pe zi în jurnal, ca să se vadă că verificările chiar rulează
  $today = (Get-Date).ToString('yyyy-MM-dd')
  $seen = $false
  try { $seen = [bool](Select-String -LiteralPath $LogPath -SimpleMatch "$today" -List -ErrorAction Stop) } catch { }
  if (-not $seen) { Log "verificare OK (daemon: $r)" }
}

# --- sarcina programată ---------------------------------------------------------------------------

function Install-Task([int]$minutes) {
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $psArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $ScriptCopy + '" -Verifica'
  $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
  if (Test-Path -LiteralPath $wscript) {
    # VBScript-ul pornește PowerShell fără fereastră; altfel ar clipi o consolă la fiecare verificare.
    # UTF-16 (Unicode), ca să meargă și cu diacritice în numele utilizatorului Windows.
    $cmd = '"' + $ps + '" ' + $psArgs
    $vbs = 'CreateObject("WScript.Shell").Run "' + $cmd.Replace('"', '""') + '", 0, False'
    Set-Content -Path $LauncherPath -Value $vbs -Encoding Unicode
    $action = New-ScheduledTaskAction -Execute $wscript -Argument ('//B //Nologo "' + $LauncherPath + '"')
    $script:Launcher = 'ascuns (wscript)'
  } else {
    # VBScript a fost scos din Windows: rulăm PowerShell direct (o fereastră poate clipi o clipă)
    $action = New-ScheduledTaskAction -Execute $ps -Argument $psArgs
    $script:Launcher = 'PowerShell direct (VBScript lipsește din Windows)'
  }
  $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $minutes)
  $logon = New-ScheduledTaskTrigger -AtLogOn -User $user
  # 2 minute după conectare, ca Sideloadly să apuce să-și pornească singur daemonul
  $logon.Delay = 'PT2M'
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -Priority 5
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  $desc = 'Porneste Sideloadly Daemon daca nu ruleaza, ca Filmoteca sa se reinnoiasca singura pe iPhone/iPad. Creat de Reinnoire-iOS.ps1.'
  try {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($logon, $repeat) -Settings $settings `
      -Principal $principal -Description $desc -Force | Out-Null
    return 'la pornirea sesiunii și la fiecare ' + $minutes + ' minute'
  } catch {
    $first = $_.Exception.Message
    # pe unele Windows, declanșatorul „la conectare” cere administrator; repetarea ajunge și singură
    try {
      Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($repeat) -Settings $settings `
        -Principal $principal -Description $desc -Force | Out-Null
    } catch {
      Log "Register-ScheduledTask a eșuat: $first | $($_.Exception.Message)"
      Fail ("Nu pot crea sarcina programată. Windows a spus: " + $_.Exception.Message)
    }
    Log "fără declanșator la conectare: $first"
    return 'la fiecare ' + $minutes + ' minute (și imediat după pornire, prin „rulează când e posibil”)'
  }
}

# --- moduri -------------------------------------------------------------------------------------

if ($Verifica) { Invoke-Check; exit 0 }

if ($Stare) {
  $cfg = Read-Config
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Say ''
  Say 'Reînnoirea automată Filmoteca (iOS)' Cyan
  if ($t) {
    $i = $t | Get-ScheduledTaskInfo
    Say ("  Sarcina programată:   instalată ({0})" -f $t.State) Green
    if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { Say ("  Ultima verificare:    {0:dd.MM.yyyy HH:mm}" -f $i.LastRunTime) }
    if ($i.NextRunTime) { Say ("  Următoarea:           {0:dd.MM.yyyy HH:mm}" -f $i.NextRunTime) }
    if ($i.LastTaskResult -notin @(0, 267009, 267011)) { Say ("  Ultimul rezultat:     0x{0:X} (pornirea verificării a dat eroare)" -f $i.LastTaskResult) Yellow }
  } else { Say '  Sarcina programată:   NU e instalată (rulează scriptul fără parametri)' Yellow }
  $path = if ($cfg -and $cfg.daemon) { [string]$cfg.daemon } else { Find-Daemon }
  if ($path) {
    Say "  Sideloadly Daemon:    $path"
    if (@(Get-DaemonProcess $path).Count -gt 0) { Say '                        rulează' Green } else { Say '                        NU rulează' Yellow }
  } else { Say '  Sideloadly Daemon:    negăsit' Red }
  $apple = Test-AppleService
  if ($apple -eq 'Running') { Say '  Serviciul Apple:      rulează' Green } else { Say "  Serviciul Apple:      $apple (instalează iTunes de pe apple.com)" Yellow }
  if (Test-Path $LogPath) {
    Say ''
    Say 'Ultimele rânduri din jurnal:' Cyan
    Get-Content $LogPath -Tail 8 | ForEach-Object { Say "  $_" }
  }
  exit 0
}

if ($Dezinstaleaza) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Say 'Sarcina programată a fost ștearsă.' Green
  } else { Say 'Sarcina programată nu era instalată.' }
  if (Test-Path $StateDir) { Remove-Item -LiteralPath $StateDir -Recurse -Force; Say "Am șters $StateDir." }
  Say 'Sideloadly rămâne instalat; reînnoirea lui automată merge în continuare cât timp daemonul rulează.'
  exit 0
}

# Instaleaza (implicit)
Say ''
Say 'Pregătesc reînnoirea automată a Filmoteca pe iPhone și iPad' Cyan
if ($Daemon) {
  if (-not (Test-Path -LiteralPath $Daemon -PathType Leaf)) { Fail "Nu există fișierul $Daemon" }
  $path = (Resolve-Path -LiteralPath $Daemon).Path
  if ([IO.Path]::GetFileName($path) -notlike '*daemon*') { Fail "$path nu pare a fi daemonul (numele nu conține „daemon”). Fereastra Sideloadly s-ar deschide la fiecare verificare." }
} else {
  $path = Find-Daemon
}
if (-not $path) {
  $dirs = @(Get-SideloadlyFolders)
  if ($dirs.Count -eq 0) { Fail 'Nu găsesc Sideloadly pe acest laptop. Instalează-l de pe sideloadly.io și rulează din nou scriptul.' }
  Say 'Am găsit Sideloadly aici, dar nu și programul lui de fundal:' Yellow
  foreach ($d in $dirs) {
    Say "  $d"
    Get-ChildItem -LiteralPath $d -Filter '*.exe' -Recurse -Depth 2 -ErrorAction SilentlyContinue | ForEach-Object { Say "    $($_.FullName)" }
  }
  Fail 'Deschide Sideloadly o dată (pornește și daemonul), apoi rulează din nou scriptul. Sau dă calea cu -Daemon.'
}
Say "  Sideloadly Daemon:  $path" Green
$me = [System.Security.Principal.WindowsPrincipal][System.Security.Principal.WindowsIdentity]::GetCurrent()
if ($me.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Say '  Atenție: rulezi „ca administrator”. Merge, dar e mai sigur fără; sarcina se face pentru contul cu care ești conectat acum.' Yellow
}

New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
$self = $PSCommandPath
if (-not $self) { Fail 'Rulează scriptul ca fișier: powershell -ExecutionPolicy Bypass -File .\Reinnoire-iOS.ps1' }
if ($self -ine $ScriptCopy) { Copy-Item -LiteralPath $self -Destination $ScriptCopy -Force }
@{ daemon = $path } | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8

$when = Install-Task $Minute
Say "  Sarcina programată: „$TaskName”, $when, $($script:Launcher)" Green

$r = Start-DaemonIfNeeded $path
Say "  Daemonul acum:      $r" $(if ($r -eq 'nu pornește') { 'Red' } else { 'Green' })
$apple = Test-AppleService
if ($apple -eq 'Running') { Say '  Serviciul Apple:    rulează' Green }
else { Say "  Serviciul Apple:    $apple. Instalează iTunes din varianta de pe apple.com (nu din Microsoft Store)." Yellow }
Log "instalat; daemon=$path; $when"

Say ''
Say 'Gata. Mai rămân de făcut, o singură dată, în Sideloadly și iTunes:' Cyan
Say '  1. În Sideloadly, la fiecare instalare a Filmoteca, lasă bifată reîmprospătarea automată (iconița din stânga-jos).'
Say '  2. În setările Sideloadly, lasă pornit „daemon la pornirea calculatorului”.'
Say '  3. În iTunes, cu telefonul pe cablu: Summary → Options → „Sync with this iPhone over Wi-Fi”.'
Say '  4. Ține laptopul pornit și telefonul pe același Wi-Fi măcar o dată la câteva zile.'
Say ''
Say "Starea o vezi oricând cu:  powershell -ExecutionPolicy Bypass -File `"$ScriptCopy`" -Stare"
Pause-IfWindow
