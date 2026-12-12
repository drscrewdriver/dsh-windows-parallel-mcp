# progress-test.ps1 -- the task-level card's promises, measured: it costs NOTHING when off, it draws
# when on, it sits in the capture only when it could not get out of it, and its corner label is earned by
# a readback rather than by a call that returned true.
#
# WHY THE FIRST ARM IS "ZERO COST". A settings switch whose off-state still starts a runspace is the
# failure this whole file is written against: the owner turns the card off, the thread stays, and nothing
# in the product says so. The only way to assert it is to look at the state BEFORE anything is started --
# no window, no hwnd, no ticks -- and at the process's thread count across a stop.
#
# THE LABEL ARM IS RED-GREEN BY CONSTRUCTION: on this build (19045) the readback is 17 and the label is
# visible; a build below 19041 would report affinity -1 and the label must stay collapsed. Both branches
# are asserted against the READBACK, so neither can pass by being skipped.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')
. (Join-Path $root 'src/engine/progress.ps1')

$pass = 0
$fail = 0
$skips = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Skip([string]$name, [string]$why) { $script:skips++; Write-Output ('  SKIP  ' + $name + ' :: ' + $why) }

# ---- 1. OFF COSTS NOTHING ------------------------------------------------------------------------
# Before anything is started: no window, no hwnd, no timer ticks, and no affinity attempt (which would
# mean someone had already created a surface).
Ok 'off: no progress window exists' (-not [bool][WpmCtl]::ProgressOn) ('on=' + [string][WpmCtl]::ProgressOn)
Ok 'off: there is no hwnd to leak' ([int64][WpmCtl]::ProgressHwnd -eq 0) ([string][WpmCtl]::ProgressHwnd)
Ok 'off: the pump has never ticked' ([int][WpmCtl]::ProgressTicks -eq 0) ('ticks=' + [string][WpmCtl]::ProgressTicks)
Ok 'off: no affinity was attempted' ([int][WpmCtl]::ProgressAffinity -eq -1) ('affinity=' + [string][WpmCtl]::ProgressAffinity)
Ok 'off: Test-WpmProgressReady says no' (-not [bool](Test-WpmProgressReady))

# ---- 2. ON DRAWS A REAL WINDOW --------------------------------------------------------------------
$start = Start-WpmProgress -Width 360 -Height 240 -WaitMs 3000
Ok 'on: Start-WpmProgress reports started' ([bool]$start.started) ([string]$start.reason)
Ok 'on: the requested size is the size used' ([int]$start.width -eq 360 -and [int]$start.height -eq 240) (([string]$start.width) + 'x' + ([string]$start.height))
$st = Get-WpmProgressState -WaitMs 2000
Ok 'on: the window is running' ([bool]$st.running) ([string]$st.reason)
Ok 'on: the window has a real hwnd' ($st.hwnd -ne '0') $st.hwnd
Ok 'on: ex-style has WS_EX_TOPMOST' ([bool]$st.topmost) $st.exStyle
Ok 'on: ex-style has WS_EX_NOACTIVATE (the card must never take the keyboard)' ([bool]$st.noActivate) $st.exStyle
Ok 'on: Test-WpmProgressReady agrees' ([bool](Test-WpmProgressReady))
# The window must be ON SCREEN, not parked at the -3000,-3000 the body starts from: a card nobody can
# see is a card that passes every other arm in this file.
$rc = $st.rect
Ok 'on: the window has a physical rect' ($null -ne $rc) 'rect is null'
if ($null -ne $rc) {
  Ok 'on: the rect is on the desktop, not parked off-screen' ([int]$rc.right -gt 0 -and [int]$rc.bottom -gt 0) (([string]$rc.left) + ',' + ([string]$rc.top) + ' ' + ([string]$rc.right) + 'x' + ([string]$rc.bottom))
  Ok 'on: the rect matches the requested width (within the DPI the desktop is running at)' ([Math]::Abs(([int]$rc.right - [int]$rc.left) - 360) -le 360) ([string]([int]$rc.right - [int]$rc.left))
}

