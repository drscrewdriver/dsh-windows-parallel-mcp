# refusals-test.ps1 -- every documented refusal code, driven to the point where it actually fires.
#
# WHY THE CASES LIVE IN THE SCHEMA. src/schema/tools.json declares one executable case per code, and
# this script iterates that array rather than carrying its own list. A test with its own copy of the
# cases drifts from the contract the moment one of them is added, and the drift is invisible: the
# suite stays green while the documented path is untested. Here, deleting a case from the schema
# deletes it from the run, and scripts/check-refusals.mjs fails if any code loses its case.
#
# WHAT "PASS" MEANS. The engine returned the exact documented code -- not a generic failure, not a
# different code that happens to end in the same place. A code that fires on the wrong condition is
# worse than a missing one, because the caller branches on it.
#
# WHAT "NOT-COVERED" MEANS. The case needs a condition this run cannot construct honestly (a real
# elevated window; a channel that reliably throws). Those are printed as NOT-COVERED and are counted
# separately: folding them into PASS would be the "empty arm speaks" failure this repo keeps hitting.
#
# Cleanup: the WinForms target is closed through its own exit file, then any surviving window whose
# title belongs to this run is closed, and the survivor count is printed. Runs in well under a minute.
param(
  [int]$WaitMs = 20000,
  # -NoDesktop runs ONLY the cases that need no window and no real desktop: the decision-table arms and
  # the `none` bookkeeping. Every engine-mode case LAUNCHES a WinForms target and drives the shipped
  # engine against it -- a real window on a machine somebody is working on -- so it is excluded here and
  # reported as a SKIP with the switch that would run it. 0.25.0 added this because a suite that cannot be
  # run while the owner works is a suite that gets run at the wrong moment or not at all.
  [switch]$NoDesktop
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot '..\src\engine\engine.ps1')
# NOTE: find-window.ps1 is a SCRIPT, not a library -- dot-sourcing it runs its body and throws for a
# missing parameter. It is invoked as a child process, exactly as g0prime.ps1 does.

$root = Split-Path -Parent $PSScriptRoot
$schemaPath = Join-Path $root 'src\schema\tools.json'
$schema = Get-Content -LiteralPath $schemaPath -Raw | ConvertFrom-Json

function Find-TargetHwnd([string]$titlePart) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $out = & powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `
    (Join-Path $root 'scripts\find-window.ps1') -TitlePart $titlePart 2>$null
  $ErrorActionPreference = $prev
  if (-not $out) { return $null }
  try { return (($out | Select-Object -Last 1) | ConvertFrom-Json) } catch { return $null }
}

function Get-CaseArg([object]$bag, [string]$name) {
  if ($null -eq $bag) { return $null }
  if (-not ($bag.PSObject.Properties.Name -contains $name)) { return $null }
  return $bag.$name
}

# ---- context: three bindings the cases refer to ---------------------------------------------
$ctx = @{
  deadHwnd     = '1'                                       # not a window; IsWindow() is false
  liveHwnd     = ''
  winformsHwnd = ''
  missingName  = 'wpmNoSuchControl_2047'                   # deliberately absent from the target
}

$targetTitle = 'WpmRefusalTarget'
$exitF = Join-Path $env:TEMP ('wpm-refusal-' + [guid]::NewGuid().ToString('N') + '.stop')
$proc = $null
$t = $null
if (-not $NoDesktop) {
  $proc = Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA',
    '-File', (Join-Path $root 'scripts\winforms-target.ps1'), '-HoldMs', '180000',
    '-ExitFile', "`"$exitF`"", '-Title', $targetTitle -PassThru
  for ($i = 0; $i -lt [int]($WaitMs / 400) -and -not $t; $i++) { Start-Sleep -Milliseconds 400; $t = Find-TargetHwnd $targetTitle }
  if (-not $t) {
    # No target means the WinForms cases cannot run. Say which ones degraded instead of reporting a
    # clean run over an empty arm.
    throw "winforms target '$targetTitle' never appeared -- the WinForms refusal cases cannot be measured"
  }
  $ctx.winformsHwnd = [string]$t.hwnd
  "target: title='$targetTitle' hwnd=$($ctx.winformsHwnd) process=$($t.process)"
} else {
  'no-desktop mode: the WinForms target is NOT started and engine-mode cases are skipped.'
  '  Run without -NoDesktop (or via npm run test:refusals) when the desktop is free.'
  # Decision arms are pure-function calls; the hwnd they carry is data, not a target. '1' is a
  # non-window handle: non-empty (so the table's no_hwnd check cannot mask the branch a case
  # names) and never real (so a pure arm can never touch a window it was not given).
  $ctx.liveHwnd = '1'
}

