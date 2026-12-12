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

# ---- 8. POSITION PRESETS ARE ARITHMETIC, NOT A DRAG (0.30.0-rc.5) --------------------------------
# Six presets, asserted without moving a real window six times: the placement is a pure function of the
# screen box and the card size, which is also why a multi-monitor desktop with a negative origin works.
$sx = 0; $sy = 0; $sw = 1920; $sh = 1080; $cw = 360; $ch = 240
$br = Get-WpmProgressRect -Preset 'bottom-right' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch
Ok 'preset: bottom-right is inset by the margin from both edges' ([int]$br.left -eq (1920 - 360 - 24) -and [int]$br.top -eq (1080 - 240 - 24)) (([string]$br.left) + ',' + ([string]$br.top))
$bl = Get-WpmProgressRect -Preset 'bottom-left' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch
Ok 'preset: bottom-left is the same inset on the other side' ([int]$bl.left -eq 24 -and [int]$bl.top -eq (1080 - 240 - 24)) (([string]$bl.left) + ',' + ([string]$bl.top))
$tr = Get-WpmProgressRect -Preset 'top-right' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch
Ok 'preset: top-right is the vertical mirror of bottom-right' ([int]$tr.left -eq (1920 - 360 - 24) -and [int]$tr.top -eq 24) (([string]$tr.left) + ',' + ([string]$tr.top))
$tl = Get-WpmProgressRect -Preset 'top-left' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch
Ok 'preset: top-left is the fourth corner' ([int]$tl.left -eq 24 -and [int]$tl.top -eq 24) (([string]$tl.left) + ',' + ([string]$tl.top))
$ce = Get-WpmProgressRect -Preset 'center' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch
Ok 'preset: center is centred, not cornered' ([int]$ce.left -eq 780 -and [int]$ce.top -eq 420) (([string]$ce.left) + ',' + ([string]$ce.top))
# A monitor whose origin is negative (this desktop has one) must not send the card to the wrong screen.
$neg = Get-WpmProgressRect -Preset 'bottom-right' -ScreenLeft -1920 -ScreenTop -200 -ScreenWidth 1920 -ScreenHeight 1080 -Width $cw -Height $ch
Ok 'preset: a negative screen origin is honoured' ([int]$neg.left -eq (-1920 + 1920 - 360 - 24) -and [int]$neg.top -eq (-200 + 1080 - 240 - 24)) (([string]$neg.left) + ',' + ([string]$neg.top))
# CUSTOM IS CLAMPED: a position dragged past the edge comes back instead of vanishing.
$cust = Get-WpmProgressRect -Preset 'custom' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch -CustomX 99999 -CustomY -99999
Ok 'preset: custom is clamped to the desktop' ([int]$cust.left -eq (1920 - 360) -and [int]$cust.top -eq 0) (([string]$cust.left) + ',' + ([string]$cust.top))
Ok 'preset: the clamp is reported, not silent' ([bool]$cust.clamped)
$custOk = Get-WpmProgressRect -Preset 'custom' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch -CustomX 500 -CustomY 300
Ok 'preset: a custom point inside the desktop is used as given' ([int]$custOk.left -eq 500 -and [int]$custOk.top -eq 300 -and -not [bool]$custOk.clamped) (([string]$custOk.left) + ',' + ([string]$custOk.top))
$bogus = Get-WpmProgressRect -Preset 'middle-ish' -ScreenLeft $sx -ScreenTop $sy -ScreenWidth $sw -ScreenHeight $sh -Width $cw -Height $ch
Ok 'preset: an unknown name falls back to bottom-right and says it is unknown' ([int]$bogus.left -eq (1920 - 360 - 24) -and -not [bool]$bogus.known) (([string]$bogus.left) + ',' + ([string]$bogus.top))
Ok 'preset: the six names are exactly the six the engine implements' ((($s = Get-WpmProgressPresetNames) -join ',') -eq 'bottom-right,bottom-left,top-right,top-left,center,custom') ($s -join ',')

