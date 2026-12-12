#requires -Version 5.1
<#
  probe-capture-affinity.ps1 -- measure what WDA_EXCLUDEFROMCAPTURE does to THIS plugin's two pixel
  oracles, before any production file depends on the answer.

  WHY A PROBE AND NOT AN ASSUMPTION. Both of the repo's pixel tests read their evidence with
  PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT): test/hud-test.ps1 C18 (the three-phase colour
  assertion) and test/overlay-test.ps1 (the sky-blue marker assertion). SetWindowDisplayAffinity is
  documented for capture paths that go through the desktop compositor; nothing documents its effect
  on PrintWindow, which asks the window itself to paint. If PrintWindow also loses the pixels, then
  adding exclusion silently turns both oracles red and the honest-looking fix breaks the very tests
  that prove the feature works. That has to be measured, not reasoned about.

  THE CAPTURE ARM IS THE PRODUCTION ONE. Read method 1 calls [WpmWin]::CaptureBitBlt out of
  src/engine/win.ps1 -- the same function Get-WpmScreenshot uses -- so "the screen read lost the
  window" here means the MODEL's screenshot loses the layer, not some BitBlt I wrote to look alike.
  Read method 2 mirrors the test oracle: GetWindowDC + CreateCompatibleDC + PrintWindow flag 2.

  WHAT THIS PROBE DELIBERATELY DOES NOT COVER.
    * It omits WS_EX_LAYERED. A layered window only paints what UpdateLayeredWindow or
      SetLayeredWindowAttributes gives it, and this probe calls neither, so adding the style here
      would test the layering path instead of the affinity path. Affinity is a per-window
      compositor flag and orthogonal to layering; the real marker/HUD windows carry LAYERED, and
      task_11/task_12 re-measure exclusion on those windows through the repo's own tests.
    * DPI is reported, not driven. The exclusion question is DPI-independent, so the probe records
      GetDpiForWindow, the physical rect and the window's awareness context, and varies none of
      them. Faking a second scale would produce a number that looks like coverage without being any.

  TIMING IS SEPARATED FROM EXCLUSION. Each arm samples the screen twice (+EarlyMs and +LateMs).
  Clear at both points is exclusion; clear early and back at late (or the reverse) is a compositor
  sync artifact that would need a DwmFlush in production rather than a design change.

  Usage (must be STA; run it on the physical console, not over a session where capture semantics
  already differ):
    powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -STA -File scripts/probe-capture-affinity.ps1
  Emits one JSON object per line and exits 0 whatever the numbers say: the numbers are the product.
#>
param(
  [int] $EarlyMs = 150,
  [int] $LateMs = 800
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')      # production capture: [WpmWin]::CaptureBitBlt / FreeHbitmap
Add-Type -AssemblyName System.Drawing

if (-not ('WpmProbeCtl' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

/// Cross-runspace channel, same trick as WpmCtl: a type compiled in the parent session is visible
/// to the STA runspace inside the same AppDomain, so a handful of volatile fields costs nothing and
/// Dispatcher.Invoke of a scriptblock never has to be attempted (measured elsewhere: 1818ms, and it
/// sometimes never returns because the pump thread is already inside Dispatcher.Run()).
public static class WpmProbeCtl
{
    public const uint Unset = 0xFFFFFFFF;   // not a valid affinity, so it doubles as "nothing requested"

    public static volatile IntPtr Hwnd = IntPtr.Zero;
    public static volatile int Ready = 0;            // 1 = shown and pumping, 2 = closed, 3 = dispatcher exited
    public static volatile int Stop = 0;
    public static volatile uint Want = Unset;        // affinity the pump must apply
    public static volatile uint Applied = Unset;     // affinity the pump has applied
    public static volatile int SetReturned = 0;      // did SetWindowDisplayAffinity return true
    public static volatile uint Readback = Unset;    // what GetWindowDisplayAffinity said right after

    // Read method 3, requested from the main thread and executed on the UI thread: RenderTargetBitmap
    // rasterises the visual tree in-process, so it never touches the compositor or a window DC at all.
    // It has to run on the dispatcher thread (Render on a visual owned by another thread throws), which
    // is why it goes through the pump instead of the main thread.
    public static volatile int WantRtb = 0;
    public static volatile int RtbDone = 0;
    // A volatile double is not legal in the CLR, so the ratio crosses as permille (0..1000, -1000 =
    // the render threw). Single writer (the pump), single reader (main), polled on a handshake.
    public static volatile int RtbPermille = -1000;
    public static string RtbError = "";

    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr h, uint affinity);
    [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint affinity);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);

    [DllImport("user32.dll")] public static extern IntPtr GetWindowDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
    [DllImport("user32.dll")] public static extern bool AreDpiAwarenessContextsEqual(IntPtr a, IntPtr b);

    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleBitmap(IntPtr dc, int w, int h);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
}
'@
}

