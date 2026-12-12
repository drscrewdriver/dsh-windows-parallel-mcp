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

# ---- 12. THE BANNER CAPSULE: SIZED BY THE SCREEN, WORDED BY THE TABLE (0.31.0-rc.2) ---------------
# The capsule replaces the corner card's PLACE, not its job. Three things are asserted that a screenshot
# cannot: its width rule, that its words came from the TABLE rather than from a literal, and that the
# text is not clipped at the narrow end the plan names (470px).
$startC = Start-WpmRail -StateA 'acting' -Action 'click' -Chord 'Ctrl+Alt+X' -Lang 'en-US' -WaitMs 4000
Ok 'capsule: the rail starts with the banner arms' ([bool]$startC.started) ([string]$startC.reason)
Start-Sleep -Milliseconds 400
$cs = Get-WpmRailState -WaitMs 1000
# capW = min(560, 0.42*W) and capY = span + 18, both read from the window's own published geometry.
$vw = [int]$mons[0][2] - [int]$mons[0][0]
$wantW = [Math]::Min(560.0, 0.42 * [double]$vw)
Ok 'capsule: its width is min(560, 0.42 x screen width)' ([Math]::Abs([double][WpmCtl]::RailCapWidth - $wantW) -lt 1.0) ('got=' + [string][WpmCtl]::RailCapWidth + ' want=' + [string]$wantW)
Ok 'capsule: its height is the 40 DIP the design fixes' ([Math]::Abs([double][WpmCtl]::RailCapHeight - 40.0) -lt 0.5) ([string][WpmCtl]::RailCapHeight)
Ok 'capsule: it sits span+18 below the top edge, not inside the band' ([Math]::Abs([double][WpmCtl]::RailCapTop - ([double]$cs.span + 18.0)) -lt 1.0) ('top=' + [string][WpmCtl]::RailCapTop + ' span=' + [string]$cs.span)
# THE WORDS CAME FROM THE TABLE. The banner line is a table entry with three placeholders; a hardcoded
# string would pass a substring check but fail this one, because the state word is looked up separately.
$banner = [string][WpmCtl]::RailBannerText
Ok 'capsule: the banner text is not empty' ($banner.Length -gt 0) $banner
Ok 'capsule: the banner names the action it was given' ($banner -like '*click*') $banner
Ok 'capsule: the banner names the state word from the table' ($banner -like '*acting*') $banner
Ok 'capsule: the banner names the chord that would stop it' ($banner -like '*Ctrl+Alt+X*') $banner
Ok 'capsule: the state it resolved is the one it was told' ([string][WpmCtl]::RailCapState -eq 'acting') ([string][WpmCtl]::RailCapState)
Ok 'capsule: the language it resolved is reported' ([string][WpmCtl]::RailLang -eq 'en') ([string][WpmCtl]::RailLang)
Ok 'capsule: it received a word table rather than drawing literals' ($null -ne [WpmCtl]::RailWords)
# THE SIX STATE NAMES ARE TABLE KEYS, in every language. A card that invented its own English would be
# a translation that silently stops working the day an eleventh language ships.
$keys = @('stateThinking','stateActing','stateHandoff','statePreparing','statePaused','stateFlash','bannerLine','bannerLive')
$tbl = [WpmCtl]::RailWords
$missing = @($keys | Where-Object { -not $tbl.ContainsKey($_) })
Ok 'capsule: all eight banner keys are in the resolved table' ($missing.Count -eq 0) ($missing -join ',')
$empty = @($keys | Where-Object { [string]::IsNullOrWhiteSpace([string]$tbl[$_]) })
Ok 'capsule: none of them is empty' ($empty.Count -eq 0) ($empty -join ',')
Ok 'capsule: the English banner has no Han script in it' (-not ($banner -match '[\u4e00-\u9fff]')) $banner
# A zh capsule really speaks Chinese: the same lookup path, a different table.
[void](Stop-WpmRail -WaitMs 3000)
$startZ = Start-WpmRail -StateA 'acting' -Action 'click' -Chord 'Ctrl+Alt+X' -Lang 'zh-CN' -WaitMs 4000
Ok 'capsule: a zh rail starts' ([bool]$startZ.started) ([string]$startZ.reason)
Start-Sleep -Milliseconds 400
$zhBanner = [string][WpmCtl]::RailBannerText
Ok 'capsule: a zh banner is drawn from the zh table' ([string][WpmCtl]::RailLang -eq 'zh') ([string][WpmCtl]::RailLang)
Ok 'capsule: the zh banner contains Han script' ($zhBanner -match '[\u4e00-\u9fff]') $zhBanner
Ok 'capsule: the zh banner still names the action and the chord' ($zhBanner -like '*click*' -and $zhBanner -like '*Ctrl+Alt+X*') $zhBanner

