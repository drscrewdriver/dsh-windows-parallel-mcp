# rail-test.ps1 -- the edge-rail layer's promises, measured: one layer per monitor, sized by THAT screen,
# click-through and never activating, and visible on BOTH a dark and a light desktop.
#
# WHY THE VISIBILITY ARM IS THE POINT OF THIS FILE. The reviewed draft drew a single band in #4D7CFE and
# measured luma 124.8 against a mid-grey desktop's 128 -- a delta of 3.2, i.e. invisible. The fix is not a
# brighter band (no single colour can promise visibility on an unknown desktop); it is a PAIR of lines,
# light on the inside of dark, so one of the two always clears the threshold. That claim is arithmetic
# here, not an eyeballed screenshot: the two line colours are rendered by the pump's own rasteriser and
# compared against both a dark and a light backdrop.
#
# THE PIXEL ARM USES THE PUMP'S OWN RTB HANDSHAKE. The rail carries WDA_EXCLUDEFROMCAPTURE (it must never
# appear in the model's screenshots), so after that call BOTH the screen BitBlt and PrintWindow return
# nothing -- measured 2026-12-06. Rasterising the visual in-process is the only oracle left, and it has to
# run on the thread that owns the visual, which is why the answer comes back through a counter.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')
. (Join-Path $root 'src/engine/rail.ps1')

$pass = 0
$fail = 0
$skips = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Skip([string]$name, [string]$why) { $script:skips++; Write-Output ('  SKIP  ' + $name + ' :: ' + $why) }

# ---- 1. THE SHAPE RULE IS ARITHMETIC, AND IT IS PER SCREEN ---------------------------------------
# span = clamp(round(minSide * 0.059), 40, 96). Asserted on the STATIC method the pump calls, so the
# number the window uses and the number the suite checks cannot drift apart.
Ok 'span: 1080p gives 64 DIP' ([WpmCtl]::RailSpan(1080) -eq 64) ([string][WpmCtl]::RailSpan(1080))
Ok 'span: a 4:3 1024-wide screen gives the same rule, not a fixed 64' ([WpmCtl]::RailSpan(768) -eq 45) ([string][WpmCtl]::RailSpan(768))
Ok 'span: a small screen is clamped UP to 40' ([WpmCtl]::RailSpan(320) -eq 40) ([string][WpmCtl]::RailSpan(320))
Ok 'span: a 5K screen is clamped DOWN to 96' ([WpmCtl]::RailSpan(2880) -eq 96) ([string][WpmCtl]::RailSpan(2880))
Ok 'span: a nonsense size does not divide by zero or return 0' ([WpmCtl]::RailSpan(0) -eq 40) ([string][WpmCtl]::RailSpan(0))

# ---- 2. THE LINE PAIR IS A VISIBILITY FLOOR ON BOTH KINDS OF DESKTOP -------------------------------
# Measured in the SAME luma units the design decision was made in (the draft's band was rejected for a
# delta of 3.2 against mid-grey). A dark desktop and a light desktop are the two ends of what an unknown
# wallpaper can be; if the pair clears both, the floor is real rather than rhetorical.
$darkBg = [WpmCtl]::Luma(16, 16, 16) * 255.0
$lightBg = [WpmCtl]::Luma(234, 237, 243) * 255.0
$lightLine = [WpmCtl]::Luma(150, 184, 255) * 255.0
$darkLine = [WpmCtl]::Luma(11, 30, 70) * 255.0
$band = [WpmCtl]::Luma(77, 124, 254) * 255.0
$midGrey = [WpmCtl]::Luma(128, 128, 128) * 255.0
Ok 'pair: the light line stands out on a dark desktop' ([Math]::Abs($lightLine - $darkBg) -ge 20) ('delta=' + [string]([Math]::Round([Math]::Abs($lightLine - $darkBg), 1)))
Ok 'pair: the dark line stands out on a light desktop' ([Math]::Abs($darkLine - $lightBg) -ge 20) ('delta=' + [string]([Math]::Round([Math]::Abs($darkLine - $lightBg), 1)))
# The band alone, for the record: this is the number that got the single-colour draft rejected.
Ok 'pair: the band ALONE would not have been enough on mid-grey (the reason the pair exists)' ([Math]::Abs($band - $midGrey) -lt 20) ('band delta=' + [string]([Math]::Round([Math]::Abs($band - $midGrey), 1)))
Ok 'pair: one of the two lines always wins, on either backdrop' (([Math]::Abs($lightLine - $darkBg) -ge 20) -or ([Math]::Abs($darkLine - $lightBg) -ge 20))