function Emit { param($Obj) Write-Output ($Obj | ConvertTo-Json -Compress -Depth 5) }

# The probe window is solid magenta: R and B high, G low. A colour a desktop is unlikely to be
# wearing, so "did the layer reach the picture" is a one-comparison test instead of a threshold
# argument. Nine grid points, because a single centre pixel cannot tell "gone" from "moved".
function Get-MagentaRatio {
  param([System.Drawing.Bitmap] $Bmp)
  if ($null -eq $Bmp) { return -1.0 }
  $hits = 0; $n = 0
  foreach ($fx in @(0.2, 0.5, 0.8)) {
    foreach ($fy in @(0.2, 0.5, 0.8)) {
      $px = $Bmp.GetPixel([int] [Math]::Floor($Bmp.Width * $fx), [int] [Math]::Floor($Bmp.Height * $fy))
      $n += 1
      if ($px.R -gt 190 -and $px.B -gt 190 -and $px.G -lt 90) { $hits += 1 }
    }
  }
  return [Math]::Round($hits / [double] $n, 3)
}

function Read-FromScreen {
  param([int] $X, [int] $Y, [int] $W, [int] $H)
  $reason = ''
  $hbmp = [WpmWin]::CaptureBitBlt($X, $Y, $W, $H, [ref] $reason)
  if ($hbmp -eq [IntPtr]::Zero) { return @{ ratio = -1.0; error = $reason } }
  try {
    $bmp = [System.Drawing.Bitmap]::FromHbitmap($hbmp)
    try { return @{ ratio = (Get-MagentaRatio -Bmp $bmp); error = '' } } finally { $bmp.Dispose() }
  } finally { [void] [WpmWin]::FreeHbitmap($hbmp) }
}

function Read-ByPrintWindow {
  param([IntPtr] $Hwnd, [int] $W, [int] $H)
  if ($W -le 0 -or $H -le 0) { return @{ ratio = -1.0; error = 'empty rect' } }
  $dc = [WpmProbeCtl]::GetWindowDC($Hwnd)
  if ($dc -eq [IntPtr]::Zero) { return @{ ratio = -1.0; error = 'GetWindowDC failed' } }
  $mem = [IntPtr]::Zero; $hb = [IntPtr]::Zero; $old = [IntPtr]::Zero
  try {
    $mem = [WpmProbeCtl]::CreateCompatibleDC($dc)
    $hb = [WpmProbeCtl]::CreateCompatibleBitmap($dc, $W, $H)
    $old = [WpmProbeCtl]::SelectObject($mem, $hb)
    # 2 = PW_RENDERFULLCONTENT, the exact flag hud-test.ps1 and overlay-test.ps1 pass.
    if (-not [WpmProbeCtl]::PrintWindow($Hwnd, $mem, 2)) { return @{ ratio = -1.0; error = 'PrintWindow returned false' } }
    $managed = [System.Drawing.Bitmap]::FromHbitmap($hb)
    try { return @{ ratio = (Get-MagentaRatio -Bmp $managed); error = '' } } finally { $managed.Dispose() }
  } finally {
    if ($old -ne [IntPtr]::Zero) { [void] [WpmProbeCtl]::SelectObject($mem, $old) }
    if ($hb -ne [IntPtr]::Zero) { [void] [WpmProbeCtl]::DeleteObject($hb) }
    if ($mem -ne [IntPtr]::Zero) { [void] [WpmProbeCtl]::DeleteDC($mem) }
    [void] [WpmProbeCtl]::ReleaseDC($Hwnd, $dc)
  }
}

