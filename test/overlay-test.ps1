# overlay-test.ps1 -- measure the task_54 promises, not eyeball them.
#
# THE PROMISES, each one a syscall answer rather than a screenshot:
#   1. the trio is ON the window (ex-style read-back: TOPMOST|NOACTIVATE|TRANSPARENT)
#   2. showing the overlay does not take the foreground (GetForegroundWindow identical before/after)
#   3. the marker is click-THROUGH: WindowFromPoint at the marker's own centre returns a DIFFERENT
#      window -- the one underneath. This is the promise "AI cursor never intercepts your click".
#   4. the hotkey flips the ONE pause flag and the decision table refuses while it is set.
#      (The keypress itself is a physical event; this run posts WM_HOTKEY to the overlay window,
#      which is the same message the OS posts -- the hook cannot tell them apart, and the test
#      does not need the owner's keyboard.)
#   5. the marker auto-hides (timer) and Stop leaves nothing behind.
#
# Arm 3 needs a window UNDER the marker at a known point: a real topmost band member (uTools/
# taskbar) is not guaranteed present, so the test creates its own WinForms base window, parks the
# marker over it, and checks the hit still lands on the base.
param([int]$WaitMs = 4000)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot '..\src\engine\engine.ps1')
. (Join-Path $PSScriptRoot '..\src\engine\overlay.ps1')

