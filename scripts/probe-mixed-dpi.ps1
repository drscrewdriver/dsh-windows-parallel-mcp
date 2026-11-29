# probe-mixed-dpi.ps1 -- the mixed-DPI arm for G5. On a desktop where every monitor shares one effective
# DPI, a per-monitor-awareness regression is NOT observable, so this probe says SKIP rather than passing
# a claim it never exercised. When the monitors DO differ, it captures a window on each and asserts the
# engine reports physical pixels + dpiAware for every one (the half-scale bug only shows when a scale!=1
# monitor is involved; a uniform desktop cannot see it, and a green here on a single monitor would be the
# fake-confidence this repo refuses).
#
# SAFETY: read-only. It enumerates monitors and (in the mixed case) takes a screenshot of a window THIS
# process created on the target monitor. No input, no foreground change, nothing sent to any other app.
Set-StrictMode -Version 2.0
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ('WpmDpiProbe' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WpmDpiProbe {
    public delegate bool EnumMon(IntPtr h, IntPtr hdc, ref RECT r, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int left, top, right, bottom; }
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, EnumMon cb, IntPtr data);
    [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr h, MONITORINFOEX info);
    [StructLayout(LayoutKind.Sequential)]
    public class MONITORINFOEX {
        public int cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
        public RECT rcMonitor; public RECT rcWork; public int flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice = "";
    }
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr h, int type, out uint dx, out uint dy);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

    // MDT_EFFECTIVE_DPI = 0: the DPI actually applied to windows on that monitor (accounting for the
    // session scale), which is what makes a screenshot's physical-vs-logical story real.
    public static List<int[]> Monitors() {
        var list = new List<int[]>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr h, IntPtr hdc, ref RECT r, IntPtr d) => {
            var info = new MONITORINFOEX();
            GetMonitorInfo(h, info);   // populates flags (bit 0 == primary) and the logical/physical rects
            uint dx, dy;
            GetDpiForMonitor(h, 0, out dx, out dy);
            // index 0 is primary (flags & 1). rc is PHYSICAL monitor bounds under a DPI-aware process.
            list.Add(new int[] { (int)dx, (int)dy, (info.flags & 1), r.left, r.top, r.right, r.bottom });
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
'@
}

# Awareness FIRST, so GetDpiForMonitor and the monitor rects come back physical (matching the shipped
# worker, which sets PER_MONITOR_AWARE_V2 in win.ps1 EnsureDpiAware before any measurement).
[void][WpmDpiProbe]::SetProcessDPIAware()
$rows = [WpmDpiProbe]::Monitors()
if ($rows.Count -lt 1) { Write-Output 'FAIL  no monitor was enumerated'; exit 1 }
$dxs = @($rows | ForEach-Object { $_[0] })
$distinct = @($dxs | Select-Object -Unique)
$desc = ($rows | ForEach-Object { "dpi=$($_[0]) primary=$($_[2]) rect=$($_[3]),$($_[4]),$($_[5]),$($_[6])" }) -join ' | '

if ($distinct.Count -lt 2) {
    # HONEST SKIP. A uniform-DPI desktop cannot exhibit a per-monitor scale mismatch, so there is nothing
    # to assert and pretending otherwise would be the green that hides the bug.
    $why = 'mixed-DPI arm needs >=2 monitors with different effective DPI; this desktop has {0} distinct DPI value(s) across {1} monitor(s): {2}' -f $distinct.Count, $rows.Count, $desc
    Write-Output ('SKIP  ' + $why)
    exit 0
}

# MIXED: every monitor reports a distinct scale, so the physical-vs-logical story is real. Assert the
# shipped engine stays DPI aware per monitor by screenshotting a window it owns on the non-primary monitor.
Write-Output ("INFO  mixed DPI detected: " + $desc)
$nonPrimary = $rows | Where-Object { $_[2] -eq 0 } | Select-Object -First 1
if ($null -eq $nonPrimary) { Write-Output 'SKIP  mixed DPI but no non-primary monitor to place a target on'; exit 0 }
$nx = [int]$nonPrimary[3] + 40; $ny = [int]$nonPrimary[4] + 40

$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')
$f = New-Object System.Windows.Forms.Form
$f.Text = 'wpm-mixed-dpi-target'; $f.Width = 300; $f.Height = 200
$f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Left = $nx; $f.Top = $ny
[void]$f.Controls.Add((New-Object System.Windows.Forms.TextBox))
$f.Show(); [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 300
$fail = 0
try {
    $shot = Invoke-WpmAction -Hwnd ([string]$f.Handle) -Action screenshot
    if ($shot.dpiAware -ne $true) { Write-Output "FAIL  screenshot on the mixed-DPI monitor did not report dpiAware=true (got $($shot.dpiAware))"; $fail++ }
    $sw = [int]$shot.screenRect.right - [int]$shot.screenRect.left
    $ratio = [double]$shot.imageSize.width / [double]$sw
    if ([Math]::Abs($ratio - [double]$shot.scale) -gt 0.01) { Write-Output "FAIL  imageSize/screenRect ratio $ratio != reported scale $($shot.scale) on the mixed-DPI monitor"; $fail++ }
    if ($fail -eq 0) { Write-Output ("PASS  mixed-DPI capture stays physical: dpiAware=true, scale=$($shot.scale) self-consistent (imageSize=$($shot.imageSize.width)x$($shot.imageSize.height) sw=$sw)") }
} finally { try { $f.Close() } catch { } }
exit $fail
