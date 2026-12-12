# fade-test.ps1 -- the HUD fade curve, asserted without creating a window.
#
# WHY THIS EXISTS. 0.27.0 shipped `FadeOpacity(elapsed, at, duration)` as the whole fade mechanism:
# the pump asks the curve for an opacity every tick and writes it to the surface. The curve therefore
# decides what the owner sees at every millisecond of the ramp, and until this file existed NOTHING
# asserted it -- `hud-test.ps1` needs a real window and only samples the three phase colours, so a
# curve that returned 1.0 forever (a fade that never fades) or 0.0 immediately (a window that blinks
# out) would have passed every gate in this repository.
#
# WHAT IT PINS. The three points the design names (t=0 -> 1.0, t=half -> 0.5, t>=duration -> 0.0),
# the monotonicity of the ramp between them, and the two degenerate inputs the pump can actually
# produce: no fade scheduled (`HudFadeAtMs = -1`, the default) and a zero-length duration. Both must
# return 1.0 rather than throwing -- a pump tick that throws takes the HUD down with it.
#
# Runs in well under a second, no UIA, no P/Invoke, no windows created. Exit code 1 on any failure.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\src\engine\win.ps1')
# hud.ps1 defines the wrapper below; dot-sourcing it only declares the WpmHud type and a here-string,
# it starts nothing (Start-WpmHud is the entry point and this file never calls it).
. (Join-Path $PSScriptRoot '..\src\engine\hud.ps1')

$script:pass = 0
$script:fail = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}

# The duration the HUD actually uses when it schedules a fade.
$dur = 160

# ---- the three named points ----------------------------------------------------------------
Ok 't=0 is fully opaque' ([WpmCtl]::FadeOpacity(0, 0, $dur) -eq 1.0) ([string][WpmCtl]::FadeOpacity(0, 0, $dur))
Ok 't=half duration is half opaque' ([WpmCtl]::FadeOpacity(80, 0, $dur) -eq 0.5) ([string][WpmCtl]::FadeOpacity(80, 0, $dur))
Ok 't=duration is fully transparent' ([WpmCtl]::FadeOpacity($dur, 0, $dur) -eq 0.0) ([string][WpmCtl]::FadeOpacity($dur, 0, $dur))
Ok 't past duration stays fully transparent' ([WpmCtl]::FadeOpacity(5000, 0, $dur) -eq 0.0) ([string][WpmCtl]::FadeOpacity(5000, 0, $dur))

# ---- the ramp is monotone: a curve that went back up would read as a flicker ---------------
$prev = 1.01
$mono = $true
foreach ($t in 0..$dur) {
  $v = [WpmCtl]::FadeOpacity($t, 0, $dur)
  if ($v -gt $prev) { $mono = $false; break }
  $prev = $v
}
Ok 'the ramp never goes back up (no flicker)' $mono

# ---- a fade scheduled in the future holds at full opacity until then ------------------------
Ok 'before the scheduled instant the window is fully opaque' ([WpmCtl]::FadeOpacity(999, 1000, $dur) -eq 1.0) ([string][WpmCtl]::FadeOpacity(999, 1000, $dur))
Ok 'at the scheduled instant the ramp starts' ([WpmCtl]::FadeOpacity(1000, 1000, $dur) -eq 1.0) ([string][WpmCtl]::FadeOpacity(1000, 1000, $dur))
Ok 'halfway through a scheduled ramp it is half opaque' ([WpmCtl]::FadeOpacity(1080, 1000, $dur) -eq 0.5) ([string][WpmCtl]::FadeOpacity(1080, 1000, $dur))

# ---- the degenerate inputs the pump can actually produce -----------------------------------
# HudFadeAtMs defaults to -1: "no fade was scheduled". The window must hold, not blink out.
Ok 'no fade scheduled (-1) holds at full opacity' ([WpmCtl]::FadeOpacity(99999, -1, $dur) -eq 1.0) ([string][WpmCtl]::FadeOpacity(99999, -1, $dur))
# HudFadeDurMs defaults to 0. A zero-length fade must be a hold, not a divide-by-zero.
Ok 'zero duration holds instead of dividing by zero' ([WpmCtl]::FadeOpacity(50, 0, 0) -eq 1.0) ([string][WpmCtl]::FadeOpacity(50, 0, 0))
Ok 'negative duration holds too' ([WpmCtl]::FadeOpacity(50, 0, -5) -eq 1.0) ([string][WpmCtl]::FadeOpacity(50, 0, -5))
Ok 'a negative elapsed time does not throw' ([WpmCtl]::FadeOpacity(-10, 0, $dur) -eq 1.0) ([string][WpmCtl]::FadeOpacity(-10, 0, $dur))

# ---- the wrapper the HUD calls is the same curve ------------------------------------------
# `Get-WpmHudFadeOpacity` exists so the pump and a test read one function; if it ever diverged from
# the static method the pump would be running something nothing asserts.
$wrap = Get-WpmHudFadeOpacity -ElapsedMs 80 -FadeAtMs 0 -FadeDurMs $dur
Ok 'the wrapper returns the same value as the static method' ($wrap -eq [WpmCtl]::FadeOpacity(80, 0, $dur)) ('wrap=' + [string]$wrap)

Write-Output ('fade-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed')
if ($script:fail -gt 0) { exit 1 }
exit 0