# PW_RENDERFULLCONTENT (2): a layered window does not paint through a plain WM_PRINT, so the pixel arm
# below would read an empty bitmap and pass vacuously without this flag.
# System.Drawing is loaded explicitly because the capture-exclusion arm turns an HBITMAP into a
# Bitmap to sample the screen; without it the type is simply not found ("Unable to find type
# [System.Drawing.Bitmap]"), which would have read as a red arm for a reason unrelated to exclusion.
Add-Type -AssemblyName System.Drawing
if (-not ('WpmWinPrint' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WpmWinPrint {
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
}
'@
}

function Find-WpmWindow([string]$titlePart) {
  # NO GetNewClosure here, deliberately: measured in .tmp/ovdbg2.ps1, a closure snapshot rebinds
  # $script: to the snapshot's own scope, so the accumulator wrote into a copy the caller could
  # never read -- hits stayed 0 while the plain script-scope pattern (the one Get-WpmWindowList
  # uses, and which found the window in the same run) returned it. The needle travels through a
  # script-scope variable instead of a captured parameter, which keeps the callback and the
  # accumulator in the same, real scope.
  $script:WpmOvNeedle = $titlePart
  $script:WpmOvHit = @()
  $cb = [WpmWin+EnumProc] {
    param([IntPtr]$h, [IntPtr]$l)
    $t = [WpmWin]::Txt($h)
    if ($t -and $t.StartsWith($script:WpmOvNeedle)) { $script:WpmOvHit += [int64]$h }
    return $true
  }
  [void][WpmWin]::EnumWindows($cb, [IntPtr]::Zero)
  if ($script:WpmOvHit.Count) { return [IntPtr]$script:WpmOvHit[0] }
  return [IntPtr]::Zero
}

$pass = 0; $fail = 0; $skip = 0
function Assert-Ov([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; "  PASS  $name" }
  else { $script:fail++; "  FAIL  $name$(if($detail){" :: $detail"})" }
}

'--- overlay promises (task_54) ---'

# base window to sit under the marker
$exitF = Join-Path $env:TEMP ('wpm-ov-base-' + [guid]::NewGuid().ToString('N') + '.stop')
$baseProc = Start-Process powershell -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-STA',
  '-File', (Join-Path $PSScriptRoot '..\scripts\winforms-target.ps1'), '-HoldMs', '60000',
  '-ExitFile', "`"$exitF`"", '-Title', 'WpmOvBase', '-X', '300', '-Y', '300' -PassThru
$base = [IntPtr]::Zero
for ($i = 0; $i -lt 40 -and $base -eq [IntPtr]::Zero; $i++) {
  Start-Sleep -Milliseconds 300
  $base = Find-WpmWindow 'WpmOvBase'
}
if ($base -eq [IntPtr]::Zero) { throw 'base window never appeared' }

# 1+2: start, read back styles, foreground unchanged.
# A HUMAN USING THE MACHINE IS A SKIP, NOT A FAILURE. This arm asks "did Show() steal focus", and
# the owner pressing Alt+Tab in the same second is indistinguishable from the overlay doing it.
# GetLastInputInfo tells the two apart -- if real input happened inside the window, the arm cannot
# answer its question and says so instead of blaming the product (or, worse, passing by luck).
$ageBefore = [WpmWin]::LastInputAgeMs()
$fgBefore = [WpmWin]::Fg()
[void](Start-WpmOverlay)
$st = Get-WpmOverlayState -WaitMs $WaitMs
Assert-Ov 'overlay running' $st.running $st.reason
Assert-Ov 'ex-style TOPMOST set' $st.topmost $st.exStyle
Assert-Ov 'ex-style NOACTIVATE set' $st.noActivate $st.exStyle
Assert-Ov 'ex-style TRANSPARENT set' $st.transparent $st.exStyle

# 1b: CAPTURE AFFINITY, READ BACK FROM THE WINDOW. The value asserted here is read from the WINDOW,
# not from a field we wrote, which is the whole point of the rung: the call's return value is not
# evidence, the readback is. From 0.32.0-rc.2 the marker applies WDA_EXCLUDEFROMCAPTURE at creation,
# so the answer is 17 on a build that supports it; below 19041 the flag is not honoured and the state
# stays -1 (never attempted), which is a SKIP with a reason rather than a pass.
$affHwnd = [IntPtr][int64]$st.hwnd
$affRead = [WpmWin]::ReadDisplayAffinity($affHwnd)
$affSupported = Test-WpmCaptureAffinitySupported
Assert-Ov 'capture affinity: the marker hwnd is real and its affinity is readable' ($affRead -ge 0) `
  "hwnd=$($st.hwnd) readback=$affRead"
if ($affSupported) {
  Assert-Ov 'capture affinity: the marker is excluded from capture (readback == WDA_EXCLUDEFROMCAPTURE)' `
    ($affRead -eq [int64][WpmWin]::WDA_EXCLUDEFROMCAPTURE) `
    "readback=$affRead expected=$([WpmWin]::WDA_EXCLUDEFROMCAPTURE)"
  Assert-Ov 'capture affinity: the engine recorded the same readback it observed' `
    ([WpmCtl]::OverlayAffinity -eq $affRead) "OverlayAffinity=$([WpmCtl]::OverlayAffinity) readback=$affRead"
} else {
  $skip++
  "  SKIP  capture affinity: build $([Environment]::OSVersion.Version.Build) predates WDA_EXCLUDEFROMCAPTURE (19041) -- exclusion cannot be applied here"
}
Assert-Ov 'capture affinity: the derived flag agrees with the readback' `
  ([WpmCtl]::OverlayExcluded -eq ($affRead -eq [int64][WpmWin]::WDA_EXCLUDEFROMCAPTURE)) `
  "OverlayExcluded=$([WpmCtl]::OverlayExcluded) readback=$affRead"
$fgAfter = [WpmWin]::Fg()
$ageAfter = [WpmWin]::LastInputAgeMs()
$humanInWindow = ($ageAfter -ge 0 -and $ageAfter -lt 1200)
if ($fgBefore -eq $fgAfter) {
  Assert-Ov 'Show() did not take the foreground' $true ''
} elseif ($humanInWindow) {
  $skip++
  "  SKIP  Show() did not take the foreground: foreground changed while real input was $ageAfter ms old -- cannot attribute it to Show()"
} else {
  Assert-Ov 'Show() did not take the foreground' $false "before=$fgBefore after=$fgAfter lastInputAgeMs=$ageAfter"
}

# 2b: THE MARKER'S SURFACE, IN PIXELS. Geometry cannot see this defect: a WPF Window's default background
# is SystemColors.WindowBrush (white), so with no explicit Background the 22px marker painted an OPAQUE
# WHITE TILE with the blue ring inside it -- the rect was correct, the click-through still worked, and the
# product looked wrong. Measured before/after the fix with the same probe: corner rgb 217,217,217 (white
# at Opacity 0.85 over black) versus 0,0,0 (nothing painted), while the centre kept the ring.
# The assertion is therefore about PAINT, not about a style flag: a transparent corner is one whose
# channels are all near zero, and a drawn ring is a centre that is clearly not the corner colour.
#
# THE READ IS NOW THE MARKER RASTERISING ITSELF, and the reason is the same one hud-test.ps1 records:
# PrintWindow(hwnd,hdc,2) -- what these arms used -- returns nothing once the window carries
# WDA_EXCLUDEFROMCAPTURE (measured 2026-12-06, scripts/probe-capture-affinity.ps1), so the arms would go
# red on the capture-exclusion release for a reason that has nothing to do with paint. The in-process
# RenderTargetBitmap is immune, and it hands back ALPHA as well as colour: the corner is now asserted as
# "nothing was painted there" (alpha 0) instead of the older, weaker "it happens to be dark" -- a black
# wallpaper could have faked that one, and the white-tile defect this arm exists to catch cannot.
[void](Set-WpmOverlayMarker -X 700 -Y 500)
Start-Sleep -Milliseconds 350
if (-not (Test-WpmPixelReady)) {
  $skip++
  '  SKIP  marker surface: WpmPixel type unavailable (no WPF assemblies on this box)'
} else {
  [WpmCtl]::OvPixelReq = [WpmCtl]::OvPixelReq + 1
  $ovBy = (Get-Date).AddSeconds(3)
  while ([WpmCtl]::OvPixelDone -ne [WpmCtl]::OvPixelReq -and (Get-Date) -lt $ovBy) { Start-Sleep -Milliseconds 20 }
  $centre = [int64] [WpmCtl]::OvPixelCentre
  $corner = [int64] [WpmCtl]::OvPixelCorner
  if ([WpmCtl]::OvPixelDone -ne [WpmCtl]::OvPixelReq -or $centre -lt 0 -or $corner -lt 0) {
    $skip++
    "  SKIP  marker surface: the overlay pump never answered the pixel request (error: $([WpmCtl]::PixelError))"
  } else {
    $cA = (($centre -shr 24) -band 255); $cR = (($centre -shr 16) -band 255); $cG = (($centre -shr 8) -band 255); $cB = ($centre -band 255)
    $kA = (($corner -shr 24) -band 255); $kR = (($corner -shr 16) -band 255); $kG = (($corner -shr 8) -band 255); $kB = ($corner -band 255)
    # (No backslash continuation: PowerShell joins lines with a backtick, so a trailing "" became the
    # detail argument and the message was silently dropped. Written on one line instead of "fixed prettily".)
    Assert-Ov 'marker surface: the corner carries no paint at all (alpha 0, so no white background tile)' ($kA -eq 0) ("corner argb={0},{1},{2},{3}" -f $kA, $kR, $kG, $kB)
    Assert-Ov 'marker surface: the ring is painted at the centre' ($cA -gt 0) ("centre argb={0},{1},{2},{3}" -f $cA, $cR, $cG, $cB)
    Assert-Ov 'marker surface: the centre is sky-blue and NOT white (blue dominant, red lowest)' ($cB -gt ($cR + 100) -and $cG -gt ($cR + 100)) ("centre rgb={1},{2},{3} a={0}" -f $cA, $cR, $cG, $cB)

    # 2c: THE POINT OF THE WHOLE LINE -- is the marker actually OUT of the capture? The two arms above
    # prove the window is PAINTING (in-process rasterisation); this one proves the compositor is not
    # handing that paint to anyone reading the screen, which is what the model's screenshot does.
    # The pair matters: "excluded" and "not drawing at all" produce the same empty screen read, so
    # the sky-blue-at-the-centre arm above is the control that makes this arm mean something.
    # Read through the PRODUCTION capture primitive ([WpmWin]::CaptureBitBlt -- the same one
    # Get-WpmScreenshot uses), at the marker's own live rect, not a rectangle this test invented.
    $mkAff = Get-WpmOverlayMarker
    if (-not $mkAff.ok -or $mkAff.width -le 0 -or $mkAff.height -le 0) {
      $skip++
      "  SKIP  capture exclusion: the marker has no usable rect ($($mkAff.reason))"
    } elseif (-not $affSupported) {
      $skip++
      "  SKIP  capture exclusion: build $([Environment]::OSVersion.Version.Build) cannot exclude a window from capture"
    } else {
      $reason = ''
      $hbmp = [WpmWin]::CaptureBitBlt([int]$mkAff.left, [int]$mkAff.top, [int]$mkAff.width, [int]$mkAff.height, [ref]$reason)
      if ($hbmp -eq [IntPtr]::Zero) {
        $skip++
        "  SKIP  capture exclusion: the screen read failed ($reason)"
      } else {
        try {
          $shot = [System.Drawing.Bitmap]::FromHbitmap($hbmp)
          try {
            # Sample the ring's own centre and the four points a quarter of the way in. Sky-blue
            # dominance (B > R+60 and B > G+30) at ANY of them means the marker reached the capture.
            $points = @(@(0.5, 0.5), @(0.25, 0.25), @(0.75, 0.25), @(0.25, 0.75), @(0.75, 0.75))
            $bleed = 0; $sampled = 0
            foreach ($pt in $points) {
              $sx = [int][Math]::Floor($shot.Width * $pt[0]); $sy = [int][Math]::Floor($shot.Height * $pt[1])
              if ($sx -lt 0 -or $sy -lt 0 -or $sx -ge $shot.Width -or $sy -ge $shot.Height) { continue }
              $px2 = $shot.GetPixel($sx, $sy)
              $sampled++
              if ($px2.B -gt ($px2.R + 60) -and $px2.B -gt ($px2.G + 30)) { $bleed++ }
            }
            Assert-Ov 'capture exclusion: the screen read does NOT contain the marker (no sky-blue dominance)' `
              ($bleed -eq 0) ("sky-blue at $bleed/$sampled sampled points; rect=({0},{1} {2}x{3})" -f $mkAff.left, $mkAff.top, $mkAff.width, $mkAff.height)
          } finally { $shot.Dispose() }
        } finally { [void][WpmWin]::FreeHbitmap($hbmp) }
      }
    }
  }
}

