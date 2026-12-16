# Persistent SMTC (Windows media session) bridge for the music card.
# stdout: one compact JSON state line whenever the active media session changes.
# stdin : toggle / next / prev / play / pause / quit
# NOTE: keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less .ps1 as ANSI,
#       UTF-8 Chinese comments can swallow the following newline and break parsing.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, [Type]$type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

# Windows 10 1809+ exposes the SMTC session manager; older builds fail here and stay on the launcher card.
$script:apiOk = $true
try {
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
} catch { $script:apiOk = $false }
if (-not $script:apiOk) {
  [Console]::Out.WriteLine('{"has":false,"unsupported":true}')
  [Console]::Out.Flush()
  exit 0
}
# Thumbnail streams come back as opaque WinRT __ComObject (no PS projection): invoke AsStreamForRead via reflection
# so the runtime COM QI handles the IInputStream cast (direct PS cast fails on __ComObject).
$script:asStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
# NOTE: opaque WinRT streams expose no PS-visible Dispose/Close; their RCW finalizer releases the stream once dropped.

# Console.In.ReadLineAsync blocks on redirected stdin in Windows PowerShell 5.1 (SyncTextReader),
# which would stall the polling loop until the first command; pump stdin on a background thread instead.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Threading;
public static class StdinPump {
  static readonly ConcurrentQueue<string> Q = new ConcurrentQueue<string>();
  static StdinPump() {
    var t = new Thread(() => {
      try {
        string line;
        while ((line = Console.In.ReadLine()) != null) Q.Enqueue(line);
      } catch { }
      Q.Enqueue("__eof__");
    });
    t.IsBackground = true;
    t.Start();
  }
  public static string Next() {
    string s;
    return Q.TryDequeue(out s) ? s : null;
  }
}
'@

$script:manager = $null
$script:lastJson = ''
$script:thumbCache = @{}
$script:thumbTries = @{}
$script:thumbOrder = New-Object System.Collections.ArrayList

function Get-Manager {
  try {
    return Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  } catch { return $null }
}

function Get-Info($s) {
  if ($null -eq $s) { return $null }
  try { return $s.GetPlaybackInfo() } catch { return $null }
}

# Pick the active session: Playing (4) first, then current session, then Changing (2) / Paused (5).
# WinRT enum values: Closed=0, Changing=2, Stopped=3, Playing=4, Paused=5 (NOT 1..4).
function Select-Session {
  param([switch]$ExcludeVideoApps)
  if ($null -eq $script:manager) { $script:manager = Get-Manager }
  if ($null -eq $script:manager) { return $null }
  $sessions = @()
  try { $sessions = @($script:manager.GetSessions()) } catch { return $null }
  if ($ExcludeVideoApps) { $sessions = @($sessions | Where-Object { -not (Test-VideoApp (Get-SessionAppId $_)) }) }
  if ($sessions.Count -eq 0) { return $null }
  $current = $null
  try { $current = $script:manager.GetCurrentSession() } catch { $current = $null }
  if ($ExcludeVideoApps -and $null -ne $current -and (Test-VideoApp (Get-SessionAppId $current))) { $current = $null }

  $pick = $null; $info = $null
  # Current session first when it is actually playing (most recent user interaction), then any playing session
  if ($null -ne $current) {
    $ci = Get-Info $current
    if ($ci -and [int]$ci.PlaybackStatus -eq 4) { $pick = $current; $info = $ci }
  }
  if ($null -eq $pick) {
    foreach ($s in $sessions) {
      $i = Get-Info $s
      if ($i -and [int]$i.PlaybackStatus -eq 4) { $pick = $s; $info = $i; break }
    }
  }
  if ($null -eq $pick -and $null -ne $current) {
    $i = Get-Info $current
    if ($i -and ([int]$i.PlaybackStatus -in 2, 5)) { $pick = $current; $info = $i }
  }
  if ($null -eq $pick) {
    foreach ($s in $sessions) {
      $i = Get-Info $s
      if ($i -and ([int]$i.PlaybackStatus -in 2, 5)) { $pick = $s; $info = $i; break }
    }
  }
  if ($null -eq $pick -or $null -eq $info) { return $null }
  return @{ session = $pick; info = $info }
}

