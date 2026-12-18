# decide-test.ps1 -- every branch of the R2' decision tables, asserted without touching a desktop.
#
# WHY THIS EXISTS BEFORE THE ENGINE. The two tables in src/engine/decide.ps1 encode the product's
# safety properties: which targets are driven quietly, which cost a flash, which are refused, and
# when it is legal to take the focus back. A wrong branch here is not a crash -- it is a silent
# behaviour change that acts on the owner's windows. Every branch therefore gets an assertion,
# including the ones that must REFUSE, because a refusal branch that never fires is indistinguishable
# from an absent one until it matters.
#
# Runs in well under a second, no UIA, no P/Invoke, no windows created. Exit code 1 on any failure.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot '..\src\engine\decide.ps1')

$script:pass = 0
$script:fail = 0
function Assert-Case([string]$name, [hashtable]$got, [hashtable]$want) {
  $bad = @()
  foreach ($k in $want.Keys) {
    $g = if ($got.ContainsKey($k)) { $got[$k] } else { '<missing>' }
    if ("$g" -ne "$($want[$k])") { $bad += "$k got='$g' want='$($want[$k])'" }
  }
  if ($bad.Count -eq 0) { $script:pass++; "  PASS  $name" }
  else { $script:fail++; "  FAIL  $name :: $($bad -join '; ')" }
}

# The level table answers a BOOLEAN, not a hashtable, so it gets its own one-line assertion rather than
# being forced through a shape it does not have (the first attempt at this coerced True into a hashtable
# and failed the whole suite with a cast error, which is exactly the kind of harness bug that hides the
# assertions behind it).
function Assert-Bool([string]$name, $got, [string]$want) {
  if ("$got" -eq $want) { $script:pass++; "  PASS  $name" }
  else { $script:fail++; "  FAIL  $name :: got='$got' want='$want'" }
}

'--- channel table ---'

# A classic child window with a message door: the quiet tier, and specifically NOT the UIA tier
# even when a pattern also exists. This asserts the R2.2 -> R2'.2 inversion directly: if the
# preference ever flips back, this case fails.
Assert-Case 'message door wins over an available pattern' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x1' -Family 'winforms' -MessageDoor $true -HasPattern $true -PatternKind 'invoke' -RequiredLevel 2 `
  -FactsMeasured $true)) @{ channel = 'message'; tier = 'quiet'; needsRestore = 'False' }

# A WPF target: no child door, has a pattern, so bounded flash and restoration is mandatory.
Assert-Case 'pattern without a door costs a flash and demands restore' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x2' -Family 'wpf' -MessageDoor $false -HasPattern $true -PatternKind 'value' -RequiredLevel 2 `
  -FactsMeasured $true)) @{ channel = 'uia'; tier = 'bounded-flash'; needsRestore = 'True' }

# Terminal: its own refusal code, because the fix differs from the generic one.
Assert-Case 'terminal with no door and no pattern is refused by its own code' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x3' -Family 'terminal' -RequiredLevel 2 -FactsMeasured $true)) @{ channel = 'refuse'; refusal = 'terminal_no_door' }

# Nothing measured: must refuse, never default into the quiet branch.
Assert-Case 'unmeasured target is refused, not assumed quiet' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x4' -Family 'uwp' -RequiredLevel 2 -FactsMeasured $false)) @{ channel = 'refuse'; refusal = 'needs_facts' }

# Measured and genuinely door-less: generic unreachable, distinct from needs_facts.
Assert-Case 'measured door-less target is unreachable' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x5' -Family 'chromium' -RequiredLevel 2 -FactsMeasured $true)) @{ channel = 'refuse'; refusal = 'unreachable' }

# The two worlds behind a probe that found nothing. 2026-11-21 census and re-read: a Chromium
# window with renderer accessibility off walks to a tree with ZERO content elements (uTools:
# one Chrome Legacy Window shell Pane, no interactive element, identical across three in-place
# reads), while an a11y-on window walks to hundreds (DSH 514 at census time, 1019 on re-read).
# One code for both worlds made the fix unreadable: tree-empty needs the APP to relaunch with
# a11y on, unreachable needs a different target or point. No retry belongs to either -- the
# empty tree never grows content under re-query, which is measured, not assumed.
Assert-Case 'a tree with no content elements is uia_tree_empty, not unreachable' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xa' -Family 'chromium' -RequiredLevel 2 -FactsMeasured $true -UiaTreeEmpty $true)) @{ channel = 'refuse'; refusal = 'uia_tree_empty' }