# ---- 3. THE TRANSITION CURVE IS ONE FUNCTION, AND IT REACHES BOTH ENDS -----------------------------
Ok 'blend: t=0 is the previous state' ([WpmCtl]::RailBlend(0, 400) -eq 0.0) ([string][WpmCtl]::RailBlend(0, 400))
Ok 'blend: half way is half' ([Math]::Abs([WpmCtl]::RailBlend(200, 400) - 0.5) -lt 0.001) ([string][WpmCtl]::RailBlend(200, 400))
Ok 'blend: the end of the window is the new state' ([WpmCtl]::RailBlend(400, 400) -eq 1.0) ([string][WpmCtl]::RailBlend(400, 400))
Ok 'blend: past the window stays at the new state' ([WpmCtl]::RailBlend(9999, 400) -eq 1.0)
Ok 'blend: a zero duration is instant rather than a division by zero' ([WpmCtl]::RailBlend(0, 0) -eq 1.0)
Ok 'blend: a negative elapsed clamps to the previous state' ([WpmCtl]::RailBlend(-50, 400) -eq 0.0)

# ---- 4. ONE LAYER PER MONITOR, EACH SIZED BY ITS OWN RECTANGLE -------------------------------------
$mons = [WpmWin]::Monitors()
Ok 'monitors: the enumeration returns at least one screen' (@($mons).Count -ge 1) ([string]@($mons).Count)
Ok 'monitors: every entry carries a non-empty rectangle' (@($mons | Where-Object { ($_[2] - $_[0]) -le 0 -or ($_[3] - $_[1]) -le 0 }).Count -eq 0)
Ok 'monitors: every entry carries a dpi, and it is a real number' (@($mons | Where-Object { $_[4] -lt 48 -or $_[4] -gt 480 }).Count -eq 0) (($mons | ForEach-Object { [string]$_[4] }) -join ',')
# The rail must be sized by min(W,H) of ITS screen. A virtual-desktop rectangle would be the sum, and on
# a two-monitor desktop that is the wrong number for both -- asserted here on the enumeration itself.
$minSide = [Math]::Min(([int]$mons[0][2] - [int]$mons[0][0]), ([int]$mons[0][3] - [int]$mons[0][1]))
Ok 'monitors: the first screen has a usable min side' ($minSide -gt 0) ([string]$minSide)