# A live window that is NOT the target, for the cases that only need "some window exists": the
# pause branch must be reachable without borrowing the target's specific shape.
$list = @(Get-WpmWindowList)
$other = $list | Where-Object { $_.hwnd -ne $ctx.winformsHwnd } | Select-Object -First 1
$ctx.liveHwnd = if ($other) { [string]$other.hwnd } else { $ctx.winformsHwnd }
"live binding: hwnd=$($ctx.liveHwnd) title='$(if ($other) { $other.title } else { '<target only>' })'"
''

function Resolve-Binding([string]$v) {
  if ($v -and $v.StartsWith('$')) {
    $key = $v.Substring(1)
    if (-not $ctx.ContainsKey($key)) { throw "unbound placeholder '$v' -- check-refusals.mjs should have caught this" }
    return [string]$ctx[$key]
  }
  return $v
}

function New-CaseFacts([object]$factsSpec) {
  # Facts are built through the typed constructor, so a misspelled or missing field raises instead
  # of becoming a $null that compares false and lands in the quiet branch.
  $names = @{
    hwnd = 'Hwnd'; paused = 'Paused'; elevatedTarget = 'ElevatedTarget'; family = 'Family'
    messageDoor = 'MessageDoor'; hasPattern = 'HasPattern'; patternKind = 'PatternKind'
    action = 'Action'; factsMeasured = 'FactsMeasured'
    uiaTreeEmpty = 'UiaTreeEmpty'; uiaProbeFailed = 'UiaProbeFailed'
    # R3's takeover facts were added to the CONSTRUCTOR and to tools.json's decision cases but not to
    # this map, so the three takeover/keyinject decision cases threw 'unknown facts field' instead of
    # running -- a runner bug that made three documented refusals unexercised while the schema said
    # otherwise. Found on 2026-11-23 by running the suite at HEAD, where it was already red.
    takeoverRequested = 'TakeoverRequested'; keyInjectRequested = 'KeyInjectRequested'
    keyInjectAllowed = 'KeyInjectAllowed'; hudReady = 'HudReady'; foregroundIsTarget = 'ForegroundIsTarget'
    # 0.7.0's authorization facts. Named here as soon as they exist in the constructor: the R3 lesson
    # above is that a field added to the constructor and to tools.json but NOT to this map makes the
    # documented refusal unexercised while the schema still promises it.
    policy = 'Policy'; requiredLevel = 'RequiredLevel'
    lastInputAgeMs = 'LastInputAgeMs'; policyIdleMs = 'PolicyIdleMs'; forceUserActive = 'ForceUserActive'
    appLaunchAllowed = 'AppLaunchAllowed'; appLaunchAllow = 'AppLaunchAllow'; launchTarget = 'LaunchTarget'
    # 0.39.0: the ambiguity facts the 0.26.0 two-pass scan measures. They were already in the
    # constructor and in tools.json's decision cases but NOT in this map, so the two ambiguous-name
    # cases threw 'unknown facts field' -- the exact R3 failure mode the comment above warns about.
    ambiguousTarget = 'AmbiguousTarget'; ambiguousCount = 'AmbiguousCount'
  }
  $splat = @{}
  foreach ($k in $factsSpec.PSObject.Properties.Name) {
    if (-not $names.ContainsKey($k)) { throw "refusal case uses an unknown facts field '$k'" }
    $val = $factsSpec.$k
    if ($val -is [string]) { $val = Resolve-Binding $val }
    $splat[$names[$k]] = $val
  }
  $splat['FactsMeasured'] = $true
  if (-not $splat.ContainsKey('Hwnd')) { $splat['Hwnd'] = [string]$ctx.liveHwnd }
  # 0.25.0: mirror the escalation engine.ps1 applies, rather than trusting each case to restate it. An
  # explicit takeover or injection request IS the L1 request whatever the action typically costs, so a
  # case that sets one of those flags and leaves requiredLevel at the action's number would be testing a
  # call the engine never makes -- and the branch it names would go unexercised while the suite passed.
  if (($splat.ContainsKey('TakeoverRequested') -and $splat['TakeoverRequested']) -or
      ($splat.ContainsKey('KeyInjectRequested') -and $splat['KeyInjectRequested'])) {
    $splat['RequiredLevel'] = 1
  }
  return New-WpmFacts @splat
}