function Get-ThumbFromStream($stream) {
  if ($null -eq $stream) { return $null }
  $net = $null; $ms = $null
  try {
    $net = $script:asStreamForRead.Invoke($null, @($stream))
    if ($null -eq $net) { return $null }
    $ms = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 16384
    $total = 0
    while ($true) {
      $n = $net.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      $ms.Write($buf, 0, $n)
      $total += $n
      if ($total -gt 4MB) { return $null }
    }
    $bytes = $ms.ToArray()
    if ($bytes.Length -eq 0) { return $null }
    $mime = 'image/png'
    if ($bytes.Length -gt 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8) { $mime = 'image/jpeg' }
    elseif ($bytes.Length -gt 2 -and $bytes[0] -eq 0x42 -and $bytes[1] -eq 0x4D) { $mime = 'image/bmp' }
    elseif ($bytes.Length -gt 3 -and $bytes[0] -eq 0x47 -and $bytes[1] -eq 0x49 -and $bytes[2] -eq 0x46) { $mime = 'image/gif' }
    return "data:$mime;base64,$([Convert]::ToBase64String($bytes))"
  } catch {
    return $null
  }
  finally {
    if ($net) { try { $net.Dispose() } catch {} }
    if ($ms) { try { $ms.Dispose() } catch {} }
  }
}

function Get-Thumb($ref) {
  if ($null -eq $ref) { return $null }
  $stream = $null
  try {
    $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    return Get-ThumbFromStream $stream
  } catch { return $null }
  finally { if ($stream) { try { $stream.Dispose() } catch {} } }
}