# A probe that THREW cannot say anything about the tree: an unmeasurable tree is not an empty
# tree, and the exception text rides the reason rather than a generic failure word.
Assert-Case 'a probe that threw is uia_probe_failed, not unreachable' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xb' -Family 'chromium' -RequiredLevel 2 -FactsMeasured $true -UiaProbeFailed $true)) @{ channel = 'refuse'; refusal = 'uia_probe_failed' }

# Precedence between the two: a measurement that threw cannot also certify emptiness, so the
# probe failure wins when both flags are somehow set.
Assert-Case 'probe failure outranks tree-empty when both are set' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xc' -Family 'chromium' -RequiredLevel 2 -FactsMeasured $true -UiaProbeFailed $true -UiaTreeEmpty $true)) @{ channel = 'refuse'; refusal = 'uia_probe_failed' }

# A NAME THAT MATCHES SEVERAL CONTROLS (0.26.0). Until this code existed the UIA name scan took the
# FIRST element carrying the requested name and a pattern, then stopped -- so naming "OK" on a window
# with two OK buttons acted on whichever one the tree yielded first and answered ok:true. The caller
# asked for one control and got another, silently. Ambiguity is now measured in win.ps1 (two passes:
# collect, then decide) and refused here, because choosing between two identically-named controls is
# the caller's decision, not the engine's.
Assert-Case 'two elements named the same is ambiguous_target, not a first-match guess' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xd' -Family 'win32-classic' -RequiredLevel 2 -FactsMeasured $true -AmbiguousTarget $true -AmbiguousCount 2)) @{ channel = 'refuse'; refusal = 'ambiguous_target' }

# ...and the unique match must still work. This is the half that a careless "refuse on any name" change
# would break, so it is asserted explicitly: a single match falls through to the ordinary capability
# table and the target's message door is still chosen.
Assert-Case 'a name that matches exactly one element is NOT refused' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xe' -Family 'win32-classic' -RequiredLevel 4 -Policy 'full' -FactsMeasured $true -MessageDoor $true -AmbiguousTarget $false -AmbiguousCount 0)) @{ channel = 'message'; refusal = '' }

# Ambiguity outranks the tree diagnoses for the same reason probe failure does: the window may be
# perfectly drivable, the request simply does not identify one control, and the fix (send an
# automationId) is different from "relaunch with a11y on".
Assert-Case 'ambiguity outranks tree-empty' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xf' -Family 'chromium' -RequiredLevel 2 -FactsMeasured $true -AmbiguousTarget $true -AmbiguousCount 3 -UiaTreeEmpty $true)) @{ channel = 'refuse'; refusal = 'ambiguous_target' }

# And a usable door still outranks every diagnosis: these codes only replace the terminal
# refusal, never a working channel.
Assert-Case 'message door outranks a thrown probe' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0xd' -Family 'chromium' -MessageDoor $true -RequiredLevel 2 -FactsMeasured $true -UiaProbeFailed $true)) @{ channel = 'message'; tier = 'quiet' }

# Ordering: paused must beat a working door. If capability were checked first, this would return
# 'message' and the caller would act while the owner had asked it to stop.
Assert-Case 'pause beats a working message door' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x6' -MessageDoor $true -RequiredLevel 2 -Paused $true -FactsMeasured $true)) @{ channel = 'refuse'; refusal = 'paused' }

Assert-Case 'pause beats an available pattern' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x7' -HasPattern $true -PatternKind 'invoke' -RequiredLevel 2 -Paused $true -FactsMeasured $true)) `
  @{ channel = 'refuse'; refusal = 'paused' }

