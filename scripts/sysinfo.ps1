# Persistent system info channel: the main process sends commands line by line via stdin, stdout returns results line by line.
# One cold start replaces repeated powershell spawn (each cold start 300ms+, Add-Type compiling COM declarations takes even longer).
# Commands: vol (read volume) / vol! N (set volume) / bri (read brightness, outputs null if unsupported) / bri! N (set brightness) / bt (Bluetooth device count) / quit
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDevice {
  int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object aud);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceEnumerator {
  int NotImpl1();
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] public class MMDeviceEnumerator { }

public static class Audio {
  public static IAudioEndpointVolume Get() {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice device;
    enumerator.GetDefaultAudioEndpoint(0, 1, out device);
    Guid iid = typeof(IAudioEndpointVolume).GUID;
    object o;
    device.Activate(ref iid, 23, IntPtr.Zero, out o);
    return (IAudioEndpointVolume)o;
  }
  public static int GetVolume() { float f; Get().GetMasterVolumeLevelScalar(out f); return (int)Math.Round(f * 100); }
  public static void SetVolume(int v) { Get().SetMasterVolumeLevelScalar(v / 100f, Guid.Empty); }
}
'@
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $sp = $line.IndexOf(' ')
  if ($sp -lt 0) { $cmd = $line; $arg = '' } else { $cmd = $line.Substring(0, $sp); $arg = $line.Substring($sp + 1) }
  switch ($cmd) {
    'vol'  { try { [Audio]::GetVolume() } catch { 'null' } }
    'vol!' { try { [Audio]::SetVolume([int]$arg); 'ok' } catch { 'err' } }
    'bri'  {
      try {
        $b = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop) | Select-Object -First 1
        if ($null -eq $b) { 'null' } else { "$($b.CurrentBrightness)" }
      } catch { 'null' }
    }
    'bri!' {
      try {
        $m = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop) | Select-Object -First 1
        if ($null -eq $m) { 'err' }
        else {
          $v = [Math]::Max(0, [Math]::Min(100, [int]$arg))
          # Get-CimInstance 返回的 CimInstance 没有可直接调用的 WmiSetBrightness 方法（PS 5.1），必须走 Invoke-CimMethod
          $res = Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$v }
          if ($null -ne $res -and $null -ne $res.ReturnValue -and [int]$res.ReturnValue -ne 0) { 'err' } else { 'ok' }
        }
      } catch { 'err' }
    }
    'bt'   { try { @(Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction Stop).Count } catch { 'null' } }
    'net'  {
      try {
        $a = Get-NetAdapter -Physical -ErrorAction Stop |
          Where-Object { $_.InterfaceDescription -match 'Wireless|Wi-?Fi|WLAN|802' } |
          Select-Object -First 1
        if ($null -eq $a) { 'null' }
        else {
          $p = Get-NetConnectionProfile -InterfaceAlias $a.Name -ErrorAction SilentlyContinue | Select-Object -First 1
          $name = if ($p) { [string]$p.Name } else { $null }
          [pscustomobject]@{
            connected = ($a.Status -eq 'Up' -or $null -ne $p)
            ssid = $name
          } | ConvertTo-Json -Compress
        }
      } catch { 'null' }
    }
    'quit' { break }
    default { 'null' }
  }
}