function Invoke-Case([object]$case) {
  $tool = $case.tool
  # Not `$case.args`: a decision-mode case has no args at all, and under StrictMode reading a
  # missing property throws -- which is exactly what happened on the first run of this file.
  $ca = Get-CaseArg $case 'args'
  switch ($case.mode) {
    'decision' {
      if (-not ($case.PSObject.Properties.Name -contains 'facts') -or $null -eq $case.facts) {
        return (Get-WpmChannelDecision $null)
      }
      return (Get-WpmChannelDecision (New-CaseFacts $case.facts))
    }
    'engine' {
      $hwnd = Resolve-Binding ([string](Get-CaseArg $ca 'hwnd'))
      $paused = (Get-CaseArg $case 'setup') -eq 'pause'
      try {
        if ($paused) { Set-WpmPaused $true 'refusals-test' }
        # 0.25.0: the engine now demands the WORST LEVEL this action can reach, and 0 is not a level --
        # an undeclared one is refused, deliberately (decide.ps1 Test-WpmLevelAllowed). The host always
        # sends it; this runner is a direct engine caller, so it derives the number from the same contract
        # file the host reads. Hard-coding a default here would let the suite pass while the engine and
        # the contract disagreed about what the action costs.
        $common = @{ Hwnd = $hwnd }
        $toolEntry = @($schema.tools | Where-Object { $_.name -eq $tool }) | Select-Object -First 1
        if ($toolEntry -and $null -ne $toolEntry.worstLevel) { $common['RequiredLevel'] = [int]$toolEntry.worstLevel }
        if ($tool -eq 'wpm_click') {
          # `space`/`shotId`/`label`/`snapId` travel into the engine since 0.5.0: the stale_ref case is
          # exactly "space:'image' with a shotId that was never issued", so the runner has to forward it
          # or the case would test a different call than the one the schema documents. An absent space
          # must be 'screen' rather than '': [ValidateSet] REJECTS an empty string, which would have
          # turned every non-image click case into a binding error instead of a refusal.
          $sp = [string](Get-CaseArg $ca 'space')
          if (-not $sp) { $sp = 'screen' }
          $r = Invoke-WpmAction @common -Action click -X ([int](Get-CaseArg $ca 'x')) -Y ([int](Get-CaseArg $ca 'y')) `
            -Space $sp -ShotId ([string](Get-CaseArg $ca 'shotId')) `
            -Label ([int](Get-CaseArg $ca 'label')) -SnapId ([string](Get-CaseArg $ca 'snapId'))
        } elseif ($tool -eq 'wpm_type') {
          $r = Invoke-WpmAction @common -Action type -Text ([string](Get-CaseArg $ca 'text')) -ElementName ([string](Get-CaseArg $ca 'elementName')) `
            -Label ([int](Get-CaseArg $ca 'label')) -SnapId ([string](Get-CaseArg $ca 'snapId'))
        } elseif ($tool -eq 'wpm_focus') {
          $r = Invoke-WpmAction @common -Action focus -ElementName ([string](Get-CaseArg $ca 'elementName')) `
            -Label ([int](Get-CaseArg $ca 'label')) -SnapId ([string](Get-CaseArg $ca 'snapId'))
        } elseif ($tool -eq 'wpm_snapshot') {
          # 0.9.0: maxElements travels like launch's waitMs below -- conditionally, so an absent field
          # stays the engine default (300) instead of becoming a binding-time 0 the bounds check (rightly)
          # refuses. Passing 0 unconditionally would turn every older snapshot case into invalid_argument.
          $me = Get-CaseArg $ca 'maxElements'
          if ($null -ne $me) {
            $r = Invoke-WpmAction @common -Action snapshot -MaxElements ([int]$me)
          } else {
            $r = Invoke-WpmAction @common -Action snapshot
          }
        } elseif ($tool -eq 'wpm_get') {
          # The worker dispatches get DIRECTLY to Get-WpmElementProperty (worker.ps1), not through
          # Invoke-WpmAction: a property read has no door question to answer. The runner mirrors that
          # dispatch one-for-one, or it would test a different call than the schema documents.
          $prop = Get-CaseArg $ca 'property'
          if ($null -eq $prop) { $prop = 'value' }
          # [IntPtr][long] exactly as worker.ps1 converts it: the two direct dispatches take a
          # real IntPtr, and the runner's hwnd string must cross the same boundary the worker's
          # request does.
          $r = Get-WpmElementProperty -Hwnd ([IntPtr][long]$hwnd) `
            -Label ([int](Get-CaseArg $ca 'label')) -ElementName ([string](Get-CaseArg $ca 'elementName')) `
            -SnapId ([string](Get-CaseArg $ca 'snapId')) -Property ([string]$prop)
        } elseif ($tool -eq 'wpm_wait') {
          # Same mirror for wait: worker.ps1 calls Wait-WpmCondition directly (a timeout is an
          # answer, not a refusal), so the bad-condition case has to reach the real validator here.
          $cond = Get-CaseArg $ca 'condition'
          if ($null -eq $cond) { $cond = 'element' }
          $tm = Get-CaseArg $ca 'timeoutMs'
          if ($null -eq $tm) { $tm = 3000 }
          $r = Wait-WpmCondition -Hwnd ([IntPtr][long]$hwnd) -Condition ([string]$cond) `
            -ElementName ([string](Get-CaseArg $ca 'elementName')) -State ([string](Get-CaseArg $ca 'state')) `
            -TitleContains ([string](Get-CaseArg $ca 'titleContains')) `
            -IdleMs ([int](Get-CaseArg $ca 'idleMs')) -TimeoutMs ([int]$tm)
        } elseif ($tool -eq 'wpm_screenshot') {
          $mw = Get-CaseArg $ca 'maxWidth'
          if ($null -ne $mw) {
            $r = Invoke-WpmAction @common -Action screenshot -FullScreen ([bool](Get-CaseArg $ca 'fullScreen')) -MaxWidth ([int]$mw)
          } else {
            $r = Invoke-WpmAction @common -Action screenshot -FullScreen ([bool](Get-CaseArg $ca 'fullScreen'))
          }
        } elseif ($tool -eq 'wpm_preview') {
          $r = Invoke-WpmAction @common -Action preview -X ([int](Get-CaseArg $ca 'x')) -Y ([int](Get-CaseArg $ca 'y'))
        } elseif ($tool -eq 'wpm_status') {
          $r = Invoke-WpmAction @common -Action status
        } elseif ($tool -eq 'wpm_launch') {
          # The gate fields come from the case's own `gate` object, NOT from `args`: `args` is validated
          # against the tool's inputSchema by scripts/check-refusals.mjs, and a settings field smuggled in
          # there would make the contract document a parameter that does not exist.
          $gate = Get-CaseArg $case 'gate'
          $allowList = @()
          if ($null -ne $gate -and ($gate.PSObject.Properties.Name -contains 'allowList') -and $gate.allowList) {
            $allowList = @($gate.allowList | ForEach-Object { [string]$_ })
          }
          # Built as a splat rather than a positional call because an EMPTY string here would be a
          # statement: `-Policy ''` is not "use the default", it is "the owner set an unknown level", and
          # Test-WpmTierAllowed refuses unknown levels on purpose. Absent means default, and that has to
          # stay two different things.
          $lsplat = @{ Action = 'launch'; Target = [string](Get-CaseArg $ca 'target'); AppLaunchAllow = $allowList }
          $pl = if ($null -ne $gate) { [string](Get-CaseArg $gate 'policy') } else { '' }
          if ($pl) { $lsplat['Policy'] = $pl }
          $wm = if ($null -ne $ca) { Get-CaseArg $ca 'waitMs' } else { $null }
          if ($null -ne $wm) { $lsplat['WaitMs'] = [int]$wm }
          if ($null -ne $gate) { $lsplat['AppLaunchAllowed'] = [bool](Get-CaseArg $gate 'launchAllowed') }
          $r = Invoke-WpmDesktopAction @lsplat
        } elseif ($tool -eq 'wpm_key' -or $tool -eq 'wpm_scroll' -or $tool -eq 'wpm_hover' -or
                  $tool -eq 'wpm_drag' -or $tool -eq 'wpm_mouse') {
          # Phase B landed, so these five actions now have engine branches; the dead-hwnd cases below are
          # still the cheapest executable proof that the liveness gate runs before any primitive loads.
          # 0.25.0: the five point/primitive actions all dispatch through Invoke-WpmAction. Their dead-hwnd
          # cases exist to prove ONE thing -- the liveness gate is reached before any primitive is loaded
          # -- so the runner forwards the geometry each one requires and nothing else. `-Action` is the
          # tool's own action name, read from the contract rather than re-typed here.
          $act = [string]$toolEntry.action
          $splat = @{ Hwnd = $hwnd; Action = $act }
          if ($null -ne $toolEntry.worstLevel) { $splat['RequiredLevel'] = [int]$toolEntry.worstLevel }
          $xv = Get-CaseArg $ca 'x'; $yv = Get-CaseArg $ca 'y'
          if ($null -ne $xv) { $splat['X'] = [int]$xv }
          if ($null -ne $yv) { $splat['Y'] = [int]$yv }
          $kv = Get-CaseArg $ca 'key'; if ($null -ne $kv) { $splat['KeyName'] = [string]$kv }
          $dy = Get-CaseArg $ca 'deltaY'; if ($null -ne $dy) { $splat['DeltaY'] = [int]$dy }
          $mb = Get-CaseArg $ca 'mouseButton'; if ($null -ne $mb) { $splat['MouseButton'] = [string]$mb }
          $r = Invoke-WpmAction @splat
        } elseif ($tool -eq 'wpm_sequence') {
          # A batch never reaches the engine as a batch from the host either: worker.ps1 loops the steps.
          # The dead-hwnd case therefore asserts the FIRST step's liveness refusal, which is the whole
          # point of the case (nothing after a refusal runs).
          $steps = @((Get-CaseArg $ca 'steps'))
          $first = @($steps)[0]
          # The step's own hwnd is a placeholder ($deadHwnd) at contract level; Resolve-Binding is what
          # turns it into the real handle this run bound, exactly as the outer args are resolved.
          $stepHwnd = Resolve-Binding ([string](Get-CaseArg $first 'hwnd'))
          $r = Invoke-WpmAction -Hwnd $stepHwnd -Action ([string](Get-CaseArg $first 'action')) `
            -X ([int](Get-CaseArg $first 'x')) -Y ([int](Get-CaseArg $first 'y')) `
            -RequiredLevel 1
        } elseif ($tool -eq 'wpm_clipboard') {
          $r = Invoke-WpmDesktopAction -Action clipboard `
            -Op ([string](Get-CaseArg $ca 'op')) -Format ([string](Get-CaseArg $ca 'format')) `
            -Text ([string](Get-CaseArg $ca 'text')) -ShotId ([string](Get-CaseArg $ca 'shotId'))
        } elseif ($tool -eq 'wpm_window') {
          $r = Invoke-WpmDesktopAction -Action window -Hwnd $hwnd `
            -Op ([string](Get-CaseArg $ca 'op')) `
            -X ([int](Get-CaseArg $ca 'x')) -Y ([int](Get-CaseArg $ca 'y'))
        } else {
          throw "case '$($case.id)' names tool '$tool' but this runner has no mapping for it"
        }
        return $r
      } finally {
        if ($paused) { Set-WpmPaused $false }
      }
    }
    default { return $null }
  }
}

# ---- run every case the schema declares ----------------------------------------------------
$script:pass = 0
$script:fail = 0
$script:uncovered = 0
$script:skippedNoDesktop = 0
$coveredCodes = @()
$failures = @()

'--- refusal cases (source: src/schema/tools.json refusalCases) ---'
foreach ($case in $schema.refusalCases) {
  $id = [string]$case.id
  $mode = [string]$case.mode
  $expect = [string]$case.expect
  if ($mode -eq 'none') {
    $script:uncovered++
    "  NOT-COVERED  $id :: expect=$expect -- $($case.note)"
    continue
  }
  if ($NoDesktop -and $mode -eq 'engine') {
    # A deliberate, counted SKIP rather than a silent pass: this case needs a real window driven by the
    # real engine, and -NoDesktop means the desktop is somebody else's right now.
    $script:skippedNoDesktop++
    "  SKIP  $id :: engine-mode case, needs a real target window (-NoDesktop)"
    continue
  }
  $got = ''
  try {
    $res = Invoke-Case $case
    if ($null -eq $res) {
      $got = '<null result>'
    } else {
      # The Invoke-WpmAction actions answer in `refusal`; the direct worker dispatches (get/wait)
      # answer in `code` -- the host half (lib/index.js) already maps one to the other, and the
      # runner reads both, so a mapped case measures the same code the caller would see. The
      # results are HASHTABLES: member access under StrictMode throws on a missing key, and
      # PSObject.Properties does not list stored entries, so the check is ContainsKey + indexer.
      if ($res -is [System.Collections.Hashtable]) {
        if ($res.ContainsKey('refusal') -and $res['refusal']) { $got = [string]$res['refusal'] }
        elseif ($res.ContainsKey('code') -and $res['code']) { $got = [string]$res['code'] }
      } else {
        $got = [string]$res.refusal
      }
    }
  } catch {
    $got = '<threw: ' + $_.Exception.Message + '>'
  }
  if ($got -eq $expect) {
    $script:pass++
    $coveredCodes += $expect
    "  PASS  $id [$mode] expect=$expect got=$got"
  } else {
    $script:fail++
    $failures += $id
    "  FAIL  $id [$mode] expect=$expect got='$got' -- $($case.note)"
  }
}

# ---- engine: a query must stay a query --------------------------------------------------------
# Reading the branch order while writing the cases above showed that 'status' used to fall through
# to the UIA branch and INVOKE the pattern it found. This pins the fix: the call reports the query
# detail and takes no focus. (The pre-fix behaviour was found by reading, not by a failing run --
# say so rather than implying this assertion caught it.)
''
'--- engine: status is a query, not an action ---'
# Two properties, both from the schema: wpm_status declares no refusals (so it must answer for any
# target, including one that no action could use), and it must stay answerable while paused,
# because that is exactly when the owner asks 'what is it doing'.
$stA = Invoke-WpmAction -Hwnd ([string]$ctx.deadHwnd) -Action status
if ($stA.ok -and $stA.detail -eq 'status: query only, no action taken' -and $stA.focusTaken -eq 'false') {
  $script:pass++
  "  PASS  status-answers-for-a-dead-hwnd :: ok=$($stA.ok) fg=$($stA.foreground) focusTaken=$($stA.focusTaken)"
} else {
  $script:fail++
  $failures += 'status-answers-for-a-dead-hwnd'
  "  FAIL  status-answers-for-a-dead-hwnd :: ok=$($stA.ok) refusal='$($stA.refusal)' detail='$($stA.detail)'"
}
Set-WpmPaused $true 'refusals-test'
$stB = Invoke-WpmAction -Hwnd ([string]$ctx.liveHwnd) -Action status
Set-WpmPaused $false
if ($stB.ok -and $stB.paused -eq $true -and $stB.detail -eq 'status: query only, no action taken') {
  $script:pass++
  "  PASS  status-answers-while-paused :: paused=$($stB.paused) lastInputAgeMs=$($stB.lastInputAgeMs)"
} else {
  $script:fail++
  $failures += 'status-answers-while-paused'
  "  FAIL  status-answers-while-paused :: ok=$($stB.ok) paused=$($stB.paused) refusal='$($stB.refusal)'"
}

# ---- 0.11.0: worker_wedged is a HOST code, not a decision-table branch -----------------------
# The code fires from lib/engine.js when the restart budget is gone; there is no engine left to
# emit it, so an entry in $WpmRefusals would promise an engine-side branch that cannot exist --
# the inverse of the drift this file otherwise guards. Structural half of its coverage; the
# behavioural half lives in test/worker-smoke.mjs section 7 (a dying worker driven past the cap).
''
'--- host code: worker_wedged ownership ---'
$wedgedDeclared = @($schema.refusals | Where-Object { $_.code -eq 'worker_wedged' }).Count
$wedgedInTable = $script:WpmRefusals.ContainsKey('worker_wedged')
if ($wedgedDeclared -eq 1 -and -not $wedgedInTable) {
  $script:pass++
  "  PASS  worker-wedged-is-host-code :: declared=$wedgedDeclared inDecisionTable=$wedgedInTable"
} else {
  $script:fail++
  $failures += 'worker-wedged-is-host-code'
  "  FAIL  worker-wedged-is-host-code :: declared=$wedgedDeclared inDecisionTable=$wedgedInTable"
}

# ---- 0.12.0: engine_busy is a HOST code too, on the same ownership argument ------------------
# The request never reaches the engine when the client FIFO refuses a queue timeout, so a
# $WpmRefusals entry would again promise an engine-side branch that cannot exist. Structural
# half; the behavioural half is test/worker-smoke.mjs section 10 (slow worker + short queue
# deadline: refused caller, surviving in-flight call, no kill).
''
'--- host code: engine_busy ownership ---'
$busyDeclared = @($schema.refusals | Where-Object { $_.code -eq 'engine_busy' }).Count
$busyInTable = $script:WpmRefusals.ContainsKey('engine_busy')
if ($busyDeclared -eq 1 -and -not $busyInTable) {
  $script:pass++
  "  PASS  engine-busy-is-host-code :: declared=$busyDeclared inDecisionTable=$busyInTable"
} else {
  $script:fail++
  $failures += 'engine-busy-is-host-code'
  "  FAIL  engine-busy-is-host-code :: declared=$busyDeclared inDecisionTable=$busyInTable"
}

# ---- 0.39.0 S-03: repeat-blocked runtime case -----------------------------------------------
# The schema case is mode 'none' because one engine call cannot express two sequential clicks; this
# is its executable counterpart. A WPF button (test/fixtures/repeat-target.ps1) counts clicks in a
# state file; the second identical click in the same turn and snapId must return repeat-blocked with
# the documented next step and the counter must stay 1.
'--- repeat-blocked: runtime repeat guard (schema case is mode none; executed here) ---'
if ($NoDesktop) {
  '  SKIP  repeat-blocked :: needs the WPF repeat fixture (omitted by -NoDesktop)'
} else {
  $rrPass = $false; $rrDetail = ''
  $rrTag = [guid]::NewGuid().ToString('N')
  $rrState = Join-Path ([IO.Path]::GetTempPath()) ('wpm-refusal-repeat-' + $rrTag + '.json')
  $rrExit = Join-Path ([IO.Path]::GetTempPath()) ('wpm-refusal-repeat-stop-' + $rrTag)
  $rrProc = $null
  try {
    $rrProc = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList @(
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', (Join-Path $root 'test\fixtures\repeat-target.ps1'),
      '-HoldMs', '60000', '-StateFile', $rrState, '-ExitFile', $rrExit)
    $rs = $null
    for ($i = 0; $i -lt 60 -and $null -eq $rs; $i++) { Start-Sleep -Milliseconds 200; if (Test-Path -LiteralPath $rrState) { try { $rs = Get-Content -LiteralPath $rrState -Raw | ConvertFrom-Json } catch { } } }
    if ($null -eq $rs) { throw 'repeat fixture did not start' }
    $rh = [string]$rs.hwnd
    $clickArgs = @{ Hwnd = $rh; Action = 'click'; ElementName = 'RepeatSubmit'; SnapId = 'refusal-snap-A'; TurnKey = 'refusal-turn'; Policy = 'full'; RequiredLevel = 2; SettleMs = 120; TakeoverArmMs = 0; HudDoneMs = 0 }
    $first = Invoke-WpmAction @clickArgs
    Start-Sleep -Milliseconds 300
    $second = Invoke-WpmAction @clickArgs
    Start-Sleep -Milliseconds 300
    $rs2 = $null; try { $rs2 = Get-Content -LiteralPath $rrState -Raw | ConvertFrom-Json } catch { }
    $rrPass = ($first['ok'] -eq $true -and [string]$second['refusal'] -eq 'repeat-blocked' -and $second['ok'] -eq $false -and [string]$second['reason'] -match 'take a new snapshot' -and [string]$second['reason'] -match 'allowRepeat:true' -and $null -ne $rs2 -and [int]$rs2.clicks -eq 1)
    $rrDetail = 'first=' + [string]$first['refusal'] + ' second=' + [string]$second['refusal'] + ' clicks=' + [string]$rs2.clicks + ' reason=' + [string]$second['reason']
  } catch {
    $rrDetail = $_.Exception.Message
  } finally {
    try { Set-Content -LiteralPath $rrExit -Value 'stop' -Force -ErrorAction Stop } catch { }
    Start-Sleep -Milliseconds 300
    try { if ($rrProc -and -not $rrProc.HasExited) { $rrProc.Kill() } } catch { }
    Remove-Item -LiteralPath $rrState -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $rrExit -Force -ErrorAction SilentlyContinue
  }
  if ($rrPass) {
    $script:pass++
    $coveredCodes += 'repeat-blocked'
    '  PASS  repeat-blocked [engine] expect=repeat-blocked got=repeat-blocked :: ' + $rrDetail
  } else {
    $script:fail++
    $failures += 'repeat-blocked'
    '  FAIL  repeat-blocked [engine] expect=repeat-blocked :: ' + $rrDetail
  }
}

# ---- the coverage claim itself ---------------------------------------------------------------
# A green run over a subset is the failure mode this file exists to prevent, so the union of the
# executed expectations is compared against the declared code set.
$declared = @($schema.refusals | ForEach-Object { [string]$_.code })
# A code the contract already declares uncovered (with a reason) is not a silent gap: the difference
# between 'we know this is unmeasured' and 'nobody noticed' is the whole point of the two counts.
$declaredUncovered = @($schema.refusals | Where-Object { $_.PSObject.Properties.Name -contains 'uncoveredReason' } | ForEach-Object { [string]$_.code })
$missing = @($declared | Where-Object { $coveredCodes -notcontains $_ -and $declaredUncovered -notcontains $_ })

''
"codes declared: $($declared.Count); codes exercised: $(($coveredCodes | Sort-Object -Unique).Count); not-covered cases: $script:uncovered"
if ($declaredUncovered.Count) { "  declared uncovered (reason in tools.json): $($declaredUncovered -join ', ')" }
if ($missing.Count) {
  # In no-desktop mode the engine-mode cases were skipped ON PURPOSE (see the SKIP lines above), so the
  # codes only they cover are missing from this run by construction. Reporting that as a FAIL would make
  # the pure mode permanently red for a reason it stated itself, and a gate that is red no matter what
  # stops being read. Said out loud instead, with the mode that would cover them.
  if ($NoDesktop) {
    "  INFO  not exercised in no-desktop mode (engine-mode cases skipped): $($missing -join ', ')"
  } else {
    $script:fail++
    "  FAIL  declared code(s) with no executed case and no stated reason: $($missing -join ', ')"
  }
}

# ---- cleanup --------------------------------------------------------------------------------
Set-WpmPaused $false
if ($proc -and -not $proc.HasExited) {
  Set-Content -LiteralPath $exitF -Value 'stop' -Encoding ascii
  for ($i = 0; $i -lt 25 -and -not $proc.HasExited; $i++) { Start-Sleep -Milliseconds 200 }
  if (-not $proc.HasExited) { try { $proc.Kill() } catch { } }
}
Remove-Item -LiteralPath $exitF -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

# Leftovers are counted, not assumed away: a run that leaks a window leaves the desktop in a state
# the next experiment inherits, and this repo has already paid for that once.
$left = @(Get-WpmWindowList | Where-Object { $_.title -like ($targetTitle + '*') })
if ($left.Count) {
  foreach ($w in $left) { [void][WpmWin]::PostMessageW([IntPtr][int64]$w.hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
  Start-Sleep -Milliseconds 500
  $left = @(Get-WpmWindowList | Where-Object { $_.title -like ($targetTitle + '*') })
}
"leftover sweep: $($left.Count) window(s) of this run still present"

''
"refusals-test: $script:pass passed, $script:fail failed, $script:uncovered not covered" + $(if ($script:skippedNoDesktop -gt 0) { ", $script:skippedNoDesktop skipped (no-desktop mode)" } else { '' })
if ($script:fail -gt 0) {
  "failed cases: $($failures -join ', ')"
  exit 1
}
exit 0