# ---- the window, on its own STA runspace (same shape as Start-WpmHud) -------------------------
$iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
$rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
$rs.ApartmentState = 'STA'
$rs.Open()
$ps = [System.Management.Automation.PowerShell]::Create()
$ps.Runspace = $rs
[void] $ps.AddScript({
  Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase
  $win = [System.Windows.Window]::new()
  $win.Title = 'WpmAffinityProbe'
  $win.WindowStyle = 'None'
  $win.ResizeMode = 'NoResize'
  $win.ShowInTaskbar = $false
  $win.ShowActivated = $false          # WPF half of NOACTIVATE: showing must not steal the foreground
  $win.Topmost = $true
  $win.Width = 240
  $win.Height = 160
  $win.Left = 80
  $win.Top = 80
  $brush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 255, 0, 255))
  $brush.Freeze()
  $win.Background = $brush
  # A real visual as Content, not an empty TextBlock: RenderTargetBitmap needs something with a size
  # to rasterise, and rendering the bare Window is not the same path the cards will use later.
  $grid = [System.Windows.Controls.Grid]::new()
  $grid.Background = $brush
  $grid.Children.Add([System.Windows.Controls.TextBlock]::new()) | Out-Null
  $win.Content = $grid
  $win.Show()

  $hwnd = [System.Windows.Interop.WindowInteropHelper]::new($win).Handle
  [WpmProbeCtl]::Hwnd = $hwnd
  # WS_EX_TOPMOST | WS_EX_NOINHERITLAYOUT | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW. No LAYERED here;
  # see the header note on what this probe deliberately does not cover.
  $bits = 0x00000008 -bor 0x00000010 -bor 0x00000020 -bor 0x00000080
  try { [void] [WpmWin]::AddExStyles($hwnd, $bits) } catch { }

  $timer = [System.Windows.Threading.DispatcherTimer]::new()
  $timer.Interval = [TimeSpan]::FromMilliseconds(25)
  $timer.Add_Tick({
    $want = [WpmProbeCtl]::Want
    if ($want -ne [WpmProbeCtl]::Unset -and $want -ne [WpmProbeCtl]::Applied) {
      $ok = [WpmProbeCtl]::SetWindowDisplayAffinity([WpmProbeCtl]::Hwnd, $want)
      $rb = [uint32] 0
      [void] [WpmProbeCtl]::GetWindowDisplayAffinity([WpmProbeCtl]::Hwnd, [ref] $rb)
      [WpmProbeCtl]::SetReturned = $(if ($ok) { 1 } else { 0 })
      [WpmProbeCtl]::Readback = $rb
      [WpmProbeCtl]::Applied = $want
      [WpmProbeCtl]::Want = [WpmProbeCtl]::Unset
    }
    if ([WpmProbeCtl]::WantRtb -ne [WpmProbeCtl]::RtbDone) {
      try {
        $cw = [int] [Math]::Max(1, $win.Content.ActualWidth)
        $chh = [int] [Math]::Max(1, $win.Content.ActualHeight)
        # Pbgra32, not Bgra32: RenderTargetBitmap's constructor rejects Bgra32 outright (measured --
        # "this operation does not support the Bgra32 PixelFormat"), and the pre-multiplied format is
        # what WPF rasterises into.
        $rtb = [System.Windows.Media.Imaging.RenderTargetBitmap]::new($cw, $chh, 96, 96,
          [System.Windows.Media.PixelFormats]::Pbgra32)
        $rtb.Render($win.Content)
        # RenderTargetBitmap is a BitmapSource, not a System.Drawing.Bitmap: it has no GetPixel. The
        # pixels come out through CopyPixels into a B-G-R-A byte array (Pbgra32 order).
        $stride = $cw * 4
        $buf = New-Object byte[] ($stride * $chh)
        $rtb.CopyPixels([System.Windows.Int32Rect]::Empty, $buf, $stride, 0)
        $hits = 0; $n = 0
        foreach ($fx in @(0.2, 0.5, 0.8)) {
          foreach ($fy in @(0.2, 0.5, 0.8)) {
            $i = ([int] [Math]::Floor($chh * $fy)) * $stride + ([int] [Math]::Floor($cw * $fx)) * 4
            $n += 1
            if ($buf[$i + 2] -gt 190 -and $buf[$i] -gt 190 -and $buf[$i + 1] -lt 90) { $hits += 1 }
          }
        }
        [WpmProbeCtl]::RtbPermille = [int] [Math]::Round(1000.0 * $hits / [double] $n)
        [WpmProbeCtl]::RtbError = ""
      } catch { [WpmProbeCtl]::RtbPermille = -1000; [WpmProbeCtl]::RtbError = $_.Exception.Message }
      [WpmProbeCtl]::RtbDone = [WpmProbeCtl]::WantRtb
    }
    if ([WpmProbeCtl]::Stop -eq 1) {
      $timer.Stop(); [WpmProbeCtl]::Ready = 2; $win.Close()
      # Dispatcher.Run() does not return when the last window closes (there is no Application object
      # driving a ShutdownMode here), and without this the runspace thread outlives the script: the
      # first run of this probe left a 15-thread powershell.exe alive with MainWindowHandle 0.
      # ExitAllFrames is called on the dispatcher thread because the tick IS that thread.
      [System.Windows.Threading.Dispatcher]::ExitAllFrames()
    }
  })
  $timer.Start()
  [WpmProbeCtl]::Ready = 1
  [System.Windows.Threading.Dispatcher]::Run()
  [WpmProbeCtl]::Ready = 3
})
[void] $ps.BeginInvoke()

