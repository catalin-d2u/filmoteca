<#
.SYNOPSIS
  One-time home-network probe for the household player (Windows PowerShell 5.1 or PowerShell 7).

.DESCRIPTION
  1. Finds the router's DLNA/UPnP media server with SSDP. You can also pass -Location.
  2. Reads the advertised device description and ContentDirectory control URL.
  3. Browses the server until it finds one video item and prints the HTTP URL the router returns.
  4. Checks HTTP Range support at the head and tail of that file, and computes the shared media ID.
  5. Optional: probes the SMB share's write path in a dedicated HouseholdPlayer folder
     (create, re-read, update, rename/replace semantics, cleanup) and reports the SMB dialect.
  6. Writes a REDACTED result file to your Desktop that you can send back.

  Nothing is installed. No password is stored. Video and subtitle files are only read, never changed.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Probe-Router.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Probe-Router.ps1 -Share '\\192.168.0.1\sda1'
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Probe-Router.ps1 -Location 'http://192.168.0.1:8200/rootDesc.xml'
#>
[CmdletBinding()]
param(
  [string]$Location = '',
  [string]$Share = '',
  [switch]$Ftp,
  [int]$SearchSeconds = 4
)
$ErrorActionPreference = 'Stop'
$results = [ordered]@{ tool = 'Probe-Router.ps1 v1'; when = (Get-Date).ToString('s'); psVersion = $PSVersionTable.PSVersion.ToString() }
function Redact([string]$s) {
  if (-not $s) { return $s }
  $s = $s -replace '([a-z]+://)[^/\s@]+@', '$1***@'
  return ($s -replace '\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b', '$1.$2.x.$4')
}
function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }

# ---------- 1. SSDP discovery ----------
function Find-MediaServers([int]$seconds) {
  $found = @{}
  $udp = New-Object System.Net.Sockets.UdpClient
  try {
    $udp.Client.SetSocketOption([System.Net.Sockets.SocketOptionLevel]::Socket, [System.Net.Sockets.SocketOptionName]::ReuseAddress, $true)
    $udp.Client.Bind((New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)))
    $udp.Client.ReceiveTimeout = 500
    $group = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Parse('239.255.255.250'), 1900)
    foreach ($st in @('urn:schemas-upnp-org:device:MediaServer:1', 'urn:schemas-upnp-org:service:ContentDirectory:1', 'ssdp:all')) {
      $msg = "M-SEARCH * HTTP/1.1`r`nHOST: 239.255.255.250:1900`r`nMAN: `"ssdp:discover`"`r`nMX: 2`r`nST: $st`r`n`r`n"
      $bytes = [Text.Encoding]::ASCII.GetBytes($msg)
      [void]$udp.Send($bytes, $bytes.Length, $group)
    }
    $deadline = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $deadline) {
      try {
        $remote = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)
        $data = $udp.Receive([ref]$remote)
        $text = [Text.Encoding]::ASCII.GetString($data)
        if ($text -match '(?im)^LOCATION:\s*(\S+)') {
          $loc = $Matches[1]
          $st = ''; if ($text -match '(?im)^ST:\s*(.+)$') { $st = $Matches[1].Trim() }
          if (-not $found.ContainsKey($loc)) { $found[$loc] = $st }
          elseif ($st -match 'MediaServer|ContentDirectory') { $found[$loc] = $st }
        }
      } catch [System.Net.Sockets.SocketException] { }
    }
  } finally { $udp.Close() }
  return $found
}

function Get-Xml([string]$url) {
  $wc = New-Object System.Net.WebClient
  $wc.Encoding = [Text.Encoding]::UTF8
  [xml]$x = $wc.DownloadString($url)
  return $x
}
function Resolve-Url([string]$base, [string]$rel) {
  if ($rel -match '^https?://') { return $rel }
  return (New-Object System.Uri((New-Object System.Uri($base)), $rel)).AbsoluteUri
}

Say "== 1/5 Searching for media servers (SSDP, $SearchSeconds s) ==" Cyan
$candidates = @()
if ($Location) { $candidates = @($Location) }
else {
  $servers = Find-MediaServers $SearchSeconds
  $results.ssdpResponses = $servers.Count
  $candidates = @($servers.Keys | Where-Object { $servers[$_] -match 'MediaServer|ContentDirectory' })
  if ($candidates.Count -eq 0) { $candidates = @($servers.Keys) }
  if ($candidates.Count -eq 0) {
    Say 'No SSDP answer. Check that Media Sharing is enabled on the router and that Windows shows this network as Private.' Yellow
    $gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).NextHop
    if ($gw) {
      foreach ($p in @(8200, 8895, 49152, 9000)) { foreach ($path in @('/rootDesc.xml', '/description.xml', '/DeviceDescription.xml')) { $candidates += "http://${gw}:$p$path" } }
      Say "Trying common description URLs on the gateway $(Redact $gw)..." Yellow
    }
  }
}

$desc = $null; $descUrl = $null
foreach ($c in $candidates) {
  try {
    $x = Get-Xml $c
    $svc = @($x.root.device.serviceList.service) + @($x.SelectNodes("//*[local-name()='service']")) |
      Where-Object { $_.serviceType -like 'urn:schemas-upnp-org:service:ContentDirectory:*' } | Select-Object -First 1
    if ($svc) { $desc = $x; $descUrl = $c; break }
  } catch { }
}
if (-not $desc) {
  Say 'Could not read a MediaServer description. Re-run with -Location <url> if you know it.' Red
  $results.dlna = 'not found'
} else {
  $base = $descUrl
  if ($desc.root.URLBase) { $base = $desc.root.URLBase }
  $control = Resolve-Url $base ([string]$svc.controlURL)
  $results.dlna = [ordered]@{
    descriptionUrl = $descUrl; friendlyName = [string]$desc.root.device.friendlyName; modelName = [string]$desc.root.device.modelName
    manufacturer = [string]$desc.root.device.manufacturer; contentDirectoryType = [string]$svc.serviceType; controlUrl = $control
  }
  Say "== 2/5 Found: $($results.dlna.friendlyName)" Green
  Say "   Description URL (enter this in the apps if discovery fails): $descUrl" Green
  Say "   ContentDirectory control URL: $control"

  # ---------- 3. Browse to the first video ----------
  function Invoke-Browse([string]$objectId) {
    $body = "<?xml version=`"1.0`" encoding=`"utf-8`"?><s:Envelope xmlns:s=`"http://schemas.xmlsoap.org/soap/envelope/`" s:encodingStyle=`"http://schemas.xmlsoap.org/soap/encoding/`"><s:Body><u:Browse xmlns:u=`"$($svc.serviceType)`"><ObjectID>$([Security.SecurityElement]::Escape($objectId))</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>0</StartingIndex><RequestedCount>100</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>"
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [Text.Encoding]::UTF8
    $wc.Headers.Add('Content-Type', 'text/xml; charset="utf-8"')
    $wc.Headers.Add('SOAPACTION', "`"$($svc.serviceType)#Browse`"")
    [xml]$resp = $wc.UploadString($control, 'POST', $body)
    $result = $resp.SelectSingleNode("//*[local-name()='Result']").InnerText
    [xml]$didl = $result
    return $didl
  }
  Say '== 3/5 Browsing ContentDirectory for one video ==' Cyan
  $queue = New-Object System.Collections.Queue; $queue.Enqueue(@('0', 0)); $video = $null; $visited = 0
  while ($queue.Count -gt 0 -and -not $video -and $visited -lt 60) {
    $entry = $queue.Dequeue(); $visited++
    try { $didl = Invoke-Browse $entry[0] } catch { Say "   Browse failed for an object: $($_.Exception.Message)" Yellow; continue }
    foreach ($it in $didl.SelectNodes("//*[local-name()='item']")) {
      $cls = $it.SelectSingleNode("*[local-name()='class']").InnerText
      $res = $it.SelectSingleNode("*[local-name()='res']")
      if ($cls -like 'object.item.videoItem*' -and $res) { $video = @{ item = $it; res = $res }; break }
    }
    if ($entry[1] -lt 6) { foreach ($ct in $didl.SelectNodes("//*[local-name()='container']")) { $queue.Enqueue(@($ct.GetAttribute('id'), $entry[1] + 1)) } }
  }
  if (-not $video) { Say '   No video item found.' Red; $results.browse = 'no video found' }
  else {
    $url = $video.res.InnerText.Trim(); $size = [int64]$video.res.GetAttribute('size')
    $title = $video.item.SelectSingleNode("*[local-name()='title']").InnerText
    $results.browse = [ordered]@{ title = $title; mediaUrl = $url; size = $size; protocolInfo = $video.res.GetAttribute('protocolInfo'); duration = $video.res.GetAttribute('duration'); resolution = $video.res.GetAttribute('resolution')
      captionsAdvertised = @($video.item.SelectNodes("*[contains(local-name(),'CaptionInfo')]")).Count }
    Say "   Item: $title" Green
    Say "   Media URL: $url"

    # ---------- 4. Range support + shared media ID ----------
    Say '== 4/5 Checking HTTP Range (seek) and computing the shared media ID ==' Cyan
    function Get-Range([string]$u, [int64]$from, [int64]$to) {
      $req = [System.Net.HttpWebRequest]::Create($u); $req.AddRange($from, $to); $req.Timeout = 15000
      $resp = $req.GetResponse()
      try {
        $ms = New-Object System.IO.MemoryStream; $resp.GetResponseStream().CopyTo($ms)
        return @{ status = [int]$resp.StatusCode; bytes = $ms.ToArray(); contentRange = $resp.Headers['Content-Range'] }
      } finally { $resp.Close() }
    }
    try {
      $chunk = 65536
      $headEnd = [Math]::Min($size, $chunk)
      $h = Get-Range $url 0 ($headEnd - 1)
      $tailStart = [Math]::Max($headEnd, $size - $chunk)
      $parts = @($h.bytes)
      $t = $null
      if ($tailStart -lt $size) { $t = Get-Range $url $tailStart ($size - 1) }
      $rangeOk = ($h.status -eq 206) -and ($h.bytes.Length -eq $headEnd) -and ((-not $t) -or ($t.status -eq 206 -and $t.bytes.Length -eq ($size - $tailStart)))
      $results.range = [ordered]@{ headStatus = $h.status; headBytes = $h.bytes.Length; tailStatus = $(if ($t) { $t.status } else { $null }); tailBytes = $(if ($t) { $t.bytes.Length } else { 0 }); supported = $rangeOk }
      if ($rangeOk) {
        $sha = [System.Security.Cryptography.SHA256]::Create()
        $prefix = [Text.Encoding]::ASCII.GetBytes("hhfp1`n$size`n")
        [void]$sha.TransformBlock($prefix, 0, $prefix.Length, $null, 0)
        [void]$sha.TransformBlock($h.bytes, 0, $h.bytes.Length, $null, 0)
        if ($t) { [void]$sha.TransformBlock($t.bytes, 0, $t.bytes.Length, $null, 0) }
        [void]$sha.TransformFinalBlock([byte[]]@(), 0, 0)
        $id = 'f1_' + (($sha.Hash | ForEach-Object { $_.ToString('x2') }) -join '').Substring(0, 32)
        $results.mediaId = $id
        Say "   Range requests work (206). Shared media ID: $id" Green
      } else { Say '   The server did not honour Range. Seeking and the media ID need a fallback.' Red }
    } catch { $results.range = "error: $($_.Exception.Message)"; Say "   Range check failed: $($_.Exception.Message)" Red }
  }
}

