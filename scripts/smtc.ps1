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
# 不按来源应用过滤：浏览器（Edge/Chrome/Firefox）里的音乐会话与本地播放器同等对待。
function Select-Session {
  if ($null -eq $script:manager) { $script:manager = Get-Manager }
  if ($null -eq $script:manager) { return $null }
  $sessions = @()
  try { $sessions = @($script:manager.GetSessions()) } catch { return $null }
  if ($sessions.Count -eq 0) { return $null }
  $current = $null
  try { $current = $script:manager.GetCurrentSession() } catch { $current = $null }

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

function Get-SessionAppId($s) {
  if ($null -eq $s) { return '' }
  try { return [string]$s.SourceAppUserModelId } catch { return '' }
}
# Timeline (position/duration) is sampled separately from metadata so it can be sent as a tiny
# progress line without re-serializing the base64 thumbnail every tick. Unknown/live -> 0/0.
# Position is a snapshot taken at LastUpdatedTime: while playing, add elapsed time since then.
function Get-Timeline($s, [bool]$playing) {
  $pos = [int64]0; $dur = [int64]0
  if ($null -eq $s) { return [pscustomobject]@{ pos = [int64]0; dur = [int64]0 } }
  try {
    $tl = $s.GetTimelineProperties()
    if ($null -ne $tl) {
      $start = [double]$tl.StartTime.TotalMilliseconds
      $end = [double]$tl.EndTime.TotalMilliseconds
      $cur = [double]$tl.Position.TotalMilliseconds
      if (-not [double]::IsNaN($start) -and -not [double]::IsNaN($end) -and -not [double]::IsNaN($cur)) {
        $d = $end - $start
        if ($d -gt 0 -and $d -le 604800000 -and -not [double]::IsInfinity($d)) {
          $delta = 0.0
          if ($playing) {
            try {
              $el = ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalMilliseconds
              if ($el -gt 0 -and $el -le 604800000 -and -not [double]::IsNaN($el) -and -not [double]::IsInfinity($el)) { $delta = $el }
            } catch {}
          }
          $dur = [int64][math]::Round($d)
          $pos = [int64][math]::Round($cur - $start + $delta)
          if ($pos -lt 0) { $pos = 0 }
          if ($pos -gt $dur) { $pos = $dur }
        }
      }
    }
  } catch {}
  return [pscustomobject]@{ pos = $pos; dur = $dur }
}
function Get-SessionState($s, $info) {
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
  }
}
# Snapshot for one poll: metadata (including cached thumb) + timeline. State line is emitted only when
# metadata changes; progress line is emitted at most once per second (small JSON, no thumbnail).
function Get-LiveSnapshot {
  $sel = Select-Session
  $state = $null
  if ($null -ne $sel) {
    try { $state = Get-SessionState $sel.session $sel.info } catch { $state = $null }
  }
  if ($null -eq $state) {
    return [pscustomobject]@{
      state = [pscustomobject]@{ has = $false }
      timeline = [pscustomobject]@{ pos = [int64]0; dur = [int64]0 }
    }
  }
  return [pscustomobject]@{ state = $state; timeline = (Get-Timeline $sel.session ($state.status -eq 'playing')) }
}

function Invoke-Action([string]$cmd) {
  $sel = Select-Session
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

# Emit metadata immediately at startup, then only when it changes; emit lightweight progress ticks <= 1/s.
$script:eof = $false
$script:lastSig = ''
$script:lastPos = [int64]-1
$script:lastDur = [int64]-1
$script:lastProgressAt = [int64]0
$script:active = $false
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

  $snap = $null
  try { $snap = Get-LiveSnapshot } catch { $snap = $null }
  if ($null -eq $snap) {
    $snap = [pscustomobject]@{ state = [pscustomobject]@{ has = $false }; timeline = [pscustomobject]@{ pos = [int64]0; dur = [int64]0 } }
  }
  $state = $snap.state
  $tl = $snap.timeline
  $active = [bool]$state.has
  $thumbLen = -1
  try { if ($null -ne $state.thumb) { $thumbLen = ([string]$state.thumb).Length } } catch {}
  # Signature excludes timeline (and serializing the huge thumb): cheap change detection every tick.
  $sig = @($active, $state.status, $state.title, $state.artist, $state.album, $state.app,
    $state.canNext, $state.canPrev, $state.canPlayPause, $thumbLen) -join [char]31

  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($sig -ne $script:lastSig) {
    $script:lastSig = $sig
    $stateJson = '{"has":false,"pos":0,"dur":0}'
    if ($active) {
      $metaJson = '{"has":false}'
      try { $metaJson = ConvertTo-Json -InputObject $state -Compress -Depth 4 } catch { $metaJson = '{"has":false}' }
      $stateJson = $metaJson.TrimEnd('}') + ',"pos":' + [int64]$tl.pos + ',"dur":' + [int64]$tl.dur + '}'
    }
    [Console]::Out.WriteLine($stateJson)
    [Console]::Out.Flush()
    $script:lastPos = if ($active) { [int64]$tl.pos } else { [int64]0 }
    $script:lastDur = if ($active) { [int64]$tl.dur } else { [int64]0 }
    $script:lastProgressAt = $now
  } elseif ($active -and ($now - $script:lastProgressAt -ge 1000) -and `
      (([int64]$tl.pos -ne $script:lastPos) -or ([int64]$tl.dur -ne $script:lastDur))) {
    $script:lastPos = [int64]$tl.pos
    $script:lastDur = [int64]$tl.dur
    $script:lastProgressAt = $now
    [Console]::Out.WriteLine('{"type":"progress","pos":' + [int64]$tl.pos + ',"dur":' + [int64]$tl.dur + '}')
    [Console]::Out.Flush()
  } elseif (-not $active -and $script:lastPos -ne 0) {
    $script:lastPos = [int64]0
    $script:lastDur = [int64]0
  }
  $script:active = $active
  if ($handled) { Start-Sleep -Milliseconds 150 } elseif ($script:active) { Start-Sleep -Milliseconds 500 } else { Start-Sleep -Milliseconds 700 }
}