$deadline = (Get-Date).AddSeconds(15)
while ([WpmProbeCtl]::Ready -ne 1 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 50 }
if ([WpmProbeCtl]::Ready -ne 1) {
  Emit @{ event = 'fatal'; error = 'probe window never became ready' }
  $ps.Stop(); $ps.Dispose(); $rs.Close(); $rs.Dispose(); return
}

$h = [WpmProbeCtl]::Hwnd
$rect = [WpmProbeCtl+RECT]::new()
[void] [WpmProbeCtl]::GetWindowRect($h, [ref] $rect)
$dpi = [WpmProbeCtl]::GetDpiForWindow($h)
$w = $rect.Right - $rect.Left
$hh = $rect.Bottom - $rect.top

$aware = 'unknown'
$ctx = [WpmProbeCtl]::GetWindowDpiAwarenessContext($h)
foreach ($pair in @(
  @{ name = 'unaware'; v = [IntPtr] (-1) },
  @{ name = 'system-aware'; v = [IntPtr] (-2) },
  @{ name = 'per-monitor'; v = [IntPtr] (-3) },
  @{ name = 'per-monitor-v2'; v = [IntPtr] (-4) })) {
  if ([WpmProbeCtl]::AreDpiAwarenessContextsEqual($ctx, $pair.v)) { $aware = $pair.name; break }
}

$build = [Environment]::OSVersion.Version.Build
Emit @{ event = 'env'; build = $build; hwnd = [int64] $h; rect = @($rect.Left, $rect.Top, $rect.Right, $rect.Bottom)
       w = $w; h = $hh; dpi = $dpi; awareness = $aware; exStyle = ('0x{0:x8}' -f [WpmProbeCtl]::GetWindowLong($h, -20))
       isWindow = [WpmProbeCtl]::IsWindow($h); affinityExpected = ($build -ge 19041) }

