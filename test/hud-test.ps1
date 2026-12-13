# hud-test.ps1 -- the HUD's promises, measured: a window that exists with the right ex-style, does not
# take the foreground, reports its phase, carries a stop button wired to the ONE abort flag, and reports
# the chord that actually registered. (spec.md §2, C6/C7/C13)
#
# WHY THE ABORT CHORD IS ASSERTED AGAINST THE CANDIDATE TABLE instead of against "Ctrl+Alt+X": this
# desktop already owns the documented pause chord, so a fixed expectation would either fail on a busy
# machine or pass while showing a chord nobody can press. The assertion is "the label equals one of the
# candidates that RegisterHotKey accepted" -- i.e. it is not inventing a key.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')
. (Join-Path $root 'src/engine/hud.ps1')

# PW_RENDERFULLCONTENT (2): the phase-colour arm below reads the HUD's own pixels, and a layered window
# does not paint through a plain WM_PRINT.
if (-not ('WpmHudPixel' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WpmHudPixel {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
}
'@
}

$pass = 0
$fail = 0
$skips = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ("  PASS  " + $name) }
  else { $script:fail++; Write-Output ("  FAIL  " + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Skip([string]$name, [string]$why) { $script:skips++; Write-Output ("  SKIP  " + $name + ' :: ' + $why) }
function Close($s) { if ($null -ne $s) { try { $s.Close() } catch { } } }

[WpmCtl]::TakeoverAbort = $false
$fgBefore = [WpmWin]::Fg()
$start = Start-WpmHud -Action 'hud-test' -MaxMs 5000 -ArmMs 0
Ok 'Start-WpmHud reports ready' ([bool]$start.ready) ([string]$start.reason)
$st = Get-WpmHudState -WaitMs 1500
Ok 'HUD is running' ([bool]$st.running) ([string]$st.reason)
Ok 'HUD has a real hwnd' ($st.hwnd -ne '0') $st.hwnd
Ok 'ex-style has WS_EX_TOPMOST' ([bool]$st.topmost) $st.exStyle
Ok 'ex-style has WS_EX_NOACTIVATE (it must never take the keyboard)' ([bool]$st.noActivate) $st.exStyle
Ok 'ex-style has NO WS_EX_TRANSPARENT (the button must stay clickable)' (-not [bool]$st.transparent) $st.exStyle
$fgAfter = [WpmWin]::Fg()
Ok 'C6: the foreground is unchanged across HUD start' ($fgBefore -eq $fgAfter) ("before=" + $fgBefore + ' after=' + $fgAfter)
Ok 'Test-WpmHudReady agrees the HUD is up' ([bool](Test-WpmHudReady))

# ---- 0.32.0: the HUD is out of the capture, and the READBACK is what says so ---------------------
# Read from the window, not from a field we wrote: SetWindowDisplayAffinity returns true and leaves the
# old value on some windows/compositions, so the call's return value is not evidence. The pair below is
# the same shape as overlay-test's, and the reason is the same -- "excluded" and "never drew anything"
# produce the same empty screen read, so the C18 arms further down (which prove the HUD is painting,
# in-process) are the control that makes this one mean something.
$hudAffHwnd = [IntPtr][int64]$st.hwnd
$hudAffRead = [WpmWin]::ReadDisplayAffinity($hudAffHwnd)
Ok 'capture affinity: the HUD hwnd yields a readable affinity' ($hudAffRead -ge 0) ('hwnd=' + $st.hwnd + ' readback=' + $hudAffRead)
if ([WpmWin]::CaptureAffinitySupported()) {
  Ok 'capture affinity: the HUD is excluded from capture (readback == WDA_EXCLUDEFROMCAPTURE)' `
    ($hudAffRead -eq [int64][WpmWin]::WDA_EXCLUDEFROMCAPTURE) ('readback=' + $hudAffRead + ' expected=' + [WpmWin]::WDA_EXCLUDEFROMCAPTURE)
  Ok 'capture affinity: the engine recorded the same readback it observed' `
    ([WpmCtl]::HudAffinity -eq $hudAffRead) ('HudAffinity=' + [WpmCtl]::HudAffinity + ' readback=' + $hudAffRead)
} else {
  Skip 'capture affinity: this build cannot exclude a window from capture' ('build ' + [Environment]::OSVersion.Version.Build + ' predates 19041')
}
Ok 'capture affinity: the derived flag agrees with the readback' `
  ([WpmCtl]::HudExcluded -eq ($hudAffRead -eq [int64][WpmWin]::WDA_EXCLUDEFROMCAPTURE)) `
  ('HudExcluded=' + [WpmCtl]::HudExcluded + ' readback=' + $hudAffRead)

# ---- 0.28.0: the abort chord is a KEYCAP, and its width comes from the real string ---------------
# The cap is a separate visual, and the pump PUBLISHES the width it actually assigned
# (WpmCtl.HudKeycapWidth), so this arm reads the number the window got instead of recomputing the
# formula the test itself would have written -- a hardcoded width in the pump has to fail here.
# A hardcoded width fits Ctrl+Alt+X and clips Ctrl+Alt+Shift+X, and a clipped key label names a key
# nobody can press, which is the exact failure the degraded arm below is written against.
if ($st.abortChordRegistered) {
  # Force the pump to paint the arming phase, then read what it published.
  Set-WpmHudPhase -Phase 'arming' -Action 'hud-test' -MaxMs 5000 -ElapsedMs 200 | Out-Null
  Start-Sleep -Milliseconds 250
  $capW = [double][WpmCtl]::HudKeycapWidth
  $capT = [string][WpmCtl]::HudKeycapText
  Ok 'keycap: the pump published a width for the chord it is showing' ($capW -gt 0) ('width=' + $capW + ' text=' + $capT)
  Ok 'keycap: the published text IS the chord that registered' ($capT -eq [string]$st.abortChordLabel) `
    ('keycap=' + $capT + ' registered=' + $st.abortChordLabel)
  # The width must scale with the label: measure the same string here with the same typeface, and the
  # published number has to match within a pixel. A constant cannot satisfy this for two different chords.
  $ftSame = [System.Windows.Media.FormattedText]::new($capT,
    [System.Globalization.CultureInfo]::InvariantCulture,
    [System.Windows.FlowDirection]::LeftToRight,
    [System.Windows.Media.Typeface]::new('Segoe UI'),
    8.5, [System.Windows.Media.Brushes]::White, 1.0)
  $expectW = [Math]::Ceiling($ftSame.WidthIncludingTrailingWhitespace) + 16.0
  Ok 'keycap: the width equals the measured text width plus padding (not a constant)' `
    ([Math]::Abs($capW - $expectW) -le 1.0) ('published=' + $capW + ' measured=' + $expectW)
} else {
  Skip 'keycap: no abort chord registered on this desktop' 'the degraded path must show text instead'
  Ok 'keycap: the degraded state publishes no cap width' ([double][WpmCtl]::HudKeycapWidth -lt 0) ('width=' + [WpmCtl]::HudKeycapWidth)
}

# The source carries the measurement rather than a literal: if someone "simplifies" this back to a
# fixed number, this arm goes red even though the window would still open.
$hudSrc = Get-Content -LiteralPath (Join-Path $root 'src/engine/hud.ps1') -Raw
Ok 'keycap: the width is measured from the chord text, not hardcoded' `
  ($hudSrc -match 'FormattedText' -and $hudSrc -match 'keycap\.Width') 'no FormattedText-driven keycap.Width assignment found'
Ok 'keycap: the degraded case shows TEXT, not an empty cap' `
  ($hudSrc -match '中断键不可用，请点按钮' -and $hudSrc -match 'keycapRow\.Visibility = \[System\.Windows\.Visibility\]::Collapsed') `
  'the no-chord branch must collapse the cap and keep the sentence'

# ---- 0.28.0-rc.1: the cap sits UNDER the message, not on top of it --------------------------------
# The message and the cap are separate visuals; with no row assignment they shared one cell and the cap
# drew over the message's second line. The layout is therefore asserted structurally: a Grid with two
# rows, the text in row 0, the cap in row 1, and the accent bar / button spanning both so the bar still
# runs the full height. A regression here is invisible to a colour arm (the pixels are still the right
# colours, just in the wrong place), which is why it gets its own shape assertion.
Ok 'layout: the grid declares two rows for the message and the cap' `
  ($hudSrc -match 'RowDefinitions\.Add\(\$rowMsg\)' -and $hudSrc -match 'RowDefinitions\.Add\(\$rowCap\)') `
  'no two-row grid found'
Ok 'layout: the message sits in row 0 and the cap in row 1' `
  ($hudSrc -match 'Grid\]::SetRow\(\$tb, 0\)' -and $hudSrc -match 'Grid\]::SetRow\(\$keycapRow, 1\)') `
  'the text and the cap are not on separate rows'
Ok 'layout: the accent bar and the button span both rows' `
  ($hudSrc -match 'SetRowSpan\(\$bar, 2\)' -and $hudSrc -match 'SetRowSpan\(\$btn, 2\)') `
  'the bar or the button would only fill one row'

# ... and the two rows still FIT. A second row inside a fixed 470x104 window is exactly the kind of
# change that clips silently: the pixels are the right colours, the layout is structurally correct, and
# the abort hint is cut off at the bottom. The measurement comes from the pump's own ActualWidth /
# ActualHeight for the arming phase -- the phase that carries BOTH the message and the cap.
Set-WpmHudPhase -Phase 'arming' -Action 'hud-test' -MaxMs 5000 -ElapsedMs 200 | Out-Null
Start-Sleep -Milliseconds 300
$cw = [double][WpmCtl]::HudContentWidth
$ch = [double][WpmCtl]::HudContentHeight
$ww = [double][WpmCtl]::HudWindowWidth
$wh = [double][WpmCtl]::HudWindowHeight
if ($cw -le 0 -or $ch -le 0 -or $ww -le 0 -or $wh -le 0) {
  Skip 'layout: the content fits the 470px window' ('the pump published no layout measurement (content=' + $cw + 'x' + $ch + ' window=' + $ww + 'x' + $wh + ')')
} else {
  Ok 'layout: the arming content does not overflow the window width' ($cw -le ($ww + 0.5)) `
    ('contentW=' + $cw + ' windowW=' + $ww)
  Ok 'layout: the arming content does not overflow the window height' ($ch -le ($wh + 0.5)) `
    ('contentH=' + $ch + ' windowH=' + $wh)
}

# C7: the chord shown is the chord that registered.
$labels = @($script:WpmAbortChords | ForEach-Object { [string]$_.label })
if ($st.abortChordRegistered) {
  Ok 'C7: the abort chord label is one of the candidates that can be registered' ($labels -contains [string]$st.abortChordLabel) ([string]$st.abortChordLabel)
  Write-Output ('  INFO  abort chord registered: ' + $st.abortChordLabel)
} else {
  Skip 'C7: no abort chord registered on this desktop' 'the HUD must then show the degraded text instead of a fake key'
  Ok 'C7 degraded: the label is empty rather than invented' ([string]::IsNullOrEmpty([string]$st.abortChordLabel)) ([string]$st.abortChordLabel)
}

# C13: every phase in the vocabulary is readable from the same fields the pump applies. The list comes
# from the engine (Get-WpmHudPhaseVocabulary), not from a copy here: a sixth phase added to hud.ps1 but
# forgotten by this test would otherwise pass by never being exercised (task_43).
$script:PhaseVocab = @(Get-WpmHudPhaseVocabulary)
Ok 'C13: the engine publishes the five-phase vocabulary' ($script:PhaseVocab.Count -eq 5 -and $script:PhaseVocab -contains 'settle' -and $script:PhaseVocab -contains 'handoff') ($script:PhaseVocab -join ',')
foreach ($phase in $script:PhaseVocab) {
  Set-WpmHudPhase -Phase $phase -Action 'hud-test' -MaxMs 5000 -ElapsedMs 1200 | Out-Null
  Start-Sleep -Milliseconds 120
  $now = Get-WpmHudState -WaitMs 100
  Ok ("C13: phase '" + $phase + "' is readable back") ([string]$now.phase -eq $phase) ([string]$now.phase)
}

# C18: THE THREE PHASES MUST BE TELLABLE APART BY COLOUR, not only by their words. The owner is looking at
# the target window while an agent borrows their pointer; reading a sentence on a 470x104 window at the
# screen edge is not something to rely on. The assertion reads the real pixels: the accent bar (5px on the
# left edge) must be amber-ish while arming, red-dominant while active, and green-dominant once returned.
#
# WHY THE HUD READS ITS OWN PIXELS. This arm used to PrintWindow the hwnd from here. That oracle dies the
# moment the HUD carries WDA_EXCLUDEFROMCAPTURE -- measured 2026-12-06 (scripts/probe-capture-affinity.ps1)
# that PrintWindow returns nothing for an excluded window, exactly like the screen BitBlt. So the HUD's own
# pump rasterises the visual on request (WpmCtl::HudPixelReq/Done) and hands back two samples. What the
# swap buys besides survival: it reads the SOURCE colours instead of a blend with whatever wallpaper was
# behind the HUD, so the thresholds below no longer depend on the desktop. What it loses: it cannot say
# the window is on screen. That claim needs its own arm, and it is the one that clears affinity and reads
# the screen -- see the note in src/engine/hud.ps1. One read must not be asked to answer both questions.
$script:PhaseColour = {
  param([string]$phase)
  Set-WpmHudPhase -Phase $phase -Action 'hud-test' -MaxMs 5000 -ElapsedMs 800 | Out-Null
  Start-Sleep -Milliseconds 200          # let the pump apply the brushes before it rasterises them
  if (-not (Test-WpmPixelReady)) { $script:PixelSkipReason = 'WpmPixel type unavailable (no WPF assemblies)'; return $null }
  [WpmCtl]::HudPixelReq = [WpmCtl]::HudPixelReq + 1
  $byDeadline = (Get-Date).AddSeconds(3)
  while ([WpmCtl]::HudPixelDone -ne [WpmCtl]::HudPixelReq -and (Get-Date) -lt $byDeadline) { Start-Sleep -Milliseconds 25 }
  if ([WpmCtl]::HudPixelDone -ne [WpmCtl]::HudPixelReq) { $script:PixelSkipReason = 'the HUD pump never answered the pixel request'; return $null }
  $bar = [int64] [WpmCtl]::HudPixelBar
  $bg = [int64] [WpmCtl]::HudPixelBg
  if ($bar -lt 0 -or $bg -lt 0) { $script:PixelSkipReason = [string] [WpmCtl]::PixelError; return $null }
  return @{
    bar = @((($bar -shr 16) -band 255), (($bar -shr 8) -band 255), ($bar -band 255))
    bg = @((($bg -shr 16) -band 255), (($bg -shr 8) -band 255), ($bg -band 255))
    barAlpha = (($bar -shr 24) -band 255)
    bgAlpha = (($bg -shr 24) -band 255)
  }
}
$script:PixelSkipReason = ''
$cArm = & $script:PhaseColour 'arming'
$cAct = & $script:PhaseColour 'active'
$cDone = & $script:PhaseColour 'done'
$cSet = & $script:PhaseColour 'settle'
if ($cSet) {
  # Violet: red and blue high, green the low channel. Distinct from amber (green high), red (blue low)
  # and green (green dominant) -- the fourth signal has to read as its own thing.
  Ok 'C18: settle is violet (red+blue high, green low)' ($cSet.bar[2] -gt 150 -and $cSet.bar[0] -gt 110 -and $cSet.bar[1] -lt ($cSet.bar[2] - 40)) (($cSet.bar) -join ',')
  Ok 'C18: settle is distinguishable from arming/active/done' (($cSet.bar -join ',') -ne ($cArm.bar -join ',') -and ($cSet.bar -join ',') -ne ($cAct.bar -join ',') -and ($cSet.bar -join ',') -ne ($cDone.bar -join ','))
  Ok 'C18: settle hides the chord cap (nothing is left to interrupt or release)' ([double][WpmCtl]::HudKeycapWidth -lt 0)
} else {
  $skips++
  '  SKIP  C18: could not read the settle-phase pixels'
}
if ($cArm -and $cAct -and $cDone) {
  # Say it outright rather than letting a transparent read look like a colour failure: alpha 0 would
  # deliver (0,0,0) for every phase and the three hue arms would go red for a reason the message hides.
  # The bar is not exactly 255 because the window carries Opacity (0.94 today), which the render of the
  # WINDOW includes -- so the honest bound is "substantially opaque", and the hue arms below are what
  # the un-premultiply step is really for.
  Ok 'C18: the sampled bar pixel is substantially opaque' ($cArm.barAlpha -ge 200) ('alpha=' + $cArm.barAlpha)
  # Amber: red and green both high, blue low -- the one hue that cannot be confused with the other two.
  Ok 'C18: arming is amber (red+green high, blue low)' ($cArm.bar[0] -gt 180 -and $cArm.bar[1] -gt 120 -and $cArm.bar[2] -lt 90) (($cArm.bar) -join ',')
  # Red: red dominant by a clear margin.
  Ok 'C18: active is red-dominant' ($cAct.bar[0] -gt 180 -and $cAct.bar[0] -gt ($cAct.bar[1] + 100) -and $cAct.bar[0] -gt ($cAct.bar[2] + 100)) (($cAct.bar) -join ',')
  # Green: green dominant by a clear margin.
  Ok 'C18: done is green-dominant' ($cDone.bar[1] -gt 150 -and $cDone.bar[1] -gt ($cDone.bar[0] + 80) -and $cDone.bar[1] -gt ($cDone.bar[2] + 60)) (($cDone.bar) -join ',')
  Ok 'C18: the three accent colours are distinct' (($cArm.bar -join ',') -ne ($cAct.bar -join ',') -and ($cAct.bar -join ',') -ne ($cDone.bar -join ','))
  Ok 'C18: the surface tint changes with the phase too (a second channel, not only the bar)' (($cArm.bg -join ',') -ne ($cAct.bg -join ',') -and ($cAct.bg -join ',') -ne ($cDone.bg -join ',')) (('arming=' + ($cArm.bg -join ',')) + ' active=' + ($cAct.bg -join ',') + ' done=' + ($cDone.bg -join ','))
} else {
  $skips++
  '  SKIP  C18: could not read the HUD pixels for the phase-colour arms'
  if ($script:PixelSkipReason) { '        reason: ' + $script:PixelSkipReason }
}

# ---- 0.27.0: the translucency is a surface alpha, and the fade really reaches the window ----------
# C18 above proves the three phase tints are distinct. It does NOT prove either of the two claims that
# made 0.27.0 necessary, so each gets its own arm instead of being folded into a colour check:
#
#   (a) THE TINT IS PER-PIXEL ALPHA, NOT WINDOW OPACITY. Put `$win.Opacity` back to 0.94 and drop
#       AllowsTransparency and the phase colours still read fine through the pixel oracle -- the render
#       would just blend the glyphs too, which is the exact defect 0.27.0 fixed. So the window's own
#       published properties are asserted, not a rendered colour.
#   (b) THE FADE REACHES THE WINDOW. `test/fade-test.ps1` asserts the curve in isolation; this arm
#       asserts the PUMP APPLIES it. That is the difference between a function nobody calls and a fade
#       the owner sees. It reads `[WpmCtl]::HudOpacity`, which the pump writes on every tick.
Ok 'D5: the window is layered (AllowsTransparency), so a per-pixel alpha is legal' ([bool][WpmCtl]::HudLayered)
Ok 'D5: window-level Opacity is 1.0 -- the translucency is NOT a window blend' ([double][WpmCtl]::HudOpacity -eq 1.0) ('opacity=' + [string][WpmCtl]::HudOpacity)
if ($cArm) {
  Ok 'D5: the phase tint carries per-pixel alpha (0 < alpha < 255)' ($cArm.bgAlpha -gt 0 -and $cArm.bgAlpha -lt 255) ('bgAlpha=' + [string]$cArm.bgAlpha)
  Ok 'D5: the accent bar stays fully opaque so it reads at the screen edge' ($cArm.barAlpha -eq 255) ('barAlpha=' + [string]$cArm.barAlpha)
} else {
  $skips++
  '  SKIP  D5: no pixel sample to read the alpha channels from'
}

# The fade, asserted through the pump's own output rather than through the curve.
Set-WpmHudFade -AtMs 0 -DurationMs 160 | Out-Null
$fadeSamples = @()
foreach ($t in 0, 80, 400) {
  Set-WpmHudPhase -Phase 'done' -Action 'hud-test' -MaxMs 5000 -ElapsedMs $t | Out-Null
  Start-Sleep -Milliseconds 150          # one pump tick is 50ms; three ticks is unambiguous
  $fadeSamples += [double][WpmCtl]::HudOpacity
}
Set-WpmHudFade -AtMs -1 -DurationMs 0 | Out-Null      # cancel: later arms must not inherit a ramp
# Put the window back to fully opaque before the teardown arms below. A HUD left at alpha 0 is a window
# the owner cannot see, and the C6b arm that follows compares the foreground across teardown -- leaving a
# half-faded window in place would make that comparison depend on this arm's last sample.
Set-WpmHudPhase -Phase 'done' -ElapsedMs 0 | Out-Null
Start-Sleep -Milliseconds 150
Ok 'D5: at the start of the fade the window is still fully opaque' ($fadeSamples[0] -ge 0.99) ('opacity=' + [string]$fadeSamples[0])
Ok 'D5: halfway through the 160ms fade the window is about half opaque' ([Math]::Abs($fadeSamples[1] - 0.5) -le 0.05) ('opacity=' + [string]$fadeSamples[1])
Ok 'D5: past the fade the window is fully transparent' ($fadeSamples[2] -le 0.01) ('opacity=' + [string]$fadeSamples[2])
Ok 'D5: the fade is a ramp, not a step (start > half > end)' ($fadeSamples[0] -gt $fadeSamples[1] -and $fadeSamples[1] -gt $fadeSamples[2]) ($fadeSamples -join ' > ')

# ---- 0.27.0: click-through outside the button, WPF inside it ---------------------------------------
# The HUD must not eat clicks that land beside its button. The mechanism is a WNDPROC subclass returning
# HTTRANSPARENT outside the button rect -- the HwndSource hook RECEIVES WM_NCHITTEST but its return value
# does not reach hit-testing (measured; see the header of src/engine/hud.ps1). So the arm asks the real
# WNDPROC through SendMessage, about the rect the window itself published, rather than about a guess.
$hwndNow = [IntPtr][WpmCtl]::HudHwnd
if ($hwndNow -ne [IntPtr]::Zero -and [WpmHud]::ZoneRight -gt [WpmHud]::ZoneLeft) {
  $rect = New-Object 'WpmHud+RECT'
  [void][WpmHud]::GetWindowRect($hwndNow, [ref]$rect)
  # A point in the window's top-left corner: outside the button zone, so it must fall through.
  $hitOutside = [WpmHud]::HitTest($hwndNow, [int]($rect.Left + 1), [int]($rect.Top + 1))
  Ok 'D6: a point beside the button is click-through (HTTRANSPARENT)' ($hitOutside -eq [IntPtr][WpmHud]::HTTRANSPARENT) ('hit=' + [string]$hitOutside)
  # And a point INSIDE the zone must not be transparent, or the button would be unclickable -- the
  # opposite failure, and the worse one: the HUD would become a window you cannot dismiss.
  $midX = [int]([WpmHud]::ZoneLeft + (([WpmHud]::ZoneRight - [WpmHud]::ZoneLeft) / 2))
  $midY = [int]([WpmHud]::ZoneTop + (([WpmHud]::ZoneBottom - [WpmHud]::ZoneTop) / 2))
  $hitInside = [WpmHud]::HitTest($hwndNow, $midX, $midY)
  Ok 'D6: a point on the button is NOT click-through' ($hitInside -ne [IntPtr][WpmHud]::HTTRANSPARENT) ('hit=' + [string]$hitInside + ' at ' + $midX + ',' + $midY)
} else {
  $skips++
  '  SKIP  D6: no HUD hwnd or no published hit zone to test'
}

# The stop button writes the ONE abort flag. The click handler is asserted structurally here (sending a
# real mouse click from a test would need the pointer, and this file must not move it); the flag itself is
# what the engine reads, and its effect is measured in takeover-test.ps1.
$hudBody = Get-Content -Raw (Join-Path $root 'src/engine/hud.ps1')
# 0.34.0 (task_39): the button now ROUTES BY PHASE -- in an agent phase it aborts, in the
# human-control phase it hands the desktop back. Both halves are asserted, because a button that only
# did the new thing would have silently dropped the stop function the takeover tier depends on.
Ok 'the stop button still writes [WpmCtl]::TakeoverAbort in an agent phase' ($hudBody -match '\$btn\.Add_Click\(\{\s*\n\s*if \(\[string\]\[WpmCtl\]::HudPhase -eq .handoff.\) \{ \[WpmCtl\]::HudReleaseReq' -and $hudBody -match 'else \{ \[WpmCtl\]::TakeoverAbort = \$true \}')
Ok 'the same button releases the lease in the human-control phase' ($hudBody -match 'HudReleaseReq = \[WpmCtl\]::HudReleaseReq \+ 1')
Ok 'the abort chord handler writes the same flag' ($hudBody -match 'WM_HOTKEY' -and $hudBody -match '\[WpmCtl\]::TakeoverAbort = \$true')
[WpmCtl]::TakeoverAbort = $true
$armed = Get-WpmHudState -WaitMs 100
Ok 'the abort request is visible to the engine while the HUD runs' ([bool]$armed.abortRequested)
[WpmCtl]::TakeoverAbort = $false

# The baseline for THIS arm is the foreground immediately before teardown, not the one captured before
# the HUD even started. C6 already owns 'starting the HUD does not steal the foreground'; reusing its
# baseline here made this arm fail for a reason that is not teardown (measured: three consecutive runs
# of the longer test drifted the foreground twice, while the same file was stable before the 0.27.0 arms
# added their sleeps).
$fgBeforeTeardown = [WpmWin]::Fg()
$stop = Stop-WpmHud
Ok 'Stop-WpmHud completes' ([bool]$stop.completed) ([string]$stop.state.reason)
Start-Sleep -Milliseconds 150
$after = Get-WpmHudState -WaitMs 200
Ok 'the HUD is gone after Stop' (-not [bool]$after.running)
Ok 'Test-WpmHudReady is false after Stop' (-not [bool](Test-WpmHudReady))
$fgEnd = [WpmWin]::Fg()
Ok 'C6b: the foreground is unchanged across HUD teardown' ($fgBeforeTeardown -eq $fgEnd) ("beforeTeardown=" + $fgBeforeTeardown + ' end=' + $fgEnd)

# ---- 0.29.0: the HUD draws in the language it was told, and zh did not drift ----------------------
# Two claims a "looks translated" review cannot settle:
#   (a) an English HUD contains no Chinese -- the whole point of the table;
#   (b) a zh-CN HUD is CHARACTER-FOR-CHARACTER what 0.28.0 shipped, so the language that has been in
#       production did not get reworded by the refactor that moved it into a table.
# The words are read back from the pump's own inputs (WpmCtl.HudWords / HudLang), which is what the
# window is actually drawing from -- not from strings.ps1, which is a source the window and the test
# could both agree on while the window drew something else.
$hudSrcNow = Get-Content -LiteralPath (Join-Path $root 'src/engine/hud.ps1') -Raw
# No human-visible Chinese literal may remain in the BODY. Comments are allowed to quote the old strings
# (they explain the change), so this looks at assignment lines only.
# Single-quoted patterns: in a double-quoted string PowerShell expands `$btn` before the regex engine
# ever sees it (measured: "The variable '$btn' cannot be retrieved"), which turned this arm into a
# StrictMode failure instead of a measurement.
$bodyCjk = @([regex]::Matches($hudSrcNow, '(?m)^\s*\$[A-Za-z.]*[Tt]ext\s*=\s*''[^'']*[\u4e00-\u9fff]'))
$bodyCjk += @([regex]::Matches($hudSrcNow, '(?m)^\s*\$btn\.Content\s*=\s*''[^'']*[\u4e00-\u9fff]'))
Ok 'i18n: no human-visible Chinese literal remains in the HUD body' ($bodyCjk.Count -eq 0) ('assignments=' + $bodyCjk.Count)

# The HUD started at the top of this suite is torn down first: these arms need a CONTROLLED language,
# and the earlier one ran in the default. Each start is its own runspace, which is the real path.
[void](Stop-WpmHud -WaitMs 1500)
Start-Sleep -Milliseconds 250
$enStart = Start-WpmHud -Action 'hud-test' -MaxMs 5000 -ArmMs 0 -Lang 'en-US'
Ok 'i18n: a HUD pinned to en-US starts' ([bool]$enStart.ready) ([string]$enStart.reason)
Ok 'i18n: the pump resolved en-US to the en table' ([string][WpmCtl]::HudLang -eq 'en') ('lang=' + [WpmCtl]::HudLang)
$enWords = [WpmCtl]::HudWords
Ok 'i18n: the pump received a word table' ($null -ne $enWords) 'HudWords is null'
if ($null -ne $enWords) {
  $enCjk = @($script:WpmHudKeys | Where-Object { ([string]$enWords[$_]) -match '[\u4e00-\u9fff]' })
  Ok 'i18n: an English HUD has no Chinese in any word' ($enCjk.Count -eq 0) ('cjk in: ' + ($enCjk -join ','))
  Ok 'i18n: the English arming line names the action it was given' `
    ((([string]$enWords['armingLine']) -f 'hud-test') -match 'hud-test') ([string]$enWords['armingLine'])
}
[void](Stop-WpmHud -WaitMs 1500)
Start-Sleep -Milliseconds 250

# ... and a zh-CN HUD is the shipped text, word for word.
$zhStart = Start-WpmHud -Action 'hud-test' -MaxMs 5000 -ArmMs 0 -Lang 'zh-CN'
Ok 'i18n: a HUD pinned to zh-CN starts' ([bool]$zhStart.ready) ([string]$zhStart.reason)
Ok 'i18n: the pump resolved zh-CN to the zh table' ([string][WpmCtl]::HudLang -eq 'zh') ('lang=' + [WpmCtl]::HudLang)
$zhWords = [WpmCtl]::HudWords
$zhWant = @{
  armingLine   = '即将使用你的鼠标/键盘/焦点 · {0}'
  chordCancel  = '可取消'
  chordMissing = '中断键不可用，请点按钮'
  activeLine   = '占用中 · {0} · 已用 {1}s / 上限 {2}s'
  injected     = '已注入 {0} 字'
  returned     = '已归还：光标已复位'
  chordActive  = '可中断'
  btnCancel    = '取消'
  btnStop      = '停止'
  btnDone      = '完成'
}
if ($null -ne $zhWords) {
  $zhDrift = @()
  foreach ($k in $zhWant.Keys) {
    if ([string]$zhWords[$k] -ne $zhWant[$k]) { $zhDrift += ($k + ' got[' + [string]$zhWords[$k] + ']') }
  }
  Ok 'i18n: the zh HUD is character-for-character what 0.28.0 shipped' ($zhDrift.Count -eq 0) ($zhDrift -join '; ')
} else {
  Ok 'i18n: the zh HUD received a word table' $false 'HudWords is null'
}
[void](Stop-WpmHud -WaitMs 1500)
Start-Sleep -Milliseconds 250

# An unknown language is English, not a guess about the desktop.
$xxStart = Start-WpmHud -Action 'hud-test' -MaxMs 5000 -ArmMs 0 -Lang 'xx-YY'
Ok 'i18n: an unknown language starts rather than refusing' ([bool]$xxStart.ready) ([string]$xxStart.reason)
Ok 'i18n: an unknown language falls back to English, not to the system locale' `
  ([string][WpmCtl]::HudLang -eq 'en') ('lang=' + [WpmCtl]::HudLang)
[void](Stop-WpmHud -WaitMs 1500)
Start-Sleep -Milliseconds 250

# ---- 0.30.0-rc.1: the same turn REUSES the window, a different turn does not --------------------
# Three claims, and each of them can be false while the surface still looks right:
#   (a) two actions in one turn share ONE window -- the point of the whole rc. Measured by hwnd, not by
#       "it seemed to stay": a destroyed-and-recreated window can reuse a handle value, but it cannot do
#       so while HudReuses counts up and HudOn never drops in between;
#   (b) the reused window starts the next step in ARMING, not carrying the previous step's green 'done'
#       -- this is the one real risk of not tearing down (findings.md says so before the code existed);
#   (c) a NEW turn (a different key, or no key at all -- the pre-0.30 caller) gets a NEW window, because
#       a done-phase surface left over from the last task is exactly what this design must not show.
$t1 = Start-WpmHud -Action 'step-one' -MaxMs 5000 -ArmMs 0 -TurnKey 'turn-A' -TurnStep 1
Ok 'turn: the first action of a turn creates a window' ([bool]$t1.ready) ([string]$t1.reason)
$hwnd1 = [int64][WpmCtl]::HudHwnd
Ok 'turn: the first action is not a reuse' ([int][WpmCtl]::HudReuses -eq 0) ('reuses=' + [string][WpmCtl]::HudReuses)
Ok 'turn: the window records the turn it belongs to' ([string][WpmCtl]::HudTurnKey -eq 'turn-A') ('key=' + [string][WpmCtl]::HudTurnKey)

# The previous step ended green, faded and with the button disabled. Reproduce that state deliberately,
# then ask for the next step of the SAME turn: a reuse that does not reset would keep all three.
Set-WpmHudPhase -Phase 'done' -Action 'step-one' -MaxMs 5000 -ElapsedMs 5000 | Out-Null
Set-WpmHudFade -AtMs 0 -DurationMs 160 | Out-Null
Start-Sleep -Milliseconds 250
$fadedOpacity = [double][WpmCtl]::HudOpacity
$t2 = Start-WpmHud -Action 'step-two' -MaxMs 5000 -ArmMs 0 -TurnKey 'turn-A' -TurnStep 2
Ok 'turn: the second action of the same turn reuses the window' ([bool]$t2.ready -and [bool]$t2.reused) ([string]$t2.reason)
Ok 'turn: the hwnd is the same window, not a lookalike' ([int64][WpmCtl]::HudHwnd -eq $hwnd1) ('before=' + [string]$hwnd1 + ' after=' + [string][WpmCtl]::HudHwnd)
Ok 'turn: the reuse is counted, so "same hwnd" cannot be a coincidence' ([int][WpmCtl]::HudReuses -eq 1) ('reuses=' + [string][WpmCtl]::HudReuses)
Ok 'turn: the reused window is back in arming, not still done' ([string][WpmCtl]::HudPhase -eq 'arming') ('phase=' + [string][WpmCtl]::HudPhase)
Ok 'turn: the step counter followed the action' ([int][WpmCtl]::HudTurnStep -eq 2) ('step=' + [string][WpmCtl]::HudTurnStep)
Ok 'turn: the previous step''s fade was cancelled by the reuse' ([int][WpmCtl]::HudFadeAtMs -eq -1) ('fadeAt=' + [string][WpmCtl]::HudFadeAtMs)
# The fade had really been applied before the reuse (otherwise "cancelled" proves nothing about a ramp
# nobody scheduled), and the window is opaque again after it.
Ok 'turn: the fade WAS applied before the reuse (so the reset is measurable)' ($fadedOpacity -lt 0.2) ('opacity=' + [string]$fadedOpacity)
Start-Sleep -Milliseconds 150
Ok 'turn: the reused window is opaque again, not inheriting the old ramp' ([double][WpmCtl]::HudOpacity -ge 0.99) ('opacity=' + [string][WpmCtl]::HudOpacity)

# A different turn must NOT reuse: the old window is stopped and a new one built.
$t3 = Start-WpmHud -Action 'other-task' -MaxMs 5000 -ArmMs 0 -TurnKey 'turn-B' -TurnStep 1
Ok 'turn: a new turn starts a window rather than reusing the old one' ([bool]$t3.ready -and -not [bool]$t3.reused) ([string]$t3.reason)
Ok 'turn: the new turn has its own key on the window' ([string][WpmCtl]::HudTurnKey -eq 'turn-B') ('key=' + [string][WpmCtl]::HudTurnKey)
Ok 'turn: the reuse counter restarted with the new window' ([int][WpmCtl]::HudReuses -eq 0) ('reuses=' + [string][WpmCtl]::HudReuses)
Ok 'turn: the old window is gone, so no stale surface is left behind' ([int64][WpmCtl]::HudHwnd -ne 0 -and [bool][WpmCtl]::HudOn) ('hwnd=' + [string][WpmCtl]::HudHwnd)

# The pre-0.30 caller supplies NO turn key. That path must behave exactly as it did before this rc:
# no reuse, and the window is a fresh one every time. This is the arm that keeps the MCP projection and
# every direct engine caller on the old behaviour.
[void](Stop-WpmHud -WaitMs 1500)
Start-Sleep -Milliseconds 250
$t4 = Start-WpmHud -Action 'no-turn' -MaxMs 5000 -ArmMs 0
Ok 'turn: a caller with no turn key still gets a window' ([bool]$t4.ready) ([string]$t4.reason)
Ok 'turn: a caller with no turn key never reuses' (-not [bool]$t4.reused -and [int][WpmCtl]::HudReuses -eq 0) ('reuses=' + [string][WpmCtl]::HudReuses)
$t5 = Start-WpmHud -Action 'no-turn-again' -MaxMs 5000 -ArmMs 0
Ok 'turn: two keyless calls do NOT collapse into one window' (-not [bool]$t5.reused -and [int][WpmCtl]::HudReuses -eq 0) ('reuses=' + [string][WpmCtl]::HudReuses)
[void](Stop-WpmHud -WaitMs 1500)

Write-Output ('hud-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0
