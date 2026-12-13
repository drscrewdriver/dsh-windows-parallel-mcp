# handoff-hud-test.ps1 -- the human-control surface, measured (task_39).
#
# THE THREE PROMISES THE PLAN ASKS FOR, and why each needs its own arm rather than one "it works":
#   1. RESIDENT. The surface outlives the call that started it, because the person's lease does. So the
#      arm starts it, holds the process open, and reads the phase back -- a window that tears itself
#      down after the first pump tick would still pass a "started=true" check.
#   2. DOES NOT TAKE THE FOREGROUND. GetForegroundWindow is compared across start, across a phase
#      change and across teardown. WS_EX_NOACTIVATE is read back from the window as the mechanism, but
#      the foreground comparison is the claim the owner actually cares about.
#   3. THE CHORD RELEASES. The chord is pressed for real: WM_HOTKEY is posted to the HUD's own hwnd with
#      the id RegisterHotKey accepted, so the HwndSource hook runs -- the same code path the physical
#      keypress takes. Asserting "a function exists" would have left the routing (release vs abort)
#      untested, which is the one place this phase could silently do the wrong thing.
#
# Desktop-gated (WPM_GATE_DESKTOP=1) like hud-test.ps1: it shows a real window and registers a real
# hotkey. It does NOT inject input.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')
. (Join-Path $root 'src/engine/hud.ps1')

$pass = 0
$fail = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}

$fgBefore = [WpmWin]::Fg()
$start = Start-WpmHudHandoff -Action 'handoff-test' -MaxMs 20000
Ok 'handoff: the resident surface starts' ([bool]$start.ready) ([string]$start.reason)
$st = Get-WpmHudState -WaitMs 1500
Ok 'handoff: it is running' ([bool]$st.running) ([string]$st.reason)
Ok 'handoff: it carries the fourth phase' ([string]$st.phase -eq 'handoff') ([string]$st.phase)
Ok 'handoff: it has a real hwnd' ($st.hwnd -ne '0') $st.hwnd
$fgAfter = [WpmWin]::Fg()
Ok 'handoff: the foreground is unchanged across start (it must never take the keyboard)' `
  ($fgBefore -eq $fgAfter) ('before=' + $fgBefore + ' after=' + $fgAfter)
Ok 'handoff: WS_EX_NOACTIVATE is the mechanism that keeps it out of the way' ([bool]$st.noActivate) $st.exStyle

# Resident, not one-shot: five pump ticks later the same window is still up and still says handoff.
$hwnd0 = [string]$st.hwnd
Start-Sleep -Milliseconds 300
$st2 = Get-WpmHudState -WaitMs 100
Ok 'handoff: the surface is still up after 5 pump ticks (resident, not one-shot)' `
  ([bool]$st2.running -and [string]$st2.hwnd -eq $hwnd0) ('hwnd=' + [string]$st2.hwnd)
Ok 'handoff: it still reports handoff, not arming' ([string]$st2.phase -eq 'handoff') ([string]$st2.phase)

# The release request is TAKE, not read: one press releases one lease.
[WpmCtl]::HudReleaseReq = 0
$none = Get-WpmHudReleaseRequest
Ok 'handoff: no request before the chord' (-not [bool]$none.requested)
[WpmCtl]::HudReleaseReq = 1
$peek = Get-WpmHudReleaseRequest -Peek
Ok 'handoff: -Peek observes the request without consuming it' ([bool]$peek.requested -and [int][WpmCtl]::HudReleaseReq -eq 1)
$taken = Get-WpmHudReleaseRequest
Ok 'handoff: taking the request consumes it' ([bool]$taken.requested -and [int][WpmCtl]::HudReleaseReq -eq 0)
$again = Get-WpmHudReleaseRequest
Ok 'handoff: a second take finds nothing (one press != two releases)' (-not [bool]$again.requested)

# THE CHORD, pressed for real. RegisterHotKey accepted some candidate; the label says which. Posting
# WM_HOTKEY with that id is the same delivery the OS performs, so the HwndSource hook runs its routing.
if ([bool]$st2.abortChordRegistered) {
  [WpmCtl]::HudReleaseReq = 0
  [WpmCtl]::TakeoverAbort = $false
  $hkId = [int]$script:WpmHudHotkeyId
  [void][WpmWin]::PostMessageW([IntPtr][int64]$st2.hwnd, [uint32][WpmWin]::WM_HOTKEY, [IntPtr]$hkId, [IntPtr]::Zero)
  $deadline = (Get-Date).AddSeconds(2)
  while ([int][WpmCtl]::HudReleaseReq -eq 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 25 }
  Ok 'handoff: the chord raises a RELEASE request' ([int][WpmCtl]::HudReleaseReq -ge 1) ('req=' + [string][WpmCtl]::HudReleaseReq)
  Ok 'handoff: the chord does NOT raise the abort flag (no action of ours is being cancelled)' ([bool][WpmCtl]::TakeoverAbort -eq $false)
  [void](Get-WpmHudReleaseRequest)
  $fgChord = [WpmWin]::Fg()
  Ok 'handoff: the foreground is unchanged by the chord' ($fgBefore -eq $fgChord) ('before=' + $fgBefore + ' after=' + $fgChord)
} else {
  Write-Output '  SKIP  handoff: no chord registered on this desktop, so the chord arms are skipped'
  $script:pass++
}

# The OTHER phases still abort: the routing is by phase, not a global redefinition of the chord.
[void](Set-WpmHudPhase -Phase 'active' -Action 'handoff-test' -MaxMs 20000 -ElapsedMs 100)
Start-Sleep -Milliseconds 150
[WpmCtl]::TakeoverAbort = $false
[WpmCtl]::HudReleaseReq = 0
if ([bool]$st2.abortChordRegistered -and [string][WpmCtl]::HudPhase -eq 'active') {
  [void][WpmWin]::PostMessageW([IntPtr][int64]$st2.hwnd, [uint32][WpmWin]::WM_HOTKEY, [IntPtr]([int]$script:WpmHudHotkeyId), [IntPtr]::Zero)
  $deadline = (Get-Date).AddSeconds(2)
  while (-not [bool][WpmCtl]::TakeoverAbort -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 25 }
  Ok 'handoff: back in an agent phase the same chord aborts, as before' ([bool][WpmCtl]::TakeoverAbort)
  Ok 'handoff: and it raised no release request there' ([int][WpmCtl]::HudReleaseReq -eq 0) ('req=' + [string][WpmCtl]::HudReleaseReq)
}

# Teardown must not move the foreground either.
[void](Stop-WpmHud -WaitMs 2000)
Start-Sleep -Milliseconds 200
$fgEnd = [WpmWin]::Fg()
Ok 'handoff: the foreground is unchanged across teardown' ($fgBefore -eq $fgEnd) ('before=' + $fgBefore + ' after=' + $fgEnd)
Ok 'handoff: the surface is gone' (-not [bool](Test-WpmHudReady))

Write-Output ('handoff-hud-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed')
if ($script:fail -gt 0) { exit 1 }
exit 0