# The live window really moves: ask for top-left and read the window's OWN rect.
$pl = Start-WpmProgress -Width 360 -Height 240 -WaitMs 3000 -Preset 'top-left'
Ok 'preset: a window started at top-left reports started' ([bool]$pl.started) ([string]$pl.reason)
Start-Sleep -Milliseconds 400
$pls = Get-WpmProgressState -WaitMs 800
Ok 'preset: the preset that produced the rect is reported' ([string][WpmCtl]::ProgressPreset -eq 'top-left') ([string][WpmCtl]::ProgressPreset)
Ok 'preset: the live window is near the top-left of the desktop' ([int]$pls.rect.left -lt 200 -and [int]$pls.rect.top -lt 200) (([string]$pls.rect.left) + ',' + ([string]$pls.rect.top))
[void](Stop-WpmProgress -WaitMs 3000)

# ---- 9. LINGER: AN ABSOLUTE STAMP, NOT A COUNTDOWN (0.30.0-rc.5) ----------------------------------
# A countdown restarted by every tick is how a card that was supposed to leave after 20s stays forever.
[void](Set-WpmProgressLinger -Cancel)
$none = Test-WpmProgressExpired -NowMs ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
Ok 'linger: nothing scheduled is not expired' (-not [bool]$none.scheduled -and -not [bool]$none.expired -and [int]$none.remainingMs -eq -1) ([string]$none.remainingMs)
$sched = Set-WpmProgressLinger -AfterMs 20000
Ok 'linger: scheduling reports the remaining time' ([int]$sched.remainingMs -eq 20000) ([string]$sched.remainingMs)
$mid = Test-WpmProgressExpired -NowMs ([long]$sched.lingerAtMs - 15000)
Ok 'linger: 5s in there are 15s left' ([int]$mid.remainingMs -eq 15000 -and -not [bool]$mid.expired) ([string]$mid.remainingMs)
$edge = Test-WpmProgressExpired -NowMs ([long]$sched.lingerAtMs)
Ok 'linger: the boundary itself is expired' ([bool]$edge.expired -and [int]$edge.remainingMs -eq 0) ([string]$edge.remainingMs)
$late = Test-WpmProgressExpired -NowMs ([long]$sched.lingerAtMs + 60000)
Ok 'linger: a stamp in the past clamps to zero rather than going negative' ([int]$late.remainingMs -eq 0) ([string]$late.remainingMs)
Ok 'linger: the stamp does not move when it is read again' ([long][WpmCtl]::ProgressLingerAtMs -eq [long]$sched.lingerAtMs) ([string][WpmCtl]::ProgressLingerAtMs)
[void](Set-WpmProgressLinger -Cancel)
Ok 'linger: cancelling leaves nothing scheduled' ([long][WpmCtl]::ProgressLingerAtMs -eq 0) ([string][WpmCtl]::ProgressLingerAtMs)

# ---- 10. A NEW TURN OWNS THE SURFACE -----------------------------------------------------------------
[WpmCtl]::ProgressTurnKey = ''; [WpmCtl]::ProgressTurnStep = 0; [WpmCtl]::ProgressReplaces = 0
$t1 = Update-WpmProgressTurn -TurnKey 'session#a' -TurnStep 1
Ok 'turn: the first turn binds without replacing anything' ([string]$t1.turnKey -eq 'session#a' -and [int]$t1.replaced -eq 0) ([string]$t1.turnKey)
$t2 = Update-WpmProgressTurn -TurnKey 'session#a' -TurnStep 2
Ok 'turn: the same turn advances the step' ([int]$t2.turnStep -eq 2 -and [int]$t2.replaced -eq 0) ([string]$t2.turnStep)
$t3 = Update-WpmProgressTurn -TurnKey 'session#b' -TurnStep 1
Ok 'turn: a NEW turn takes the surface over' ([int]$t3.replaced -eq 1 -and [int]$t3.replaces -eq 1) ([string]$t3.replaces)
Ok 'turn: the leftover key is replaced, not merged' ([string][WpmCtl]::ProgressTurnKey -eq 'session#b') ([string][WpmCtl]::ProgressTurnKey)
$t4 = Update-WpmProgressTurn -TurnKey '' -TurnStep 0
Ok 'turn: a caller with no turn keeps the binding rather than clearing it' ([string]$t4.turnKey -eq 'session#b') ([string]$t4.turnKey)