# 解析播放器当前打开的本地文件：命令行里取最后一个媒体路径（找不到就留空，走纯遥控模式）
$script:mediaFileCache = @{}
function Resolve-MediaFile($appId, $title) {
  if ([string]::IsNullOrEmpty($appId)) { return '' }
  $exe = $appId.ToLowerInvariant()
  if (-not $exe.EndsWith('.exe')) { return '' }
  $now = [DateTime]::UtcNow
  $key = "$appId|$title"
  if ($script:mediaFileCache.ContainsKey($key)) {
    $c = $script:mediaFileCache[$key]
    if (($now - $c.ts).TotalSeconds -lt 15) { return $c.path }
  }
  $ext = 'mp4|mkv|avi|mov|wmv|flv|webm|m4v|m2ts|mts|m2t|ts|rmvb|rm|mpg|mpeg|vob|3gp|ogv'
  $found = ''
  try {
    $procs = @(Get-CimInstance -ClassName Win32_Process -Filter ("Name='" + $appId + "'") -ErrorAction Stop)
    foreach ($pr in $procs) {
      $cmd = [string]$pr.CommandLine
      if ([string]::IsNullOrWhiteSpace($cmd)) { continue }
      $m = [regex]::Matches($cmd, '"([^"]+\.(' + $ext + '))"', 'IgnoreCase')
      if ($m.Count -gt 0) { $found = $m[$m.Count - 1].Groups[1].Value; break }
      $m2 = [regex]::Matches($cmd, '([^\s"]+\.(' + $ext + '))', 'IgnoreCase')
      if ($m2.Count -gt 0) { $found = $m2[$m2.Count - 1].Groups[1].Value; break }
    }
  } catch {}
  if ($found -and -not (Test-Path -LiteralPath $found)) { $found = '' }
  $script:mediaFileCache[$key] = @{ path = $found; ts = $now }
  return $found
}
# 视频会话：按来源应用判定（本地播放器 / 流媒体 / 浏览器），供影视宽卡的最小播放器独立使用
$script:videoAppPatterns = @('potplayer','vlc','kmplayer','iina','mpv','mplayer','mx player','mxplayer','爱奇艺','腾讯视频','芒果','优酷','哔哩哔哩','bilibili','央视影音','夸克','迅雷','netflix','youtube','disney','hbo','jellyfin','plex','emby','infuse','kodi','msedge','microsoftedge','chrome','firefox','qqbrowser','360se','maxthon')
function Get-SessionAppId($s) {
  if ($null -eq $s) { return '' }
  try { return [string]$s.SourceAppUserModelId } catch { return '' }
}
function Test-VideoApp($appId) {
  if ([string]::IsNullOrEmpty($appId)) { return $false }
  $id = $appId.ToLowerInvariant()
  foreach ($pat in $script:videoAppPatterns) { if ($id.Contains($pat)) { return $true } }
  return $false
}
# 视频会话：正在播放优先，其次暂停/切换中
function Select-VideoSession {
  if ($null -eq $script:manager) { $script:manager = Get-Manager }
  if ($null -eq $script:manager) { return $null }
  $sessions = @()
  try { $sessions = @($script:manager.GetSessions()) } catch { return $null }
  $pick = $null; $info = $null
  foreach ($s in $sessions) {
    $i = Get-Info $s
    if (-not $i) { continue }
    $st = [int]$i.PlaybackStatus
    if ($st -notin 2,4,5) { continue }
    if (-not (Test-VideoApp (Get-SessionAppId $s))) { continue }
    if ($st -eq 4) { $pick = $s; $info = $i; break }
    if ($null -eq $pick) { $pick = $s; $info = $i }
  }
  if ($null -eq $pick) { return $null }
  return @{ session = $pick; info = $info }
}
# 单个会话的状态；withTiming 时附带播放进度（最小播放器的进度条需要）
function Get-SessionState($s, $info, [bool]$withTiming) {
  $status = switch ([int]$info.PlaybackStatus) { 4 { 'playing' } 5 { 'paused' } 2 { 'changing' } default { 'stopped' } }
  if ($status -eq 'stopped') { return $null }

  $title = ''; $artist = ''; $album = ''; $thumb = $null
  $props = $null
  try { $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) } catch { $props = $null }
  if ($null -ne $props) {
    try { $title = [string]$props.Title } catch {}
    try { $artist = [string]$props.Artist } catch {}
    try { $album = [string]$props.AlbumTitle } catch {}
    $key = "$title|$artist|$album"
    if ($script:thumbCache.ContainsKey($key)) {
      $thumb = $script:thumbCache[$key]
    } else {
      # Artwork may arrive a few polls after metadata; retry a few times before caching null
      $tries = 0
      if ($script:thumbTries.ContainsKey($key)) { $tries = [int]$script:thumbTries[$key] }
      try { $thumb = Get-Thumb $props.Thumbnail } catch { $thumb = $null }
      if ($null -ne $thumb -or $tries -ge 6) {
        $script:thumbCache[$key] = $thumb
        [void]$script:thumbOrder.Add($key)
        while ($script:thumbOrder.Count -gt 12) { $old = $script:thumbOrder[0]; $script:thumbOrder.RemoveAt(0); $script:thumbCache.Remove($old) }
      } else {
        $script:thumbTries[$key] = $tries + 1
      }
    }
  }
  $appId = Get-SessionAppId $s
  $canNext = $false; $canPrev = $false; $canPlayPause = $false
  try {
    $c = $info.Controls
    $canNext = [bool]$c.IsNextEnabled
    $canPrev = [bool]$c.IsPreviousEnabled
    $canPlayPause = [bool]$c.IsPlayPauseToggleEnabled
  } catch {}
  $pos = 0.0; $dur = 0.0; $file = ''
  if ($withTiming) {
    try {
      $pi = $info.PlaybackInfo
      if ($null -ne $pi) {
        try { $pos = [double]$pi.Position.TotalSeconds } catch { $pos = 0.0 }
        try { $dur = [double]$pi.Timeline.TotalSeconds } catch { $dur = 0.0 }
      }
    } catch {}
    # 本地文件路径：供卡片内接管播放（解析不到就退回纯遥控模式）
    $file = Resolve-MediaFile $appId $title
  }

  return [pscustomobject]@{
    has     = $true
    status  = $status
    title   = $title
    artist  = $artist
    album   = $album
    app     = $appId
    canNext = $canNext
    canPrev = $canPrev
    canPlayPause = $canPlayPause
    thumb   = $thumb
    position = [math]::Round($pos, 0)
    duration = [math]::Round($dur, 0)
    file    = $file
  }
}
# 音乐会话与视频会话是两条独立通道：顶层给音乐卡，video 字段给影视宽卡的最小播放器
function Get-MediaState {
  $videoState = $null
  $videoSel = Select-VideoSession
  if ($null -ne $videoSel) {
    try { $videoState = Get-SessionState $videoSel.session $videoSel.info $true } catch { $videoState = $null }
  }
  $sel = Select-Session -ExcludeVideoApps
  $state = $null
  if ($null -ne $sel) {
    try { $state = Get-SessionState $sel.session $sel.info $false } catch { $state = $null }
  }
  if ($null -eq $state) { $state = [pscustomobject]@{ has = $false } }
  $state | Add-Member -NotePropertyName video -NotePropertyValue $videoState -Force
  try { return (ConvertTo-Json -InputObject $state -Compress -Depth 4) } catch { return '{"has":false}' }
}