Assert-Case 'missing hwnd is refused even with every door present' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '' -MessageDoor $true -HasPattern $true -PatternKind 'invoke' -RequiredLevel 2 -FactsMeasured $true)) `
  @{ channel = 'refuse'; refusal = 'no_hwnd' }

Assert-Case 'elevated target is refused before any capability check' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8' -MessageDoor $true -RequiredLevel 2 -ElevatedTarget $true -FactsMeasured $true)) `
  @{ channel = 'refuse'; refusal = 'elevated_target' }

# 0.20.0: elevation is a WRITE constraint. UIPI blocks synthetic input to a higher-integrity window,
# but UI Automation reads and BitBlt capture cross integrity levels -- so a read-only action against the
# SAME elevated target must reach the capability table instead of being refused. If the gate ever flips
# back to "elevated refuses everything", the read case below lands on 'refuse'/'elevated_target' and fails.
Assert-Case 'elevated target still refuses a write action' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8w' -Family 'winforms' -MessageDoor $true -HasPattern $true -PatternKind 'invoke' `
  -Action 'click' -RequiredLevel 2 -ElevatedTarget $true -FactsMeasured $true)) `
  @{ channel = 'refuse'; refusal = 'elevated_target' }
Assert-Case 'elevated target allows a read-only action (UIPI blocks writes, not reads)' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8r' -Family 'winforms' -MessageDoor $true -HasPattern $true -PatternKind 'invoke' `
  -Action 'snapshot' -RequiredLevel 4 -ElevatedTarget $true -FactsMeasured $true)) `
  @{ channel = 'message' }

# ---- 0.22.0 the privileged helper route ----------------------------------------------------------
# SIX cases, and the interesting ones are the two NEGATIVE arms. The route exists only when BOTH facts
# hold, and each half alone must keep refusing:
#   allowed, offline -> the pre-0.22 refusal (the owner enabled a capability that is not running; nothing
#     may be assumed about a helper just because a setting says one is wanted)
#   online, not allowed -> refusal too (a helper is running, but THIS call was never authorised to use it)
# If either arm ever flips to 'elevated', the setting has stopped meaning anything.
Assert-Case 'elevated write with an online, authorised helper routes' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8e' -Family 'winforms' -MessageDoor $true -HasPattern $true -PatternKind 'invoke' `
  -Action 'click' -RequiredLevel 2 -ElevatedTarget $true -FactsMeasured $true `
  -ElevatedHelperAllowed $true -ElevatedHelperOnline $true)) `
  @{ channel = 'elevated'; tier = 'quiet'; needsRestore = 'False'; refusal = '' }
Assert-Case 'an authorised but offline helper keeps the plain refusal' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8o' -Family 'winforms' -MessageDoor $true -Action 'click' -RequiredLevel 2 `
  -ElevatedTarget $true -FactsMeasured $true -ElevatedHelperAllowed $true -ElevatedHelperOnline $false)) `
  @{ channel = 'refuse'; refusal = 'elevated_target' }
Assert-Case 'an online helper the owner never authorised is not used' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8u' -Family 'winforms' -MessageDoor $true -Action 'type' -RequiredLevel 2 `
  -ElevatedTarget $true -FactsMeasured $true -ElevatedHelperAllowed $false -ElevatedHelperOnline $true)) `
  @{ channel = 'refuse'; refusal = 'elevated_target' }
# THE CEILING GOVERNS THE ROUTE. The elevated branch sits above the policy check and deliberately FALLS
# THROUGH rather than returning, so `policy:'readonly'` must refuse a helper-routed write the same way it
# refuses an ordinary one. A route that answered 'elevated' here would be a write the owner excluded,
# reached by a code path that was discovered earlier than the permission.
Assert-Case 'the policy ceiling refuses a helper-routed write too' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8p' -Family 'winforms' -MessageDoor $true -Action 'click' -RequiredLevel 2 `
  -Policy 'readonly' -ElevatedTarget $true -FactsMeasured $true `
  -ElevatedHelperAllowed $true -ElevatedHelperOnline $true)) `
  @{ channel = 'refuse'; refusal = 'policy_denied' }