# ---- 11. THE CARD IS NOT IN THIS PLUGIN'S OWN SCREENSHOTS (the reason it is excluded at all) -------
# The plan's assertion is the two chains (preview->screenshot, takeover->screenshot) showing no card. The
# mechanism both chains rely on is one fact: the card's pixels are not in the capture. Asserted directly
# and harder than a chain would: take a FULL-SCREEN shot while the card is up and read the card's own
# rectangle out of the PNG. A card that leaked into the capture paints its own dark fill there.
#
# MEASURED LIMIT OF THIS ARM, recorded rather than papered over: the same pixel read also comes back
# clean when the WDA call is replaced by a hardcoded 17 (i.e. when the exclusion is CLAIMED but never
# applied). The reason is that this card is a LAYERED window (AllowsTransparency) and the plugin's own
# BitBlt backend does not composite layered windows at all -- so on THIS backend the card is absent
# whether or not WDA ran. The arm therefore proves the shipped promise ("no card in the picture the
# model gets") and cannot, by itself, prove that WDA is what produced it. What does prove the WDA half
# is the readback arm above (affinity==17 read from the window, which goes red the moment the call is
# removed) plus 0.32.0's independent measurement that the flag is what makes a window leave the
# composition. Both are kept: one asserts the promise, the other asserts the mechanism.
$cap = Start-WpmProgress -Width 360 -Height 240 -WaitMs 3000 -Preset 'bottom-right'
Ok 'capture: the card is up for the screenshot arm' ([bool]$cap.started) ([string]$cap.reason)
Start-Sleep -Milliseconds 500
$capState = Get-WpmProgressState -WaitMs 800
if (-not [bool]$capState.excluded) {
  Skip 'capture: the card is absent from a full-screen shot' 'this build cannot exclude a window from capture'
} else {
  $shot = Get-WpmScreenshot -Hwnd ([IntPtr]::Zero) -FullScreen $true -Keep 10
  Ok 'capture: a full-screen shot was taken' ([bool]$shot.ok) ([string]$shot.captureNote)
  if ([bool]$shot.ok) {
    Add-Type -AssemblyName System.Drawing
    $bmp = [System.Drawing.Bitmap]::FromFile([string]$shot.file)
    try {
      # Three points inside the card, converted to IMAGE pixels through the shot's OWN mapping
      # (screenX = screenRect.left + imageX / scale, inverted here) -- never by assuming scale 1.0.
      $sc = [double]$shot.scale
      if ($sc -le 0) { $sc = 1.0 }
      $ox = [int]$shot.screenRect.left; $oy = [int]$shot.screenRect.top
      $rcx = [int]$capState.rect.left; $rcy = [int]$capState.rect.top
      $w2 = [int]($capState.rect.right - $capState.rect.left); $h2 = [int]($capState.rect.bottom - $capState.rect.top)
      function ToImg([int]$sx, [int]$sy) { return @([int][Math]::Round(($sx - $ox) * $sc), [int][Math]::Round(($sy - $oy) * $sc)) }
      $p1 = ToImg ([int]($rcx + 12)) ([int]($rcy + 12))
      $p2 = ToImg ([int]($rcx + [int]($w2 / 2))) ([int]($rcy + [int]($h2 / 2)))
      $p3 = ToImg ([int]($rcx + $w2 - 12)) ([int]($rcy + $h2 - 12))
      $pts = @($p1, $p2, $p3)
      $leaked = 0
      foreach ($p in $pts) {
        $px = $bmp.GetPixel([int]$p[0], [int]$p[1])
        # The card's own fill is #191D26 (25,29,38) at alpha 238 over whatever is behind it; anything
        # within a few levels of that is the card showing through.
        if ([Math]::Abs([int]$px.R - 25) -le 6 -and [Math]::Abs([int]$px.G - 29) -le 6 -and [Math]::Abs([int]$px.B - 38) -le 6) { $leaked++ }
      }
      Ok 'capture: none of the three points inside the card shows the card fill' ($leaked -eq 0) ('leaked=' + [string]$leaked)
    } finally { $bmp.Dispose() }
  }
}
[void](Stop-WpmProgress -WaitMs 3000)
Write-Output ('progress-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0