# ---- three arms: baseline, excluded, restored -------------------------------------------------
$rows = @()
foreach ($arm in @(
  @{ name = 'A-none'; want = 0 },
  @{ name = 'B-exclude'; want = 17 },
  @{ name = 'C-restored'; want = 0 })) {

  [WpmProbeCtl]::Want = [uint32] $arm.want
  $spin = (Get-Date).AddSeconds(3)
  while ([WpmProbeCtl]::Applied -ne [uint32] $arm.want -and (Get-Date) -lt $spin) { Start-Sleep -Milliseconds 20 }

  Start-Sleep -Milliseconds $EarlyMs
  $s1 = Read-FromScreen -X $rect.Left -Y $rect.Top -W $w -H $hh
  $p1 = Read-ByPrintWindow -Hwnd $h -W $w -H $hh
  Start-Sleep -Milliseconds ($LateMs - $EarlyMs)
  $s2 = Read-FromScreen -X $rect.Left -Y $rect.Top -W $w -H $hh
  $p2 = Read-ByPrintWindow -Hwnd $h -W $w -H $hh

  $rb = [uint32] 0
  [void] [WpmProbeCtl]::GetWindowDisplayAffinity($h, [ref] $rb)

  # Read method 3: in-process visual rasterisation, run on the UI thread through the pump.
  [WpmProbeCtl]::WantRtb = [WpmProbeCtl]::WantRtb + 1
  $spin = (Get-Date).AddSeconds(3)
  while ([WpmProbeCtl]::RtbDone -ne [WpmProbeCtl]::WantRtb -and (Get-Date) -lt $spin) { Start-Sleep -Milliseconds 20 }
  $rtbRatio = [Math]::Round([double] [WpmProbeCtl]::RtbPermille / 1000.0, 3)
  $rtbErr = [WpmProbeCtl]::RtbError

  $row = @{ arm = $arm.name; want = $arm.want; setReturned = [bool] [WpmProbeCtl]::SetReturned
           affinityReadback = [int] $rb
           screenEarly = $s1.ratio; screenLate = $s2.ratio; screenError = $s1.error
           pwEarly = $p1.ratio; pwLate = $p2.ratio; pwError = $p1.error
           rtb = $rtbRatio; rtbError = $rtbErr
           screenHasWindow = ($s2.ratio -gt 0.5); pwHasWindow = ($p2.ratio -gt 0.5)
           rtbHasWindow = ($rtbRatio -gt 0.5) }
  $rows += $row
  Emit (@{ event = 'arm' } + $row)
}

# ---- the verdict, computed from the arms rather than asserted about them ----------------------
$a = $rows | Where-Object { $_.arm -eq 'A-none' }
$b = $rows | Where-Object { $_.arm -eq 'B-exclude' }
$c = $rows | Where-Object { $_.arm -eq 'C-restored' }

$rigValid = ($a.screenHasWindow -and $a.pwHasWindow -and $a.rtbHasWindow) -and ($c.screenHasWindow -and $c.pwHasWindow)
$exclWorks = ($b.affinityReadback -eq 17) -and (-not $b.screenHasWindow)
$oracleSurvives = $b.pwHasWindow
$flipFlop = (($b.screenEarly -gt 0.5) -ne ($b.screenLate -gt 0.5))
$rtbSurvives = $b.rtbHasWindow

Emit @{ event = 'summary'; rigValid = $rigValid; exclusionWorks = $exclWorks;
       printWindowOracleSurvives = $oracleSurvives; renderTargetBitmapSurvives = $rtbSurvives;
       compositorSyncArtifact = $flipFlop
       planGate = @{ optionAUsable = ($exclWorks -and $oracleSurvives -and -not $flipFlop)
                   oracleMustMoveToRenderTargetBitmap = ($exclWorks -and -not $oracleSurvives -and $rtbSurvives)
                   noOracleLeft = ($exclWorks -and -not $oracleSurvives -and -not $rtbSurvives)} }

if (-not $rigValid) { Write-Warning 'rig invalid: an arm that cannot see its own window proves nothing -- fix the probe before believing arm B' }

[WpmProbeCtl]::Stop = 1
$deadline = (Get-Date).AddSeconds(5)
while ([WpmProbeCtl]::Ready -lt 3 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 50 }
$ps.Stop()
$ps.Dispose()
$rs.Close()
$rs.Dispose()