# THE HELPER IS MESSAGES ONLY. A takeover or injection request against an elevated target has no path: the
# helper holds no SendInput, so answering with a quiet message press would silently substitute a different
# action for the one that was asked for. Refusing with the takeover code names the real reason.
Assert-Case 'a takeover request is not quietly downgraded into a helper press' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8t' -Family 'winforms' -MessageDoor $true -Action 'click' -RequiredLevel 1 `
  -Policy 'full' -TakeoverRequested $true -HudReady $true -ElevatedTarget $true -FactsMeasured $true `
  -ElevatedHelperAllowed $true -ElevatedHelperOnline $true)) `
  @{ channel = 'refuse'; refusal = 'takeover_unavailable' }
# A read stays a read: the helper must not become a precondition for something UIPI never blocked.
Assert-Case 'a read-only action never consults the helper' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x8n' -Family 'winforms' -MessageDoor $true -Action 'screenshot' -RequiredLevel 4 `
  -ElevatedTarget $true -FactsMeasured $true -ElevatedHelperAllowed $true -ElevatedHelperOnline $false)) `
  @{ channel = 'message' }

Assert-Case 'empty facts refuse rather than throw' (Get-WpmChannelDecision $null) @{ channel = 'refuse'; refusal = 'needs_facts' }

# A pattern that exists but reports kind 'none' is not usable: claiming the flash tier off an
# unusable pattern would promise driveability the engine cannot deliver.
Assert-Case 'pattern flag with no usable kind does not reach the flash tier' (Get-WpmChannelDecision (New-WpmFacts `
  -Hwnd '0x9' -HasPattern $true -PatternKind 'none' -RequiredLevel 2 -FactsMeasured $true)) `
  @{ channel = 'refuse'; refusal = 'unreachable' }

'--- restore table ---'

Assert-Case 'our own raised window is restored' (Get-WpmRestoreDecision -CurrentFg '77' -RaisedHwnd '77' `
  -TargetPid '100' -CurrentFgPid '100' -RaisedHappened $true) @{ restore = 'True'; outcome = 'restore' }

# The dialog branch. Without it, an action that opens Save would be yanked back and the box left
# unresponsive -- the failure is invisible in logs and obvious to the user.
Assert-Case 'same-pid dialog is left alone' (Get-WpmRestoreDecision -CurrentFg '88' -RaisedHwnd '77' `
  -TargetPid '100' -CurrentFgPid '100' -RaisedHappened $true) @{ restore = 'False'; outcome = 'skip-dialog' }

# A third window: the owner or another app chose it. Never fight.
Assert-Case 'third-party window is never pulled from the owner' (Get-WpmRestoreDecision -CurrentFg '99' -RaisedHwnd '77' `
  -TargetPid '100' -CurrentFgPid '555' -RaisedHappened $true) @{ restore = 'False'; outcome = 'skip-taken' }