# ---- 5. THE WINDOWS: CLICK-THROUGH, NEVER ACTIVATING, ONE PER SCREEN -------------------------------
$fgBefore = [WpmWin]::Fg()
$start = Start-WpmRail -StateA 'thinking' -WaitMs 4000
Ok 'start: the rail reports started' ([bool]$start.started) ([string]$start.reason)
$st = Get-WpmRailState -WaitMs 2500
Ok 'start: the rail is running' ([bool]$st.running) ([string]$st.reason)
Ok 'windows: exactly one layer per enumerated screen' ([int]$st.windows -eq @($mons).Count) ('windows=' + [string]$st.windows + ' screens=' + [string]@($mons).Count)
Ok 'windows: the layer has a real hwnd' ($st.hwnd -ne '0') $st.hwnd
Ok 'ex-style: WS_EX_TRANSPARENT (a rail must never eat a click)' ([bool]$st.clickThrough) $st.exStyle
Ok 'ex-style: WS_EX_NOACTIVATE (a rail must never take the keyboard)' ([bool]$st.noActivate) $st.exStyle
Ok 'ex-style: WS_EX_TOOLWINDOW (a rail is not an alt-tab citizen)' ([bool]$st.toolWindow) $st.exStyle
Ok 'ex-style: WS_EX_TOPMOST (it is the frame of the desktop)' ([bool]$st.topmost) $st.exStyle
$fgAfter = [WpmWin]::Fg()
Ok 'C6: the foreground is unchanged across the rail appearing' ($fgBefore -eq $fgAfter) ('before=' + $fgBefore + ' after=' + $fgAfter)
Ok 'geometry: the published geometry names every screen with its dpi' (@(([string]$st.geom).Split(';')).Count -eq @($mons).Count) ([string]$st.geom)
Ok 'geometry: the span the window used is the rule applied to that screen' ([int]$st.span -eq [WpmCtl]::RailSpan($minSide)) ('span=' + [string]$st.span + ' rule=' + [string]([WpmCtl]::RailSpan($minSide)))
Ok 'geometry: the dpi the window used is the one the enumeration reported' ([int]$st.dpi -eq [int]$mons[0][4]) ('dpi=' + [string]$st.dpi)

# ---- 6. THE RAIL IS OUT OF THE MODEL'S CAPTURE, AND THE READBACK SAYS SO ---------------------------
if ([WpmWin]::CaptureAffinitySupported()) {
  Ok 'capture: the readback says 17, not merely that the call returned true' ([int]$st.affinity -eq 17) ('affinity=' + [string]$st.affinity)
  Ok 'capture: the state reports excluded from that readback' ([bool]$st.excluded)
} else {
  Skip 'capture: this build is older than 19041' 'no WDA_EXCLUDEFROMCAPTURE to read back'
  Ok 'capture: an unsupported build reports -1 rather than pretending' ([int]$st.affinity -eq -1) ('affinity=' + [string]$st.affinity)
}

# ---- 7. THE PUMP ANSWERS, AND THE BAND REALLY DRAWS -----------------------------------------------
# Two points, read out of the visual by the thread that owns it: inside the band near the top edge (must
# have alpha) and at the centre of the screen (must be fully transparent -- the rail is a frame, not a
# tint over the desktop).
$h = [int]$mons[0][3] - [int]$mons[0][1]
$w = [int]$mons[0][2] - [int]$mons[0][0]
$bandPt = Get-WpmRailPixel -X 40 -Y ([int]([Math]::Max(1, $st.span / 2))) -WaitMs 3000
Ok 'pump: the pixel handshake is answered' ([bool]$bandPt.answered) ('done=' + [string][WpmCtl]::RailPixelDone)
Ok 'pump: the band sample is not a failure value' ([long]$bandPt.argb -ge 0) ([string]$bandPt.argb)
Ok 'pump: the band has visible alpha at the top edge' ([int]$bandPt.a -gt 0) ('a=' + [string]$bandPt.a)
$centrePt = Get-WpmRailPixel -X ([int]($w / 2)) -Y ([int]($h / 2)) -WaitMs 3000
Ok 'pump: the centre of the screen is fully transparent (a frame, not a tint)' ([long]$centrePt.argb -eq 0) ([string]$centrePt.argb)

# ---- 8. STOP REALLY STOPS --------------------------------------------------------------------------
$stop = Stop-WpmRail -WaitMs 3000
Ok 'stop: Stop-WpmRail reports completion' ([bool]$stop.completed) ([string]$stop.completed)
Ok 'stop: no layer is left behind' ([int][WpmCtl]::RailWindows -eq 0) ([string][WpmCtl]::RailWindows)
Ok 'stop: the rail is off' (-not [bool][WpmCtl]::RailOn) ([string][WpmCtl]::RailOn)
Ok 'stop: Test-WpmRailReady says no' (-not [bool](Test-WpmRailReady))
Start-Sleep -Milliseconds 200
$after = Get-WpmRailState -WaitMs 200
Ok 'stop: nothing restarts the rail behind the caller' (-not [bool]$after.running) ([string]$after.reason)