# ---------- 5. SMB write path ----------
if ($Share) {
  Say "== 5/5 SMB write probe on $(Redact $Share) ==" Cyan
  Say '   Enter the router USB-sharing account that is allowed to write (for example the administrator account if "Secure Sharing" is on).' Gray
  Say '   Leave empty and press Cancel to try without login (works only if Secure Sharing is off).' Gray
  $cred = $null
  try { $cred = Get-Credential -Message 'Router USB sharing account (not stored)' } catch { }
  $drive = 'HHPROBE'
  $smb = [ordered]@{}
  try {
    if ($cred) { New-PSDrive -Name $drive -PSProvider FileSystem -Root $Share -Credential $cred -Scope Script | Out-Null }
    else { New-PSDrive -Name $drive -PSProvider FileSystem -Root $Share -Scope Script | Out-Null }
    $conn = Get-SmbConnection -ErrorAction SilentlyContinue | Where-Object { $Share -like "\\$($_.ServerName)\*" } | Select-Object -First 1
    if ($conn) { $smb.dialect = [string]$conn.Dialect }
    $root = "${drive}:\HouseholdPlayer\v1\probe"
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    $smb.mkdir = 'ok'
    $code = -join ((48..57) + (65..90) | Get-Random -Count 6 | ForEach-Object { [char]$_ })
    $f1 = Join-Path $root "probe-win-$code~1.json"
    $fs = [System.IO.File]::Open((Convert-Path $root) + "\probe-win-$code~1.json", [System.IO.FileMode]::CreateNew)
    $b = [Text.Encoding]::UTF8.GetBytes("{`"stage`":`"created`",`"text`":`"ăîșțâ`"}"); $fs.Write($b, 0, $b.Length); $fs.Close()
    $smb.createNew = 'ok'
    try { $fs2 = [System.IO.File]::Open((Convert-Path $f1), [System.IO.FileMode]::CreateNew); $fs2.Close(); $smb.exclusiveCreate = 'NOT enforced' } catch { $smb.exclusiveCreate = 'enforced (good)' }
    $back = [IO.File]::ReadAllText((Convert-Path $f1), [Text.Encoding]::UTF8)
    $smb.reread = $(if ($back -match 'ăîșțâ') { 'ok (UTF-8 intact)' } else { 'MISMATCH' })
    $f2 = (Convert-Path $root) + "\probe-win-$code~2.json"
    [IO.File]::WriteAllText($f2, '{"stage":"updated"}', (New-Object Text.UTF8Encoding($false)))
    $smb.update = 'ok'
    # rename/replace semantics
    $ra = (Convert-Path $root) + "\rename-a-$code.tmp"; $rb = (Convert-Path $root) + "\rename-b-$code.json"
    [IO.File]::WriteAllText($ra, 'new'); [IO.File]::WriteAllText($rb, 'old')
    try { [IO.File]::Move($ra, $rb); $smb.renameOntoExisting = 'replaced (unexpected on Windows API)' } catch { $smb.renameOntoExisting = 'fails if target exists' }
    try { [IO.File]::Replace($ra, $rb, $null); $smb.replaceApi = $(if ([IO.File]::ReadAllText($rb) -eq 'new') { 'File.Replace works' } else { 'File.Replace wrong content' }) } catch { $smb.replaceApi = "File.Replace failed: $($_.Exception.Message)" }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    Get-ChildItem $root | Out-Null; $smb.listMs = $sw.ElapsedMilliseconds
    Remove-Item -Force -ErrorAction SilentlyContinue $f1, $f2, $ra, $rb
    $smb.cleanup = $(if (@(Get-ChildItem $root -Filter "*$code*").Count -eq 0) { 'ok' } else { 'leftovers' })
    Say "   SMB write path OK. Dialect: $($smb.dialect)" Green
  } catch {
    $smb.error = (Redact $_.Exception.Message)
    Say "   SMB probe failed: $($smb.error)" Red
    Say '   If access is denied: on the router, open Advanced > USB > Sharing Access and use an account with write access.' Yellow
  } finally { Remove-PSDrive -Name $drive -ErrorAction SilentlyContinue }
  $results.smb = $smb
} else { Say '== 5/5 SMB probe skipped (add -Share \\<router-ip>\<folder> to run it) ==' DarkGray }

# ---------- optional FTP check ----------
if ($Ftp) {
  Say '== FTP (LAN) write probe ==' Cyan
  $host_ = Read-Host 'FTP host (for example 192.168.0.1 or tplinkwifi.net)'
  $folder = Read-Host 'Folder on the stick to use (for example sda1)'
  $fc = Get-Credential -Message 'Router FTP account (not stored)'
  $ftpRes = [ordered]@{}
  function Ftp([string]$method, [string]$path, [byte[]]$data) {
    $r = [System.Net.FtpWebRequest]::Create("ftp://$host_/$path"); $r.Method = $method; $r.Credentials = $fc.GetNetworkCredential(); $r.UsePassive = $true; $r.Timeout = 15000
    if ($data) { $s = $r.GetRequestStream(); $s.Write($data, 0, $data.Length); $s.Close() }
    $resp = $r.GetResponse(); $out = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd(); $resp.Close(); return $out
  }
  try {
    try { Ftp 'MKD' "$folder/HouseholdPlayer" $null | Out-Null } catch { }
    $code = Get-Random -Maximum 99999
    Ftp 'STOR' "$folder/HouseholdPlayer/ftp-probe-$code.json" ([Text.Encoding]::UTF8.GetBytes('{"stage":"created"}')) | Out-Null; $ftpRes.store = 'ok'
    $ftpRes.reread = $(if ((Ftp 'RETR' "$folder/HouseholdPlayer/ftp-probe-$code.json" $null) -match 'created') { 'ok' } else { 'mismatch' })
    Ftp 'DELE' "$folder/HouseholdPlayer/ftp-probe-$code.json" $null | Out-Null; $ftpRes.cleanup = 'ok'
  } catch { $ftpRes.error = (Redact $_.Exception.Message) }
  $results.ftp = $ftpRes
}

# ---------- result ----------
$json = $results | ConvertTo-Json -Depth 6
$redacted = Redact $json
$out = Join-Path ([Environment]::GetFolderPath('Desktop')) 'household-probe-result.txt'
[IO.File]::WriteAllText($out, $redacted, (New-Object Text.UTF8Encoding($false)))
Say ''
Say "Done. Redacted result saved to: $out" Green
Say 'Send that file back in the project thread. It contains no passwords, and LAN addresses are partly hidden.' Green