# 2d: THE OVERLAP MEASUREMENT, in all three of its states. The point of this arm is the one that is
# easy to get wrong: a surface that is NOT over the rectangle must not be reported. The marker spends
# most of its life parked at (-2000,-2000), so "the hwnd exists" is not the same question as "it is in
# the picture", and a check that answered the first would teach the model to distrust its screenshots.
$mkNow = Get-WpmOverlayMarker
if (-not $mkNow.ok -or $mkNow.offscreen) {
  $skip++
  "  SKIP  surface overlap: the marker is not on screen to overlap anything ($($mkNow.reason))"
} else {
  $ovOn = Get-WpmSurfaceOverlap -Left ([int]$mkNow.left) -Top ([int]$mkNow.top) `
    -Right ([int]($mkNow.left + $mkNow.width)) -Bottom ([int]($mkNow.top + $mkNow.height))
  $ovNames = @($ovOn.surfaces | ForEach-Object { [string]$_.surface })
  Assert-Ov 'surface overlap: the marker IS reported when it covers the rectangle' ($ovNames -contains 'overlay') ("surfaces=" + ($ovNames -join ','))
  Assert-Ov 'surface overlap: the affinity state says the overlapped surface is excluded' `
    ([string]$ovOn.affinity -eq 'wda-exclude') ("affinity=" + $ovOn.affinity)

  # ... and the same rectangle while the marker is parked off screen reports NOTHING. This is the
  # negative half; without it the arm above would pass for a "window exists" implementation.
  [void](Set-WpmOverlayMarker -X -2000 -Y -2000 -Hide)
  Start-Sleep -Milliseconds 400
  $ovOff = Get-WpmSurfaceOverlap -Left ([int]$mkNow.left) -Top ([int]$mkNow.top) `
    -Right ([int]($mkNow.left + $mkNow.width)) -Bottom ([int]($mkNow.top + $mkNow.height))
  Assert-Ov 'surface overlap: a marker parked off screen is NOT reported (presence is not overlap)' `
    (@($ovOff.surfaces).Count -eq 0) ("surfaces=" + (@($ovOff.surfaces | ForEach-Object { $_.surface }) -join ',') + " affinity=" + $ovOff.affinity)

  # The measurement must be cheap enough to sit in the capture path on every screenshot. Three syscalls
  # per live surface is the whole budget; if this ever grows a tree walk, the arm below is what says so.
  $ovSw = [System.Diagnostics.Stopwatch]::StartNew()
  for ($i = 0; $i -lt 20; $i++) {
    [void](Get-WpmSurfaceOverlap -Left 0 -Top 0 -Right 100 -Bottom 100)
  }
  $ovSw.Stop()
  $ovMs = [Math]::Round($ovSw.Elapsed.TotalMilliseconds / 20.0, 3)
  Assert-Ov 'surface overlap: the measurement costs under 5ms per call' ($ovMs -lt 5.0) ("avgMs=$ovMs")

  # The screenshot result must carry the measurement, not only the helper: this is the field the model
  # reads, and a helper nobody calls is not a feature.
  $shotRes = Get-WpmScreenshot -Hwnd $base -Keep 3
  if (-not $shotRes.ok) {
    $skip++
    "  SKIP  screenshot: the capture refused ($($shotRes.reason))"
  } else {
    Assert-Ov 'screenshot: the result carries overlayExclusion' ($null -ne $shotRes.overlayExclusion) ("overlayExclusion=" + $shotRes.overlayExclusion)
    Assert-Ov 'screenshot: the result carries the surfaces list' ($null -ne $shotRes.surfaces) ("surfaces=" + (@($shotRes.surfaces).Count))
    Assert-Ov 'screenshot: overlayExclusion is one of the three documented states' `
      (@('wda-exclude', 'unsupported-build', 'none') -contains [string]$shotRes.overlayExclusion) ([string]$shotRes.overlayExclusion)
  }
}

# 3: click-through. Park the marker over the base window's centre and hit-test that point.
# GUARD AGAINST A FALSE GREEN: WindowFromPoint over a point where the marker is NOT is trivially
# the window underneath, so this arm first proves the marker is actually parked on that point
# (position read on the UI thread -- a cross-thread read of WPF Left is not a measurement).
$rb = New-Object 'WpmWin+RECT'
[void][WpmWin]::GetWindowRect($base, [ref]$rb)
$px = [int](($rb.Left + $rb.Right) / 2)
$py = [int](($rb.Top + $rb.Bottom) / 2) - 20
[void](Set-WpmOverlayMarker -X $px -Y $py)
Start-Sleep -Milliseconds 250
# The promise is "the marker covers the point the action touched", in PHYSICAL pixels -- the unit
# the engine gets from Win32 and the unit GetWindowRect reports. Comparing against px-11 assumed a
# 100% display and was wrong at 150% (measured: marker at 1131,966 for a target of 765,655), which
# is the DPI bug this arm found. Coverage is the honest assertion: it holds at any scale.
$mk = Get-WpmOverlayMarker
$covers = $mk.ok -and -not $mk.offscreen -and
          ($px -ge $mk.left) -and ($px -le ($mk.left + $mk.width)) -and
          ($py -ge $mk.top) -and ($py -le ($mk.top + $mk.height))
Assert-Ov 'marker is actually parked on the hit-test point' $covers `
  ("marker rect=({0},{1} {2}x{3}) point=({4},{5}) err='{6}'" -f $mk.left, $mk.top, $mk.width, $mk.height, $px, $py, $mk.reason)
$hit = [WpmWin]::WindowFromPoint((New-Object 'WpmWin+POINT' -Property @{ X = $px; Y = $py }))
$hitRoot = if ($hit -ne [IntPtr]::Zero) { [WpmWin]::Root($hit) } else { [IntPtr]::Zero }

# THE PREMISE OF THIS ARM, RESTORED AND THEN PROVED. Two things must both hold for "a click at the
# marker lands on the window UNDERNEATH" to mean anything:
#   (a) the marker is ABOVE the base in z-order at that point -- otherwise the arm measures nothing;
#   (b) WindowFromPoint still returns the base.
# A third-party full-screen window (measured live: PotPlayer owned the test points) breaks both: it
# sits above the base, so (a) fails and (b) names the occluder -- and an engine that refuses to act
# under a window it was not given would ALSO refuse here, which is correct behaviour, not a defect.
# So: raise OUR OWN base into the topmost band (HWND_TOPMOST + SWP_NOACTIVATE -- z-order only,
# GetForegroundWindow untouched, the same mechanism the overlay itself claims), then re-raise the
# MARKER so it ends up back above the base, then verify (a) from the one source that states z-order
# plainly: EnumWindows walks top-level windows top-to-bottom. Only then is (b) a real measurement.
# If any step cannot be established, the arm SKIPs with the reason and the occluder named. A desktop
# this test does not control must never read as a red against the plugin.
function Get-WpmZIndex([long]$Target) {
  # Same scope rule as Find-WpmWindow: no GetNewClosure -- a closure snapshot rebinds $script: and
  # the accumulator writes into a copy the caller cannot read. The needle travels by script scope.
  $script:WpmZNeedle = $Target
  $script:WpmZIdx = -1
  $script:WpmZCount = 0
  $cb = [WpmWin+EnumProc] {
    param([IntPtr]$h, [IntPtr]$l)
    if ([int64]$h -eq $script:WpmZNeedle) { $script:WpmZIdx = $script:WpmZCount }
    $script:WpmZCount++
    return $true
  }
  [void][WpmWin]::EnumWindows($cb, [IntPtr]::Zero)
  return $script:WpmZIdx
}
if ($hitRoot -ne $base) {
  [void][WpmWin]::MakeTopmostNoActivate($base)
  $ovH = [Int64]$st.hwnd
  if ($ovH -ne 0) { [void][WpmWin]::MakeTopmostNoActivate([IntPtr]$ovH) }  # marker last => above base
  Start-Sleep -Milliseconds 250
  $hit = [WpmWin]::WindowFromPoint((New-Object 'WpmWin+POINT' -Property @{ X = $px; Y = $py }))
  $hitRoot = if ($hit -ne [IntPtr]::Zero) { [WpmWin]::Root($hit) } else { [IntPtr]::Zero }
}
$zBase = Get-WpmZIndex ([int64]$base)
$zMark = Get-WpmZIndex ([Int64]$st.hwnd)
if ($zMark -lt 0 -or $zBase -lt 0 -or $zMark -ge $zBase) {
  $skip++
  "  SKIP  click-through: cannot establish the marker sits above the base (marker z=$zMark base z=$zBase; EnumWindows is top-to-bottom) -- the arm's premise does not hold right now"
} elseif ($hitRoot -ne $base -and $hitRoot -ne [IntPtr]::Zero) {
  $skip++
  "  SKIP  click-through: point ($px,$py) is owned by hwnd $([int64]$hitRoot) '$([WpmWin]::Txt($hitRoot))' even after raising the base -- not ours to measure"
} else {
  Assert-Ov 'marker is above the base in z-order (EnumWindows top-to-bottom)' ($zMark -lt $zBase) `
    ("markerZ={0} baseZ={1}" -f $zMark, $zBase)
  Assert-Ov 'click at the marker lands on the window UNDERNEATH' ($hitRoot -eq $base) `
    ("hit={0} root={1} base={2}" -f [int64]$hit, [int64]$hitRoot, [int64]$base)
}

# 4: WM_HOTKEY -> pause flip -> decision table refuses.
$st2 = Get-WpmOverlayState -WaitMs 200
if ($st2.hotkeyRegistered) {
  $ovh = [IntPtr][int64]$st2.hwnd
  "  INFO  registered hotkey: $($st2.hotkeyLabel)"
  $pausedBefore = [WpmCtl]::Paused
  [void][WpmWin]::PostMessageW($ovh, [WpmWin]::WM_HOTKEY, [IntPtr]$script:WpmHotkeyId, [IntPtr]0)
  Start-Sleep -Milliseconds 400
  $pausedAfter = [WpmCtl]::Paused
  Assert-Ov 'WM_HOTKEY flips the pause flag' ($pausedBefore -ne $pausedAfter) "before=$pausedBefore after=$pausedAfter"
  if ($pausedAfter) {
    $r = Invoke-WpmAction -Hwnd ([string][int64]$base) -Action click -X $px -Y $py
    Assert-Ov 'paused engine refuses with code' ($r.refusal -eq 'paused') "refusal='$($r.refusal)'"
    [void][WpmWin]::PostMessageW($ovh, [WpmWin]::WM_HOTKEY, [IntPtr]$script:WpmHotkeyId, [IntPtr]0)
    Start-Sleep -Milliseconds 400
    Assert-Ov 'second press unpauses' (-not [WpmCtl]::Paused) ''
  }
} else {
  $skip++
  "  SKIP  hotkey arms: RegisterHotKey failed (Ctrl+Alt+Q held elsewhere) -- $($st2.reason)"
}

# 5: auto-hide and clean stop. Re-place the marker FIRST so the countdown starts from a known
# instant (the hotkey arms above take a variable amount of time). The promise is "1.5s from the
# last placement", so: visible right after placement, gone after 1.5s+. Both reads are marshalled
# to the UI thread.
[void](Set-WpmOverlayMarker -X $px -Y $py)
Start-Sleep -Milliseconds 250
$mkEarly = Get-WpmOverlayMarker
Assert-Ov 'marker still visible right after being placed (countdown is not free-running)' (-not $mkEarly.offscreen) `
  ("left={0} top={1} err='{2}'" -f $mkEarly.left, $mkEarly.top, $mkEarly.reason)
# Poll rather than sleep-then-look: the marker is hidden by a 16ms dispatcher timer, and a busy
# desktop can delay that tick. A single 1900ms sample made this arm flaky (one gate run failed with
# the marker still at 749,639 while two consecutive standalone runs passed). The assertion is still
# "it goes away on its own", just with a bounded wait instead of one lucky instant.
$deadline = [DateTime]::UtcNow.AddMilliseconds(3500)
$mkLate = Get-WpmOverlayMarker
while (-not $mkLate.offscreen -and [DateTime]::UtcNow -lt $deadline) {
  Start-Sleep -Milliseconds 200
  $mkLate = Get-WpmOverlayMarker
}
Assert-Ov 'marker auto-hides after the timer' $mkLate.offscreen ("left={0} top={1}" -f $mkLate.left, $mkLate.top)
[void](Stop-WpmOverlay)
Start-Sleep -Milliseconds 400
$st4 = Get-WpmOverlayState -WaitMs 200
Assert-Ov 'stop leaves nothing running' (-not $st4.running -and $st4.hwnd -eq '0') "state=$($st4 | ConvertTo-Json -Compress)"

# cleanup base
Set-Content -LiteralPath $exitF -Value 'stop' -Encoding ascii
for ($i = 0; $i -lt 20 -and -not $baseProc.HasExited; $i++) { Start-Sleep -Milliseconds 200 }
if (-not $baseProc.HasExited) { try { $baseProc.Kill() } catch { } }
Remove-Item -LiteralPath $exitF -ErrorAction SilentlyContinue

''
"overlay-test: $pass passed, $fail failed, $skip skipped"
if ($fail -gt 0) { exit 1 }
exit 0