function Invoke-Action([string]$cmd) {
  # video- 前缀的命令作用于视频会话（影视宽卡最小播放器），其余作用于音乐会话
  $sel = $null
  if ($cmd.StartsWith('video-')) {
    $cmd = $cmd.Substring(6)
    $sel = Select-VideoSession
  } else {
    $sel = Select-Session -ExcludeVideoApps
  }
  if ($null -eq $sel) { return }
  $s = $sel.session; $info = $sel.info
  $c = $null
  try { $c = $info.Controls } catch { return }
  if ($null -eq $c) { return }
  try {
    switch ($cmd) {
      'toggle' {
        if ($c.IsPlayPauseToggleEnabled) { $null = $s.TryTogglePlayPauseAsync() }
        elseif ([int]$info.PlaybackStatus -eq 4) { if ($c.IsPauseEnabled) { $null = $s.TryPauseAsync() } }
        elseif ($c.IsPlayEnabled) { $null = $s.TryPlayAsync() }
      }
      'play'   { if ($c.IsPlayEnabled) { $null = $s.TryPlayAsync() } }
      'pause'  { if ($c.IsPauseEnabled) { $null = $s.TryPauseAsync() } }
      'next'   { if ($c.IsNextEnabled) { $null = $s.TrySkipNextAsync() } }
      'prev'   { if ($c.IsPreviousEnabled) { $null = $s.TrySkipPreviousAsync() } }
    }
  } catch {}
}

# Emit state immediately at startup, then only when it changes
$script:eof = $false
while (-not $script:eof) {
  $handled = $false
  while ($true) {
    $line = [StdinPump]::Next()
    if ($null -eq $line) { break }
    if ($line -eq '__eof__') { $script:eof = $true; break }
    $cmd = $line.Trim().ToLowerInvariant()
    if ($cmd -eq 'quit') { $script:eof = $true; break }
    if ($cmd) { Invoke-Action $cmd; $handled = $true }
  }
  if ($script:eof) { break }
  $json = '{"has":false}'
  try { $json = Get-MediaState } catch { $json = '{"has":false}' } # one bad session must not kill the worker
  if ($json -ne $script:lastJson) {
    $script:lastJson = $json
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
  }
  if ($handled) { Start-Sleep -Milliseconds 150 } else { Start-Sleep -Milliseconds 700 }
}