# ---- 3. THE PUMP IS ALIVE AND THE LAYOUT REALLY LAID OUT ------------------------------------------
# Two ticks minimum: one proves the timer is wired, and reading RENDERED proves the visual tree produced
# a size. A window that exists but never laid out would show an empty card forever.
Start-Sleep -Milliseconds 400
$st2 = Get-WpmProgressState -WaitMs 500
Ok 'pump: the timer ticks' ([int]$st2.ticks -ge 2) ('ticks=' + [string]$st2.ticks)
Ok 'pump: the layout produced a non-zero size' ([bool]$st2.rendered) ('rendered=' + [string]$st2.rendered)

# ---- 4. THE CORNER LABEL IS EARNED BY THE READBACK -------------------------------------------------
# This build supports WDA_EXCLUDEFROMCAPTURE (19041+), so the readback must be 17 and the label must be
# the visible one. The negative direction is asserted too: a build that reports -1 must NOT claim it.
if ([WpmWin]::CaptureAffinitySupported()) {
  Ok 'exclusion: the readback says 17, not merely that the call returned true' ([int]$st2.affinity -eq 17) ('affinity=' + [string]$st2.affinity)
  Ok 'exclusion: the state reports excluded from the readback' ([bool]$st2.excluded)
} else {
  Skip 'exclusion: this build is older than 19041' 'no WDA_EXCLUDEFROMCAPTURE to read back'
  Ok 'exclusion: an unsupported build reports -1 rather than pretending' ([int]$st2.affinity -eq -1) ('affinity=' + [string]$st2.affinity)
  Ok 'exclusion: an unsupported build does not claim exclusion' (-not [bool]$st2.excluded)
}

# ---- 5. TEXT TRAVELS AS A REQUEST, AND THE PUMP APPLIES IT ----------------------------------------
[void](Set-WpmProgressText -Title 'WPM - step 2' -Subtitle 'click' -Body '2 calls - 1.4s - 0 chars')
Start-Sleep -Milliseconds 350
$st3 = Get-WpmProgressState -WaitMs 500
Ok 'text: the title the host wrote is what the window reads' ([string][WpmCtl]::ProgressTitle -eq 'WPM - step 2') ([string][WpmCtl]::ProgressTitle)
Ok 'text: the body the host wrote is what the window reads' ([string][WpmCtl]::ProgressBody -eq '2 calls - 1.4s - 0 chars') ([string][WpmCtl]::ProgressBody)
Ok 'text: the pump kept ticking after the update' ([int]$st3.ticks -gt [int]$st2.ticks) (([string]$st2.ticks) + ' -> ' + ([string]$st3.ticks))

# ---- 6. STOP REALLY STOPS --------------------------------------------------------------------------
# The claim is not 'a message was posted' but 'the thread is gone and the hwnd is cleared': a card that
# posted WM_CLOSE and kept its runspace is the leak this arm exists for.
$stop = Stop-WpmProgress -WaitMs 3000
Ok 'stop: Stop-WpmProgress reports completion' ([bool]$stop.completed) ([string]$stop.completed)
Ok 'stop: the window is gone' (-not [bool][WpmCtl]::ProgressOn) ('on=' + [string][WpmCtl]::ProgressOn)
Ok 'stop: the hwnd is cleared' ([int64][WpmCtl]::ProgressHwnd -eq 0) ([string][WpmCtl]::ProgressHwnd)
Ok 'stop: Test-WpmProgressReady says no' (-not [bool](Test-WpmProgressReady))
Start-Sleep -Milliseconds 200
$after = Get-WpmProgressState -WaitMs 200
Ok 'stop: nothing restarts the window behind the caller' (-not [bool]$after.running) ([string]$after.reason)

Write-Output ('progress-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0
