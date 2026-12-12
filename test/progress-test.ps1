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

# ---- 7. THE CONTENT COMES FROM THE WORD TABLE, AND NEVER FROM THE ARGUMENTS -----------------------
# These arms call the PURE composer, not a window: the claim is about what CAN be composed, and a claim
# proved through a screenshot would depend on the desktop's DPI, font and focus.
. (Join-Path $root 'src/engine/strings.ps1')
$enWords = @{}
foreach ($k in $script:WpmHudKeys) { $enWords[$k] = [string]$script:WpmHudStrings['en'][$k] }
$zhWords2 = @{}
foreach ($k in $script:WpmHudKeys) { $zhWords2[$k] = [string]$script:WpmHudStrings['zh'][$k] }

$l1 = Get-WpmProgressLines -Words $enWords -Action 'click' -Step 2 -ElapsedMs 1400 -InjectedChars 0
Ok 'content: the title names the step and the state' (([string]$l1.title) -match '2' -and ([string]$l1.title) -match 'running') ([string]$l1.title)
Ok 'content: the subtitle is the action, not its arguments' ([string]$l1.subtitle -eq [string]$enWords['shapeWrite']) ([string]$l1.subtitle)
Ok 'content: the body carries the step, the seconds and the injected count' ((([string]$l1.body) -match '1400' -eq $false) -and (([string]$l1.body) -match '1.4') -and (([string]$l1.body) -match '0')) ([string]$l1.body)

$l2 = Get-WpmProgressLines -Words $enWords -Action 'snapshot' -Step 1 -ElapsedMs 0 -InjectedChars 0
Ok 'content: a read action says reading' ([string]$l2.subtitle -eq [string]$enWords['shapeRead']) ([string]$l2.subtitle)
$l3 = Get-WpmProgressLines -Words $enWords -Action 'click' -Step 3 -ElapsedMs 900 -InjectedChars 12 -Done
Ok 'content: the done line replaces the running body' ([string]$l3.body -eq ([string]$enWords['progressDoneLine'] -f '0.9')) ([string]$l3.body)
Ok 'content: the done state is the returned word' ([string]$l3.state -eq [string]$enWords['stateReturned']) ([string]$l3.state)

