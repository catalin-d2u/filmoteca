<#
.SYNOPSIS
  Copiază datele Filmoteca de pe stickul din router (folderul HouseholdPlayer) într-o arhivă .zip pe laptop.

.DESCRIPTION
  Ce salvează: profilurile, istoricul (unde ai rămas, ce ai văzut), Lista mea, setările, pozele salvate,
  rapoartele de diagnostic. Adică tot folderul HouseholdPlayer de pe stick, NU filmele și serialele.

  Backup (implicit):
    1. Se conectează la stick (\\192.168.0.1\g). Dacă routerul cere cont, îl întreabă o dată (nu e salvat).
    2. Pune fiecare fișier din HouseholdPlayer într-o arhivă Documente\Filmoteca backup\Filmoteca-<data>.zip.
    3. Verifică arhiva: deschide-o din nou și compară fiecare fișier cu cel de pe stick (SHA-256).
    4. Păstrează ultimele 30 de arhive și le șterge pe cele mai vechi.
  Pe stick nu scrie și nu șterge nimic.

  Restaurare (-Restaureaza):
    Pune înapoi pe stick fișierele din arhivă care LIPSESC de pe stick. Nu suprascrie și nu șterge nimic.
    Aplicațiile aleg singure cea mai nouă versiune a fiecărei înregistrări, deci e sigur și pe un stick
    care are deja date mai noi.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Backup-Stick.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Backup-Stick.ps1 -Share '\\192.168.0.1\g' -Pastreaza 60
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Backup-Stick.ps1 -Restaureaza ultimul
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Backup-Stick.ps1 -Restaureaza 'C:\Users\eu\Documents\Filmoteca backup\Filmoteca-2026-11-30_21-00-00.zip'
#>
[CmdletBinding()]
param(
  # folderul partajat de router în care se află HouseholdPlayer
  [string]$Share = '\\192.168.0.1\g',
  # unde se pun arhivele pe laptop
  [string]$Destinatie = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Filmoteca backup'),
  # câte arhive se păstrează (0 = toate)
  [int]$Pastreaza = 30,
  # calea unei arhive .zip sau 'ultimul' pentru cea mai nouă din Destinatie
  [string]$Restaureaza = '',
  # nu copia pozele salvate (HouseholdPlayer\art); ele se pot descărca din nou de pe internet
  [switch]$FaraPoze,
  # pentru rulări fără întrebări (de ex. teste); altfel contul se cere doar dacă e nevoie
  [System.Management.Automation.PSCredential]$Credential = $null
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Fail($msg) { Say ''; Say "EROARE: $msg" Red; exit 1 }
function Sha([byte[]]$b) {
  $h = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($h.ComputeHash($b)) } finally { $h.Dispose() }
}
function Size([long]$n) {
  if ($n -ge 1MB) { return ('{0:N1} MB' -f ($n / 1MB)) }
  if ($n -ge 1KB) { return ('{0:N0} KB' -f ($n / 1KB)) }
  return "$n B"
}
# relative path inside HouseholdPlayer, always with '/' (zip entries use '/')
function Rel([string]$full, [string]$base) { return $full.Substring($base.Length).TrimStart('\', '/').Replace('\', '/') }
# probe files are temporary test files of the apps; they are never part of the data
function Skip([string]$rel) {
  if ($rel -like 'v1/probe/*') { return $true }
  if ($FaraPoze -and $rel -like 'art/*') { return $true }
  return $false
}

# ---------- 1. connect to the stick ----------
$Share = $Share.TrimEnd('\', '/')
Say "Mă conectez la $Share ..." Cyan
$drive = $null
$root = $Share
$reachable = $false
if (-not $Credential) { try { $reachable = Test-Path -LiteralPath $Share } catch { $reachable = $false } }
if (-not $reachable) {
  # the router must answer at all before an account can help
  $hostName = ($Share.TrimStart('\') -split '\\')[0]
  $tcp = New-Object Net.Sockets.TcpClient
  try { $up = $tcp.ConnectAsync($hostName, 445).Wait(4000) -and $tcp.Connected } catch { $up = $false } finally { $tcp.Close() }
  if (-not $up) { Fail "Nu pot ajunge la $Share. Verifică că laptopul e pe Wi-Fi-ul de acasă și că adresa e corectă (îl poți deschide în File Explorer?)." }
  $cred = $Credential
  if (-not $cred) {
    Say '   Routerul cere un cont pentru stick (cel din Advanced > USB > Sharing Access). Nu este salvat.' Gray
    try { $cred = Get-Credential -Message 'Contul pentru stickul din router (nu este salvat)' } catch { $cred = $null }
    if (-not $cred) { Fail "Fără cont nu pot deschide $Share." }
  }
  $drive = 'HHBACKUP'
  try { New-PSDrive -Name $drive -PSProvider FileSystem -Root $Share -Credential $cred -Scope Script | Out-Null }
  catch {
    $m = $_.Exception.Message
    if ($m -match '1219|multiple connections|mai multe conexiuni') {
      Fail "Windows e deja conectat la router cu alt cont. Închide ferestrele File Explorer deschise pe router sau rulează 'net use * /delete', apoi încearcă din nou."
    }
    Fail "Nu m-am putut conecta la $Share cu acest cont: $m"
  }
  $root = "${drive}:\"
}
$src = Join-Path $root 'HouseholdPlayer'
$ZipPattern = '^Filmoteca-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.zip$'
$zipPart = $null

try {
  # ---------- restore ----------
  if ($Restaureaza) {
    $zipPath = $Restaureaza
    if ($zipPath -eq 'ultimul') {
      $last = Get-ChildItem -LiteralPath $Destinatie -Filter 'Filmoteca-*.zip' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $ZipPattern } | Sort-Object Name | Select-Object -Last 1
      if (-not $last) { Fail "Nu am găsit nicio arhivă Filmoteca-*.zip în $Destinatie." }
      $zipPath = $last.FullName
    }
    if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) { Fail "Arhiva $zipPath nu există." }
    $zipPath = (Resolve-Path -LiteralPath $zipPath).ProviderPath
    Say "Restaurez din $zipPath" Cyan
    Say '   Pun pe stick doar fișierele care lipsesc. Nimic de pe stick nu este suprascris sau șters.' Gray
    $added = 0; $present = 0; $bad = 0; $failed = 0
    $zip = [IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
      foreach ($e in $zip.Entries) {
        if ($e.FullName.EndsWith('/')) { continue }              # folder entry
        $rel = $e.FullName.Replace('\', '/')
        if ($rel -match '(^|/)\.\.(/|$)' -or $rel.StartsWith('/') -or $rel -match ':') { $bad++; continue }
        if (Skip $rel) { continue }
        $target = Join-Path $src ($rel.Replace('/', '\'))
        if (Test-Path -LiteralPath $target) { $present++; continue }
        $dir = Split-Path -Parent $target
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        $ms = New-Object IO.MemoryStream
        $in = $e.Open(); try { $in.CopyTo($ms) } finally { $in.Dispose() }
        $bytes = $ms.ToArray()
        # CreateNew: if an app wrote the same file a moment ago, keep theirs
        $targetFull = (Convert-Path -LiteralPath $dir) + '\' + (Split-Path -Leaf $target)
        try { $fs = [IO.File]::Open($targetFull, [IO.FileMode]::CreateNew) }
        catch { if (Test-Path -LiteralPath $targetFull) { $present++ } else { $failed++ }; continue }
        $written = $false
        try { $fs.Write($bytes, 0, $bytes.Length); $fs.Flush(); $written = $true } catch { } finally { try { $fs.Dispose() } catch { $written = $false } }
        # a half-written file would look present to the next restore, so it goes
        if ($written) { $added++ } else { Remove-Item -LiteralPath $targetFull -Force -ErrorAction SilentlyContinue; $failed++ }
      }
    } finally { $zip.Dispose() }
    Say ''
    Say "Gata. Am pus înapoi $added fișiere; $present erau deja pe stick." Green
    if ($bad) { Say "   Am sărit peste $bad intrări cu nume nepermise din arhivă." Yellow }
    if ($failed) { Fail "$failed fișiere nu au putut fi scrise pe stick (contul are drept de scriere? stickul e plin?). Rulează din nou; ce e deja pus nu se dublează." }
    Say '   Deschide aplicația pe televizor sau pe telefon ca să vadă datele.' Gray
    exit 0
  }

  # ---------- 2. backup ----------
  if (-not (Test-Path -LiteralPath $src -PathType Container)) {
    Fail "Nu am găsit folderul HouseholdPlayer în $Share. Este stickul corect? Aplicația a fost pornită măcar o dată pe televizor sau pe telefon?"
  }
  $srcFull = (Convert-Path -LiteralPath $src).TrimEnd('\')
  New-Item -ItemType Directory -Force -Path $Destinatie | Out-Null
  $stamp = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'
  $zipFinal = Join-Path $Destinatie "Filmoteca-$stamp.zip"
  $zipPart = "$zipFinal.partial"
  Say "Copiez HouseholdPlayer în $zipFinal ..." Cyan

  # Another device may save a newer version and delete the old one while we copy. A file that vanished is replaced
  # by a newer one, so list again and copy what is new, until a whole pass finds every listed file.
  # Windows keeps an SMB folder listing for about 10 s, so after a loss we wait before listing again.
  $hashes = @{}; $vanished = @{}; $total = 0L; $gone = 0; $pass = 0
  $fsZip = [IO.File]::Open($zipPart, [IO.FileMode]::Create)
  try {
    $zip = New-Object IO.Compression.ZipArchive($fsZip, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
      do {
        if ($pass -gt 0) { Say '   Un alt dispozitiv a salvat ceva chiar acum; aștept puțin și iau versiunile noi ...' Gray; Start-Sleep -Seconds 11 }
        $pass++; $lost = 0; $i = 0
        $files = @(Get-ChildItem -LiteralPath $srcFull -Recurse -File -Force | Where-Object { $r = Rel $_.FullName $srcFull; -not (Skip $r) -and -not $hashes.ContainsKey($r) -and -not $vanished.ContainsKey($r) })
        foreach ($f in $files) {
          $i++
          if ($i % 50 -eq 0) { Write-Progress -Activity 'Backup Filmoteca' -Status "$i / $($files.Count)" -PercentComplete (100 * $i / $files.Count) }
          $rel = Rel $f.FullName $srcFull
          $bytes = $null
          for ($try = 1; $try -le 3 -and $null -eq $bytes; $try++) {
            try { $bytes = [IO.File]::ReadAllBytes($f.FullName) }
            catch [IO.FileNotFoundException] { break }
            catch [IO.DirectoryNotFoundException] { break }
            catch { if ($try -eq 3) { Fail "Nu am putut citi $rel de pe stick: $($_.Exception.Message). Încearcă din nou peste un minut." }; Start-Sleep -Milliseconds 700 }
          }
          if ($null -eq $bytes) { $lost++; $vanished[$rel] = $true; continue }
          $entry = $zip.CreateEntry($rel, [IO.Compression.CompressionLevel]::Optimal)
          # zip times exist only for 1980-2107; a router clock that was not set yet gives 1970
          $t = $f.LastWriteTime
          if ($t.Year -ge 1980 -and $t.Year -le 2107) { $entry.LastWriteTime = $t }
          $out = $entry.Open(); try { $out.Write($bytes, 0, $bytes.Length) } finally { $out.Dispose() }
          $hashes[$rel] = Sha $bytes
          $total += $bytes.Length
        }
        $gone += $lost
      } while ($lost -gt 0 -and $pass -lt 6)
      if ($lost -gt 0) { Fail 'Aplicațiile schimbă datele de pe stick chiar acum, prea des ca să prind o copie întreagă. Oprește redarea pe televizor sau pe telefon și încearcă din nou.' }
    } finally { $zip.Dispose() }
  } finally { $fsZip.Dispose(); Write-Progress -Activity 'Backup Filmoteca' -Completed }

  # ---------- 3. verify ----------
  Say 'Verific arhiva ...' Cyan
  $ok = 0; $problems = @()
  $zip = [IO.Compression.ZipFile]::OpenRead($zipPart)
  try {
    $seen = @{}
    foreach ($e in $zip.Entries) {
      $ms = New-Object IO.MemoryStream
      $in = $e.Open(); try { $in.CopyTo($ms) } finally { $in.Dispose() }
      $seen[$e.FullName] = $true
      if ($hashes[$e.FullName] -eq (Sha $ms.ToArray())) { $ok++ } else { $problems += $e.FullName }
    }
    foreach ($k in $hashes.Keys) { if (-not $seen.ContainsKey($k)) { $problems += $k } }
  } finally { $zip.Dispose() }
  if ($problems.Count -gt 0 -or $ok -ne $hashes.Count) {
    Remove-Item -LiteralPath $zipPart -Force -ErrorAction SilentlyContinue
    Fail "Arhiva nu se potrivește cu stickul ($($problems.Count) fișiere diferite, de ex. $($problems | Select-Object -First 1)). Nu am păstrat-o; încearcă din nou."
  }
  Move-Item -LiteralPath $zipPart -Destination $zipFinal

  # ---------- 4. keep the newest $Pastreaza ----------
  $removed = 0
  if ($Pastreaza -gt 0) {
    $old = @(Get-ChildItem -LiteralPath $Destinatie -Filter 'Filmoteca-*.zip' -File | Where-Object { $_.Name -match $ZipPattern -and $_.Name -ne (Split-Path -Leaf $zipFinal) } | Sort-Object Name -Descending | Select-Object -Skip ($Pastreaza - 1))
    foreach ($o in $old) { Remove-Item -LiteralPath $o.FullName -Force; $removed++ }
  }

  $profiles = @($hashes.Keys | Where-Object { $_ -like 'v1/profiles/*' }).Count
  Say ''
  Say "Gata. Backup verificat: $ok fișiere, $(Size $total) -> $(Size (Get-Item -LiteralPath $zipFinal).Length) arhivat." Green
  Say "   $zipFinal" Green
  if ($profiles -eq 0) { Say '   Atenție: în arhivă nu e niciun profil. Ai ales stickul corect?' Yellow }
  if ($gone) { Say "   $gone fișiere vechi au fost înlocuite de aplicații chiar în timpul copierii; am luat versiunile noi." Gray }
  if ($removed) { Say "   Am șters $removed arhive vechi (păstrez ultimele $Pastreaza)." Gray }
  exit 0
} finally {
  # a backup that stopped half way leaves no .partial file behind
  if ($zipPart -and (Test-Path -LiteralPath $zipPart)) { Remove-Item -LiteralPath $zipPart -Force -ErrorAction SilentlyContinue }
  if ($drive) { Remove-PSDrive -Name $drive -ErrorAction SilentlyContinue }
}