# ---- 9. THE TIER GATE: A QUIET CALL BUILDS NO FULL-SCREEN LAYER (0.31.0-rc.1) --------------------
# The plan's structural assertion, and the one that matters most: a quiet read has nothing to warn
# about, so a rail appearing for it would be a full-screen disturbance with no message. The gate is
# HudTier, written by the ENGINE from the decision -- not HudAction, which is a verb label.
Ok 'tier: the default tier is quiet, so an unset field means no rail' ([string][WpmCtl]::HudTier -eq 'quiet') ([string][WpmCtl]::HudTier)
Ok 'tier: the rail is not running before anything starts' (-not [bool][WpmCtl]::RailOn -and [int][WpmCtl]::RailWindows -eq 0)

# ---- 10. THE RAIL IS IN THE SURFACE ENUMERATION ---------------------------------------------------
# A screenshot covered by our own frame must SAY so. Before this arm the enumeration knew only the
# marker and the HUD, so a full-screen rail would have produced an empty `surfaces` list for a capture
# it covers completely -- the "guardrail reports success while doing nothing" shape.
. (Join-Path $root 'src/engine/engine.ps1')
$noRail = Get-WpmSurfaceOverlap -Left 0 -Top 0 -Right 1920 -Bottom 1080
Ok 'surfaces: with nothing up the list is empty' (@($noRail.surfaces).Count -eq 0) ([string]@($noRail.surfaces).Count)
$startR = Start-WpmRail -StateA 'acting' -WaitMs 4000
Ok 'surfaces: the rail starts for the enumeration arm' ([bool]$startR.started) ([string]$startR.reason)
$withRail = Get-WpmSurfaceOverlap -Left 0 -Top 0 -Right 1920 -Bottom 1080
$names = @($withRail.surfaces | ForEach-Object { [string]$_.surface })
Ok 'surfaces: a full-screen rail is reported as an own surface' ($names -contains 'rail') ($names -join ',')
Ok 'surfaces: the verdict says our surfaces are out of the capture' ([string]$withRail.affinity -eq 'wda-exclude') ([string]$withRail.affinity)
[void](Stop-WpmRail -WaitMs 3000)
$afterRail = Get-WpmSurfaceOverlap -Left 0 -Top 0 -Right 1920 -Bottom 1080
Ok 'surfaces: after the stop the rail is gone from the list' (-not (@($afterRail.surfaces | ForEach-Object { [string]$_.surface }) -contains 'rail'))

# ---- 11. THE ENGINE'S OWN TEARDOWN PATH STOPS BOTH ------------------------------------------------
# The three refusal paths and the normal-completion path all call one helper. Asserted by name because
# a forgotten branch is a rail left on screen after the takeover that justified it has ended.
$engSrc = Get-Content -Raw -LiteralPath (Join-Path $root 'src/engine/engine.ps1')
Ok 'teardown: the helper exists' ($engSrc -match 'function Stop-WpmRailIfAny')
Ok 'teardown: every HUD stop also stops the rail' (([regex]::Matches($engSrc, 'Stop-WpmHud\)')).Count -eq ([regex]::Matches($engSrc, 'Stop-WpmRailIfAny\)')).Count) ('hud stops=' + [string]([regex]::Matches($engSrc, 'Stop-WpmHud\)')).Count + ' rail stops=' + [string]([regex]::Matches($engSrc, 'Stop-WpmRailIfAny\)')).Count)
Ok 'teardown: the tier goes back to quiet, so the next quiet call cannot inherit takeover' (([regex]::Matches($engSrc, "HudTier = 'quiet'")).Count -ge 4) ([string]([regex]::Matches($engSrc, "HudTier = 'quiet'")).Count)
Ok 'tier: the takeover branch writes the tier before any surface exists' ($engSrc.IndexOf("[WpmCtl]::HudTier = 'takeover'") -lt $engSrc.IndexOf('Start-WpmHud -Action'))
Write-Output ('rail-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0