param([string]$ListJson, [string]$OutDir)

# Extract real application icons at 256x256 PNG.
# The old version used Icon.ExtractAssociatedIcon(), which only returns a 32x32
# image, then stretched it to 64x64. The UI shows Dock tiles at 62px inside a
# zoomed stage (and on high-DPI screens), so a 32px source looked blurry.
# Strategy: ask Windows for the largest icon frame available in the executable /
# icon library referenced by the .lnk, preferring the 256px PNG-compressed frame
# that modern apps ship. Fall back through .NET frame selection and the legacy
# associated icon, always rendering into a 256x256 transparent canvas.
#
# stdout MUST contain only the JSON map; main.js parses it directly.

Add-Type -AssemblyName System.Drawing
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$SIZE = 256
$apps = Get-Content $ListJson -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }

# PrivateExtractIconsW can return an HICON at any requested size and honours the
# icon index stored in a shortcut (IconLocation). Compile only when allowed.
$hasPrivate = $false
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MateTVIconApi {
  [DllImport("user32.dll", EntryPoint = "PrivateExtractIconsW", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern int PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, int[] ids, int count, int flags);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool DestroyIcon(IntPtr icon);
}
'@ -ErrorAction Stop
  $hasPrivate = $true
} catch { $hasPrivate = $false }

$shell = New-Object -ComObject WScript.Shell
$results = @{}

function Resolve-IconSource([string]$lnk) {
  $file = $lnk
  $index = 0
  try {
    $sc = $shell.CreateShortcut($lnk)
    if ($sc.TargetPath -and (Test-Path -LiteralPath $sc.TargetPath)) { $file = $sc.TargetPath }
    $loc = $sc.IconLocation
    if ($loc) {
      $comma = $loc.LastIndexOf(',')
      if ($comma -ge 0) {
        $p = $loc.Substring(0, $comma).Trim()
        $n = 0
        if ([int]::TryParse($loc.Substring($comma + 1).Trim(), [ref]$n)) { $index = $n }
        if ($p -and (Test-Path -LiteralPath $p)) { $file = $p }
      } elseif (Test-Path -LiteralPath $loc) {
        $file = $loc
      }
    }
  } catch {}
  if (-not (Test-Path -LiteralPath $file)) { $file = $lnk }
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  return @{ File = $file; Index = $index }
}

function Get-IconBitmap([string]$file, [int]$index) {
  $bmp = $null

  # 1) Win32: request a 256x256 frame. Windows picks the closest native frame
  #    (often a PNG-compressed 256px image) instead of the 32px shell icon.
  if ($hasPrivate) {
    foreach ($sz in @(256, 128, 64, 48, 32)) {
      try {
        $handles = New-Object IntPtr[] 1
        $ids = New-Object int[] 1
        $n = [MateTVIconApi]::PrivateExtractIcons($file, $index, $sz, $sz, $handles, $ids, 1, 0)
        if ($n -gt 0 -and $handles[0] -ne [IntPtr]::Zero) {
          $ico = [System.Drawing.Icon]::FromHandle($handles[0])
          $bmp = $ico.ToBitmap()
          $ico.Dispose()
          [MateTVIconApi]::DestroyIcon($handles[0]) | Out-Null
          if ($bmp.Width -gt 0) { return $bmp }
          $bmp.Dispose(); $bmp = $null
        }
      } catch { if ($bmp) { $bmp.Dispose(); $bmp = $null } }
    }
  }

  # 2) .NET frame selection (works for .ico and many executables).
  try {
    $ico = [System.Drawing.Icon]::new($file, [System.Drawing.Size]::new($SIZE, $SIZE))
    $bmp = $ico.ToBitmap()
    $ico.Dispose()
    if ($bmp.Width -gt 0) { return $bmp }
    $bmp.Dispose(); $bmp = $null
  } catch {}

  # 3) Legacy fallback: shell associated icon (32x32).
  try {
    $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($file)
    if ($ico) { $bmp = $ico.ToBitmap(); $ico.Dispose() }
  } catch {}

  return $bmp
}

foreach ($a in $apps) {
  try {
    $out = Join-Path $OutDir ($a.id + '.png')
    if (Test-Path -LiteralPath $out) { $results[$a.id] = $out; continue }

    $src = Resolve-IconSource $a.path
    if (-not $src) { continue }
    $bmp = Get-IconBitmap $src.File $src.Index
    if (-not $bmp) { continue }

    $canvas = New-Object System.Drawing.Bitmap $SIZE, $SIZE, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($canvas)
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 0, $SIZE, $SIZE))
    $g.Dispose()

    $canvas.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $canvas.Dispose()
    $bmp.Dispose()
    $results[$a.id] = $out
  } catch {}
}

$results | ConvertTo-Json -Compress