Assert-Case 'no raise means nothing to restore' (Get-WpmRestoreDecision -CurrentFg '88' -RaisedHwnd '77' `
  -TargetPid '100' -CurrentFgPid '555' -RaisedHappened $false) @{ restore = 'False'; outcome = 'skip' }

Assert-Case 'one-shot: a second restore is refused' (Get-WpmRestoreDecision -CurrentFg '77' -RaisedHwnd '77' `
  -TargetPid '100' -CurrentFgPid '100' -RaisedHappened $true -AlreadyRestored $true) `
  @{ restore = 'False'; outcome = 'skip' }

'--- 0.25.0 level table ---'

# THE AXIS CHANGED, SO ITS FAILURE MODES GET THEIR OWN ASSERTIONS. The four policy values now name the
# LOUDEST level permitted (1 loudest .. 4 silent), and the comparison is a MINIMUM: an action whose worst
# level is quieter (numerically larger) than the ceiling is allowed. Every arm below fails if the
# comparison is ever flipped back to the old rung-index direction, which is the one silent way to make
# policy:'readonly' permit a cursor move.
Assert-Bool 'readonly permits only L4' (Test-WpmLevelAllowed 'readonly' 4) 'True'
Assert-Bool 'readonly refuses L3' (Test-WpmLevelAllowed 'readonly' 3) 'False'
Assert-Bool 'readonly refuses L1' (Test-WpmLevelAllowed 'readonly' 1) 'False'
Assert-Bool 'quiet permits L4' (Test-WpmLevelAllowed 'quiet' 4) 'True'
Assert-Bool 'quiet permits L3' (Test-WpmLevelAllowed 'quiet' 3) 'True'
Assert-Bool 'quiet refuses L2' (Test-WpmLevelAllowed 'quiet' 2) 'False'
Assert-Bool 'balanced permits L2' (Test-WpmLevelAllowed 'balanced' 2) 'True'
Assert-Bool 'balanced refuses L1' (Test-WpmLevelAllowed 'balanced' 1) 'False'
Assert-Bool 'full permits L1' (Test-WpmLevelAllowed 'full' 1) 'True'
# An unparseable setting and an out-of-range level must both land on the refusing side: typo and
# everything-allowed reading the same way is how a permission system becomes decoration.
Assert-Bool 'an unknown policy refuses' (Test-WpmLevelAllowed 'sneaky' 4) 'False'
Assert-Bool 'level 0 (undeclared) refuses' (Test-WpmLevelAllowed 'full' 0) 'False'
Assert-Bool 'level 5 refuses' (Test-WpmLevelAllowed 'full' 5) 'False'

# window sits on L3, and that is the one deliberate compatibility change of 0.25.0: the pre-0.25 ladder
# called it flash (L2-equivalent), so quiet used to REFUSE a minimize. L3 is quieter than L2, so the same
# setting now permits it. Asserted here so the change is a decision in a test, not a drift.
Assert-Bool 'a window op is L3 and is permitted under quiet' (Test-WpmLevelAllowed 'quiet' 3) 'True'
Assert-Bool 'a window op is refused under readonly' (Test-WpmLevelAllowed 'readonly' 3) 'False'

# THE DOOR DECIDES THE LEVEL THAT IS REPORTED. A result that claimed L4 for a UIA flash would make the
# audit line quieter than the action, which is the failure this table exists to make impossible.
Assert-Bool 'message door reports L4' (Get-WpmDecisionLevel @{ channel = 'message'; tier = 'quiet' }) '4'
Assert-Bool 'UIA pattern reports L2' (Get-WpmDecisionLevel @{ channel = 'uia'; tier = 'bounded-flash' }) '2'
Assert-Bool 'UIA under takeover reports L1' (Get-WpmDecisionLevel @{ channel = 'uia'; tier = 'takeover' }) '1'
Assert-Bool 'keyboard injection reports L1' (Get-WpmDecisionLevel @{ channel = 'input'; tier = 'takeover' }) '1'
Assert-Bool 'the elevated helper reports L4' (Get-WpmDecisionLevel @{ channel = 'elevated'; tier = 'quiet' }) '4'
Assert-Bool 'launch reports L1' (Get-WpmDecisionLevel @{ channel = 'launch'; tier = 'takeover' }) '1'
Assert-Bool 'a refusal reports no level' (Get-WpmDecisionLevel @{ channel = 'refuse'; tier = 'none' }) '0'

'--- S-02 focus drift ---'

# The comparison is only meaningful when both readings have a focus hwnd. An empty reading is UNKNOWN,
# not "moved": refusing on it would turn "cannot measure" into a false accusation.
$same = Test-WpmFocusDrift @{ focusHwnd = '111' } @{ focusHwnd = '111' }
Assert-Bool 'same focus is not drift' ($same.moved -eq $false) 'True'
Assert-Bool 'same focus is known' ($same.known -eq $true) 'True'
$moved = Test-WpmFocusDrift @{ focusHwnd = '111' } @{ focusHwnd = '222' }
Assert-Bool 'a different focus hwnd is drift' ($moved.moved -eq $true) 'True'
$unknown = Test-WpmFocusDrift @{ focusHwnd = '' } @{ focusHwnd = '222' }
Assert-Bool 'an empty arming focus is unknown, not drift' (($unknown.moved -eq $false) -and ($unknown.known -eq $false)) 'True'
$nullArm = Test-WpmFocusDrift $null @{ focusHwnd = '222' }
Assert-Bool 'a missing arming entry is unknown' (($nullArm.moved -eq $false) -and ($nullArm.known -eq $false)) 'True'

''
"decide-test: $script:pass passed, $script:fail failed"
if ($script:fail -gt 0) { exit 1 }
exit 0