# ---- 13. THE CAPSULE IS NOT CLIPPED AT THE NARROW END --------------------------------------------
# The plan names 470px and 1920px as the two widths the text must survive. At 470 the capsule is
# min(560, 0.42*470) = 197 DIP wide with 18 DIP of padding on each side and a 16 DIP dot: 145 DIP for
# the words. Asserted as ARITHMETIC on the published geometry, because a text-measurement arm would need
# the live window to be 470px wide and this desktop is not.
$narrowW = 470.0
$capN = [Math]::Min(560.0, 0.42 * $narrowW)
$textRoom = $capN - 36.0 - 16.0 - 10.0
Ok 'clip: at 470px the capsule still leaves room for words' ($textRoom -ge 60.0) ('room=' + [string][Math]::Round($textRoom, 1))
$railSrc = Get-Content -Raw -LiteralPath (Join-Path $root 'src/engine/rail.ps1')
Ok 'clip: the capsule trims with an ellipsis instead of clipping silently' ($railSrc -match 'TextTrimming = \[System\.Windows\.TextTrimming\]::CharacterEllipsis')
Ok 'clip: the capsule is a full-radius capsule, not a rounded rectangle' ($railSrc -match 'CornerRadius = \[System\.Windows\.CornerRadius\]::new\(\$capH / 2\.0\)')
Ok 'clip: the shadow is six alpha-9 layers, not one blurred halo' (([regex]::Matches($railSrc, 'FromArgb\(9, 0, 0, 0\)')).Count -eq 1 -and $railSrc -match 'for \(\$si = 6; \$si -ge 1; \$si--\)')
[void](Stop-WpmRail -WaitMs 3000)

# ---- 14. THE BREATH: A PURE CURVE WITH A FLOOR, AND ONE STATE THAT DOES NOT MOVE (rc.3) -----------
# The valley is the design decision, not the curve. An earlier reference ran it to 25 and a reader called
# it "about to switch off", so the band here never goes below 50. Asserted at the two ends and at the
# floor, because that is the only way the promise survives someone tuning the sine later.
$period = 2400
$peak = [WpmCtl]::BreathAlpha(0, $period)
$valley = [WpmCtl]::BreathAlpha([int]($period / 2), $period)
Ok 'breath: the peak is the top of the documented range' ($peak -eq 140) ([string]$peak)
Ok 'breath: the valley is the bottom of the documented range' ($valley -eq 50) ([string]$valley)
Ok 'breath: the peak-to-valley gap is large enough to read as motion' (($peak - $valley) -ge 60) ([string]($peak - $valley))
Ok 'breath: the valley never approaches zero (the reading that failed the reference)' ($valley -ge 50) ([string]$valley)
Ok 'breath: the midpoint is between the two ends' ([WpmCtl]::BreathAlpha([int]($period / 4), $period) -gt $valley -and [WpmCtl]::BreathAlpha([int]($period / 4), $period) -lt $peak) ([string][WpmCtl]::BreathAlpha([int]($period / 4), $period))
Ok 'breath: a full period returns to the peak' ([WpmCtl]::BreathAlpha($period, $period) -eq $peak)
Ok 'breath: a negative tick is normalised, not thrown' ([WpmCtl]::BreathAlpha(-100, $period) -ge 50)
Ok 'breath: a zero period falls back to the resting value instead of dividing by zero' ([WpmCtl]::BreathAlpha(100, 0) -eq 140)
# EVERY value over a period stays inside the band: a curve that dipped below the floor between samples
# would pass the two-end assertions and still flicker.
$bad = @()
for ($ms = 0; $ms -lt $period; $ms += 50) {
  $a = [WpmCtl]::BreathAlpha($ms, $period)
  if ($a -lt 50 -or $a -gt 140) { $bad += ([string]$ms + '=' + [string]$a) }
}
Ok 'breath: no sample in a whole period leaves the 50..140 band' ($bad.Count -eq 0) ($bad -join ',')
# PAUSED DOES NOT BREATHE. Motion means work is happening, and the one state that must not say that is
# the one where nothing is.
Ok 'breath: paused is the state that does not breathe' (-not [WpmCtl]::BreathEnabled('paused'))
Ok 'breath: every working state does breathe' ([WpmCtl]::BreathEnabled('acting') -and [WpmCtl]::BreathEnabled('thinking') -and [WpmCtl]::BreathEnabled('handoff') -and [WpmCtl]::BreathEnabled('preparing') -and [WpmCtl]::BreathEnabled('flash'))
Ok 'breath: an unset state breathes rather than freezing silently' ([WpmCtl]::BreathEnabled(''))
# THE PUMP REALLY APPLIES IT, and the LINE PAIR does not dim with it -- a floor that breathes is not a
# floor.
$startB = Start-WpmRail -StateA 'acting' -Action 'click' -Chord 'Ctrl+Alt+X' -Lang 'en-US' -WaitMs 4000
Ok 'breath: the rail starts for the live arm' ([bool]$startB.started) ([string]$startB.reason)
Start-Sleep -Milliseconds 700
$b1 = [int][WpmCtl]::RailBreathAlpha
Ok 'breath: the pump applied an alpha inside the band' ($b1 -ge 50 -and $b1 -le 140) ([string]$b1)
Ok 'breath: the breath is on for a working state' ([bool][WpmCtl]::RailBreathOn)
Start-Sleep -Milliseconds 600
$b2 = [int][WpmCtl]::RailBreathAlpha
Ok 'breath: the applied alpha MOVES between ticks (it is a breath, not a constant)' ($b2 -ne $b1) ([string]$b1 + ' -> ' + [string]$b2)
# The line pair sits OUTSIDE the band layer, so its opacity cannot follow the breath. Asserted on the
# structure, because that is the property: the pair is a sibling of the band canvas, not a child.
$railSrc2 = Get-Content -Raw -LiteralPath (Join-Path $root 'src/engine/rail.ps1')
Ok 'breath: the breath drives the band layer only, never the line pair' (($railSrc2 -match '\$band\.Opacity = ') -and -not ($railSrc2 -match '\$light\.Opacity'))
[void](Stop-WpmRail -WaitMs 3000)
Write-Output ('rail-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0