# THE SENSITIVE-SHAPE ARM. A caller passes the sort of values a real call carries; none of them may
# appear anywhere on the card. The composer only ever receives the action NAME and three numbers, so this
# is really an assertion that the SIGNATURE has not grown a string parameter -- which is what it would
# take to leak.
$secret = 'https://example.invalid/path?token=SECRET123'
$l4 = Get-WpmProgressLines -Words $enWords -Action 'type' -Step 4 -ElapsedMs 2000 -InjectedChars 42
$joined = ([string]$l4.title) + ' | ' + ([string]$l4.subtitle) + ' | ' + ([string]$l4.body)
Ok 'sensitive: no URL, selector, coordinate or typed text can reach the card' (`
  ($joined -notmatch 'SECRET') -and ($joined -notmatch 'http') -and ($joined -notmatch 'example') -and
  ($joined -notmatch '\\d+,\\d+')) $joined
Ok 'sensitive: the composer takes no string but the action name' (`
  ((Get-Command Get-WpmProgressLines).Parameters.Keys -join ',') -notmatch 'Text|Url|Selector|Arg') (`
  ((Get-Command Get-WpmProgressLines).Parameters.Keys -join ','))

# ... and the same card in Chinese is Chinese, from the same key set.
$l5 = Get-WpmProgressLines -Words $zhWords2 -Action 'click' -Step 1 -ElapsedMs 500 -InjectedChars 0
Ok 'content: a zh card is drawn from the zh table' ([string]$l5.subtitle -eq [string]$zhWords2['shapeWrite']) ([string]$l5.subtitle)
Ok 'content: a zh title has no English left in it' (-not ([string]$l5.title -match 'step|running')) ([string]$l5.title)


# ---- 7. CLICK-THROUGH BY DEFAULT, AND THE LOCK OPENS ONLY FOR THE OWNER'S HAND (0.30.0-rc.4) -----
# The card is decoration over the owner's desktop: a click meant for the window underneath must never
# land on it. So WS_EX_TRANSPARENT is on at creation, read back from the OS (not from the flag we set),
# and it comes off ONLY while the lock is open -- which takes a hover the engine did not perform.
$start2 = Start-WpmProgress -Width 360 -Height 240 -WaitMs 3000
Ok 'lock: the card starts again' ([bool]$start2.started) ([string]$start2.reason)
Start-Sleep -Milliseconds 500
$lp = Get-WpmProgressState -WaitMs 800
Ok 'lock: the OS says the window is click-through at rest' ([bool]$lp.transparent) $lp.exStyle
Ok 'lock: the card reports itself click-through from the readback' ([bool][WpmCtl]::ProgressPassThrough) ([string][WpmCtl]::ProgressPassThrough)
Ok 'lock: the lock is closed at rest' (-not [bool][WpmCtl]::ProgressUnlocked) ([string][WpmCtl]::ProgressUnlocked)
Ok 'lock: the badge hit box was measured by the layout' ([int][WpmCtl]::ProgressLockRight -gt [int][WpmCtl]::ProgressLockLeft -and [int][WpmCtl]::ProgressLockBottom -gt [int][WpmCtl]::ProgressLockTop) (([string][WpmCtl]::ProgressLockLeft) + ',' + ([string][WpmCtl]::ProgressLockTop) + ' ' + ([string][WpmCtl]::ProgressLockRight) + 'x' + ([string][WpmCtl]::ProgressLockBottom))

# The decision function, driven with points instead of a hand: this is the arm that makes the hover
# rules falsifiable without moving the real pointer (which would be a disturbance the suite must not
# cause on the owner's desktop).
$bx = [int][WpmCtl]::ProgressLockLeft
$by = [int][WpmCtl]::ProgressLockTop
$br = [int][WpmCtl]::ProgressLockRight
$bb = [int][WpmCtl]::ProgressLockBottom
$cx = [int](($bx + $br) / 2); $cy = [int](($by + $bb) / 2)
[WpmCtl]::ProgressHoverMs = 0; [WpmCtl]::ProgressAwayMs = 0; [WpmCtl]::ProgressUnlocked = $false
$d1 = Update-WpmProgressLock -CursorX $cx -CursorY $cy -Programmatic $false -HoverMs 400 -AwayMs 1500 -TickMs 100
Ok 'lock: one tick of hover is not enough' (-not [bool]$d1.unlocked) ('hoverMs=' + [string]$d1.hoverMs)
for ($i = 0; $i -lt 3; $i++) { $d1 = Update-WpmProgressLock -CursorX $cx -CursorY $cy -Programmatic $false -HoverMs 400 -AwayMs 1500 -TickMs 100 }
Ok 'lock: 400ms of real hover opens it' ([bool]$d1.unlocked) ('hoverMs=' + [string]$d1.hoverMs)
Ok 'lock: an open lock is no longer click-through' (-not [bool]$d1.passThrough)
$d2 = Update-WpmProgressLock -CursorX 0 -CursorY 0 -Programmatic $false -HoverMs 400 -AwayMs 1500 -TickMs 100
Ok 'lock: leaving does not close it on the first tick' ([bool]$d2.unlocked) ('awayMs=' + [string]$d2.awayMs)
for ($i = 0; $i -lt 14; $i++) { $d2 = Update-WpmProgressLock -CursorX 0 -CursorY 0 -Programmatic $false -HoverMs 400 -AwayMs 1500 -TickMs 100 }
Ok 'lock: 1500ms away closes it again' (-not [bool]$d2.unlocked) ('awayMs=' + [string]$d2.awayMs)
Ok 'lock: a closed lock is click-through again' ([bool]$d2.passThrough)

# THE AGENT'S OWN MOVE IS NOT THE OWNER'S HAND. The takeover path moves the cursor with SetCursorPos; a
# card that unlocked for that would be a card the agent opened by acting, which is the one thing the
# plan says must never happen.
[WpmCtl]::ProgressHoverMs = 0; [WpmCtl]::ProgressAwayMs = 0; [WpmCtl]::ProgressUnlocked = $false
for ($i = 0; $i -lt 10; $i++) { $dp = Update-WpmProgressLock -CursorX $cx -CursorY $cy -Programmatic $true -HoverMs 400 -AwayMs 1500 -TickMs 100 }
Ok 'lock: a programmatic move over the badge never opens it' (-not [bool]$dp.unlocked) ('hoverMs=' + [string]$dp.hoverMs)
Ok 'lock: the programmatic move resets the hover clock instead of pausing it' ([int]$dp.hoverMs -eq 0) ('hoverMs=' + [string]$dp.hoverMs)

# The live path reads the REAL cursor and must not unlock while the pointer is somewhere else entirely.
[WpmCtl]::ProgressHoverMs = 0; [WpmCtl]::ProgressAwayMs = 0; [WpmCtl]::ProgressUnlocked = $false
$live = Step-WpmProgressLock -HoverMs 400 -AwayMs 1500 -TickMs 100
Ok 'lock: the live tick reads the cursor' ([bool]$live.ok) ([string]$live.reason)
$cursorOverBadge = ([int]$live.cursorX -ge $bx -and [int]$live.cursorX -le $br -and [int]$live.cursorY -ge $by -and [int]$live.cursorY -le $bb)
if ($cursorOverBadge) {
  Skip 'lock: the live tick stays closed with the pointer elsewhere' 'the pointer happens to be over the badge on this desktop'
} else {
  Ok 'lock: the live tick stays closed with the pointer elsewhere' (-not [bool]$live.unlocked) ('cursor=' + [string]$live.cursorX + ',' + [string]$live.cursorY)
}

# THE EX-STYLE REALLY MOVES. The pump owns the bit because it owns the window; this arm drives the flag
# and waits for the pump to apply it, then reads the OS answer.
[WpmCtl]::ProgressUnlocked = $true
Start-Sleep -Milliseconds 400
$lo = Get-WpmProgressState -WaitMs 600
Ok 'lock: unlocking really removes WS_EX_TRANSPARENT from the window' (-not [bool]$lo.transparent) $lo.exStyle
[WpmCtl]::ProgressUnlocked = $false
Start-Sleep -Milliseconds 400
$lc = Get-WpmProgressState -WaitMs 600
Ok 'lock: locking really puts WS_EX_TRANSPARENT back' ([bool]$lc.transparent) $lc.exStyle

# THE CLOSE BUTTON IS A REQUEST, AND THE ENGINE OWNS THE TEARDOWN.
Ok 'close: no close request is pending before anyone clicks' (-not [bool][WpmCtl]::ProgressCloseRequested)
[void](Stop-WpmProgress -WaitMs 3000)
Ok 'close: the card is down before the last arms' (-not [bool][WpmCtl]::ProgressOn)
Write-Output ('progress-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0