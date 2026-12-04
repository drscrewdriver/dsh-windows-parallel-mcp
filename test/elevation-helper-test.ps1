# elevation-helper-test.ps1 -- the privileged-helper protocol, measured without asking for UAC.
#
# WHAT THIS PROVES AND WHAT IT DOES NOT. The helper is started here at MEDIUM integrity, so every case
# below measures the PIPE (name, HMAC, caller proof, action execution, audit, lifetime) and NOT the
# integrity boundary itself. That split is deliberate: the IL boundary is one kernel rule whose test is a
# single live click into Task Manager, and it needs an interactive UAC consent, which no script can be
# given in CI. Everything else -- the parts that are code WE wrote and can therefore get wrong -- is
# testable here, and the type case below is a real cross-process message write that only succeeds if the
# forwarding works. `-Live` adds the elevated arm for a human at the console.
#
# WHY A CROSS-IL WRITE CANNOT BE STUBBED. A Medium-IL helper typing into a Medium-IL WinForms edit
# exercises the identical code path as a High-IL helper typing into a High-IL one (same MessageTextAt,
# same length read-back); the only difference is which process the OS lets send the message. So the
# message logic is genuinely tested here, and the permission is tested once, live.
param(
  [switch]$Live,          # run the arm that needs an interactive UAC consent and a High-IL target window
  [int]$WaitMs = 60000
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$root = Join-Path $PSScriptRoot '..'
# engine.ps1 dot-sources elevation.ps1 and win.ps1 itself, and it is where Get-WpmWindowList lives. Loaded
# HERE rather than at the point of use: the elevation identity is script-scope state, and sourcing the
# engine mid-run (after a helper is already listening) is exactly the ordering that resets it. The guard in
# elevation.ps1 makes that safe now, but a test should not be the thing that discovers its own ordering bug.
. (Join-Path $root 'src\engine\engine.ps1')
$helperPath = Join-Path $root 'src\engine\elevation-helper.ps1'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WpmElevTest {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int max);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
    [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
    public static List<IntPtr> Children(IntPtr parent) {
        var list = new List<IntPtr>();
        EnumChildWindows(parent, (h, l) => { list.Add(h); return true; }, IntPtr.Zero);
        return list;
    }
    public static string ClassOf(IntPtr h) {
        var sb = new System.Text.StringBuilder(256);
        GetClassName(h, sb, 256);
        return sb.ToString();
    }
    public static int[] Rect(IntPtr h) { R r; if (!GetWindowRect(h, out r)) return new int[] { 0, 0, 0, 0 }; return new int[] { r.L, r.T, r.Rt, r.B }; }
}
'@

$pass = 0; $fail = 0
function Assert-Case([string]$Name, [bool]$Cond, [string]$Info = '') {
  if ($Cond) { $script:pass++; "  PASS  $Name" }
  else { $script:fail++; "  FAIL  $Name  $Info" }
}
''
'--- canonical string (the two sides of the HMAC) ---'

# 1. The golden vector. If this literal changes, every helper already running rejects every frame, so it
# is pinned as a value rather than as a description. The three tail fields are the `window` verb's (0.23.0)
# and they ride as empty/0 on every other verb -- an omission that made them conditional would let one
# frame verify against two different strings depending on how the caller happened to fill the parameters.
$golden = Get-WpmElevCanonical -Action 'type' -Hwnd 131072 -Child 196608 -X 40 -Y 12 `
  -Text 'abc' -Replace $false -Caret 'end'
Assert-Case 'golden vector is the documented twelve fields' ($golden -eq 'v1|type|131072|196608|40|12|3|false|end||0|0') "got '$golden'"

# 1b. A window frame differs from the same call with another op or size, which is the whole point of signing
# the tail: without it, a captured `resize 800x600` frame could be replayed as `resize 200x200`.
$w1 = Get-WpmElevCanonical -Action 'window' -Hwnd 131072 -X 10 -Y 20 -Width 800 -Height 600 -Op 'move'
$w2 = Get-WpmElevCanonical -Action 'window' -Hwnd 131072 -X 10 -Y 20 -Width 200 -Height 600 -Op 'move'
$w3 = Get-WpmElevCanonical -Action 'window' -Hwnd 131072 -X 10 -Y 20 -Width 800 -Height 600 -Op 'resize'
Assert-Case 'a size change alters the signature input' ($w1 -ne $w2)
Assert-Case 'an op change alters the signature input' ($w1 -ne $w3)

# 2. Field order is load-bearing: a reorder must produce a different string, not the same one.
$reordered = Get-WpmElevCanonical -Action 'type' -Hwnd 196608 -Child 131072 -X 40 -Y 12 -Text 'abc' -Replace $false -Caret 'end'
Assert-Case 'swapping hwnd and child changes the signature input' ($reordered -ne $golden)

# 3. Same text length, different text -> SAME canonical. This is the documented behaviour (length rides,
# content does not), and it is asserted rather than assumed because a reader will reasonably believe the
# HMAC covers the typed text. It does not, and the file says why.
$otherText = Get-WpmElevCanonical -Action 'type' -Hwnd 131072 -Child 196608 -X 40 -Y 12 -Text 'xyz' -Replace $false -Caret 'end'
Assert-Case 'canonical signs text LENGTH, not text' ($otherText -eq $golden)

# 4. The helper's copy has not drifted. The real parity proof is behavioural (the live case below signs a
# frame with THIS code and the helper accepts it), but a field added to one side and not the other is a
# change that would otherwise only surface as every frame failing auth in the field. So the shape of both
# join expressions is compared: the element count and the leading sentinel. Counted from the source text
# because dot-sourcing the helper would start a pipe server inside this test process.
function Get-CanonicalShape([string]$Path, [string]$FnName) {
  $src = Get-Content -LiteralPath $Path -Raw
  $i = $src.IndexOf("function $FnName", [System.StringComparison]::Ordinal)
  if ($i -lt 0) { return $null }
  # the function's own array, not the file header's protocol sketch
  $open = $src.IndexOf('@(', $i, [System.StringComparison]::Ordinal)
  $close = $src.IndexOf("-join", $open, [System.StringComparison]::Ordinal)
  if ($open -lt 0 -or $close -lt 0) { return $null }
  $body = $src.Substring($open + 2, $close - $open - 2)
  $depth = 0; $items = 1; $first = ''
  $cur = ''
  foreach ($ch in $body.ToCharArray()) {
    if ($ch -eq '(') { $depth++ }
    elseif ($ch -eq ')') { $depth-- }
    if ($ch -eq ',' -and $depth -eq 0) {
      $items++
      if (-not $first) { $first = $cur.Trim() }
      $cur = ''
      continue
    }
    $cur += $ch
  }
  if (-not $first) { $first = $cur.Trim() }
  $sentinel = ''
  $m = [regex]::Match($first, "'([^']+)'$")
  # the first element may be preceded by newlines; take the last quoted literal in it
  foreach ($mm in [regex]::Matches($first, "'([^']*)'")) { $sentinel = $mm.Groups[1].Value }
  return @{ items = $items; sentinel = $sentinel }
}
$shapeClient = Get-CanonicalShape (Join-Path $root 'src\engine\elevation.ps1') 'Get-WpmElevCanonical'
$shapeHelper = Get-CanonicalShape $helperPath 'Get-WpmCanonical'
Assert-Case 'both canonical builders were located' ($shapeClient -and $shapeHelper)
Assert-Case 'both canonical builders sign twelve elements' ($shapeClient.items -eq $shapeHelper.items -and $shapeClient.items -eq 12) "client=$($shapeClient.items) helper=$($shapeHelper.items)"
Assert-Case 'both canonical builders open with the same version sentinel' ($shapeClient.sentinel -eq $shapeHelper.sentinel -and $shapeClient.sentinel -eq 'v1') "client='$($shapeClient.sentinel)' helper='$($shapeHelper.sentinel)'"

# 5. Signature determinism and the negative arm.
$state = Get-WpmElevationState
Assert-Case 'session token is 64 hex chars' ($state.token -match '^[0-9a-f]{64}$')
Assert-Case 'pipe guid is 32 hex chars' ($state.guid -match '^[0-9a-f]{32}$')
Assert-Case 'identity is stable across calls' (((Get-WpmElevationState).guid) -eq $state.guid)
$h1 = Get-WpmElevHmacHex -Canonical $golden
$h2 = Get-WpmElevHmacHex -Canonical $golden
Assert-Case 'hmac is deterministic for one input' ($h1 -eq $h2 -and $h1.Length -eq 64)
Assert-Case 'hmac changes when the input changes' ((Get-WpmElevHmacHex -Canonical ($golden + 'x')) -ne $h1)

''
'--- live protocol (medium-IL helper, no UAC) ---'

$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
# The helper runs in its own hidden window, so the only way to read why it failed to come online is to
# capture its streams. A security helper that dies silently and leaves the caller with "not-listening" is
# the debugging experience this repo has been chasing all release long.
$outF = Join-Path $env:TEMP ('wpm-elev-out-' + [guid]::NewGuid().ToString('N') + '.log')
$errF = Join-Path $env:TEMP ('wpm-elev-err-' + [guid]::NewGuid().ToString('N') + '.log')
# -IdleMs is the helper's OWN idle budget. 60s is right for a product and wrong for this arm: on a loaded
# machine (this file also runs inside `check.mjs`, after overlay/marker/uia arms have each started a worker)
# the target window alone can take most of a minute to appear, and an idle-killed helper comes back as
# `helper_absent` on every remaining case -- a red gate that reports a security refusal that never happened.
# The lifetime property this arm needs the helper alive for is "serves every command in the round trip";
# the two kill conditions are measured separately below, each with its own helper and its own budget.
$argLine = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $helperPath + '"' +
           ' -PipeGuid ' + $state.guid + ' -SessionToken ' + $state.token +
           ' -ParentPid ' + $PID + ' -IdleMs 300000'
$helperProc = Start-Process -FilePath $ps -ArgumentList $argLine -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput $outF -RedirectStandardError $errF
$state.helperPid = [int]$helperProc.Id

$online = $false
$deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 25000
while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $deadline -and -not $online) {
  if (Test-WpmElevHelperOnline) { $online = $true } else { Start-Sleep -Milliseconds 300 }
}
Assert-Case 'helper comes online within 25s' $online "helperPid=$($helperProc.Id)"

if (-not $online) {
  '  (protocol cases skipped: the helper never opened its pipe)'
  foreach ($f in @($outF, $errF)) {
    if (Test-Path -LiteralPath $f) {
      $body = ''
      try { $body = [string](Get-Content -LiteralPath $f -Raw) } catch { }
      if ($body -and $body.Trim()) { "    $(Split-Path $f -Leaf): $($body.Trim())" }
    }
  }
  try { Stop-Process -Id $helperProc.Id -Force -ErrorAction SilentlyContinue } catch { }
} else {
  # A wrong guid must not find this helper. This is the name lock: a pipe is a machine-global object, and
  # the only thing between another process and a privileged command is a name it cannot guess.
  $wrongState = @{ pipeName = 'wpm-elev-' + ([guid]::NewGuid().ToString('N')); token = $state.token }
  $saved = $script:WpmElevState
  $script:WpmElevState = $wrongState
  $probeWrong = Send-WpmElevFrame -Frame '' -OpenMs 250
  $script:WpmElevState = $saved
  Assert-Case 'a guessed pipe name finds nothing' ($probeWrong.error -eq 'helper_absent') "got '$($probeWrong.error)'"

  # THE TWO DIGESTS AGREE. The helper hashes its own file from inside the running process and writes it on
  # the `start` audit line; the worker hashes the path it believes it launched. With no Authenticode (a
  # script has no signature to check) this pair is the whole "which bytes were consented to" story, and it
  # is checkable here without UAC because both sides just ran. A digest that only ever exists on one side
  # would be a field, not evidence.
  $auditPath0 = Join-Path $env:LOCALAPPDATA 'wpm\elevation-audit.log'
  $audit0 = if (Test-Path -LiteralPath $auditPath0) { [string](Get-Content -LiteralPath $auditPath0 -Raw) } else { '' }
  $startLine = @($audit0 -split '\n' | Where-Object { $_ -like '*action=start*' -and $_ -like "*$($state.pipeName)*" }) | Select-Object -Last 1
  $mine = Get-WpmElevHelperDigest
  Assert-Case 'the worker digests the helper script it launches' ($mine -match '^[0-9a-f]{16}$') "digest='$mine'"
  Assert-Case 'the helper hashed the same bytes it was launched from' ($mine -and $startLine -like "*script=$mine*") "digest=$mine line=$startLine"

  # A PROBE MUST NOT KILL THE SERVER. `Test-WpmElevHelperOnline` is a connect and a close with nothing sent,
  # and until 0.23.0 the helper treated a single Disconnect/EndWaitForConnection failure around that shape as
  # fatal -- the audit showed helpers leaving with `outcome=offline` and no exit reason, after which every
  # later call reported `helper_absent` for the rest of the session. Twelve round trips and then a real
  # command: surviving the loop is the property, and the command that follows is the proof it still serves.
  $probeRounds = 0
  for ($i = 0; $i -lt 12; $i++) { if (Test-WpmElevHelperOnline) { $probeRounds++ } }
  Assert-Case 'twelve bare connects all succeed' ($probeRounds -eq 12) "onlineRounds=$probeRounds"
  Assert-Case 'the helper process survives the probe storm' ([bool](Get-Process -Id $helperProc.Id -ErrorAction SilentlyContinue))

  # ---- the early-connect race (0.24.0) -------------------------------------------------------
  # A HELPER MUST SURVIVE A CLIENT THAT ATTACHES WHILE IT IS STILL STARTING. The elevated arm was measured
  # dying within a second of `outcome=online` with no exit reason; the crash dump named the
  # BeginWaitForConnection call and Win32 said "The pipe is being closed." (233) -- the answer
  # ConnectNamedPipe gives an instance whose client already arrived. CreateNamedPipe makes the name live
  # long before the first wait is posted (the integrity read, the self-hash and the audit append sit in
  # between), and Start-WpmElevHelper keeps a pending Connect open across all of it, which is why the
  # elevated arm hit it almost every time while the medium-IL arms hit it only when a probe landed in the
  # same window. This arm forces that window by polling every 20ms from before the process exists, so the
  # first pending connect is guaranteed to be sitting there when the pipe is created. Twenty successes
  # rather than one: the old code passed a single probe (the CLIENT side succeeds) and died on the next
  # tick, so "answered once" is exactly the assertion that would have shipped the bug.
  $raceGuid = ([guid]::NewGuid().ToString('N'))
  $raceToken = (([System.BitConverter]::ToString((1..32 | ForEach-Object { Get-Random -Minimum 0 -Maximum 255 }))).Replace('-', '')).ToLowerInvariant()
  $raceArgs = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $helperPath + '"' +
              " -PipeGuid $raceGuid -SessionToken $raceToken -ParentPid $PID -IdleMs 60000"
  $raceProc = Start-Process -FilePath $ps -ArgumentList $raceArgs -WindowStyle Hidden -PassThru
  $raceSaved = $script:WpmElevState
  $script:WpmElevState = @{ pipeName = 'wpm-elev-' + $raceGuid; token = $raceToken; helperPid = $raceProc.Id; attempts = 0; lastError = '' }
  $raceHits = 0
  $raceBy = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 20000
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $raceBy -and $raceHits -lt 20) {
    if (Test-WpmElevHelperOnline) { $raceHits++ }
    Start-Sleep -Milliseconds 20
  }
  Assert-Case 'a client attaching during start-up does not kill the helper' ($raceHits -ge 20) "probesAnswered=$raceHits pidAlive=$([bool](Get-Process -Id $raceProc.Id -ErrorAction SilentlyContinue)) early=$(@( @(Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'wpm\elevation-audit.log') -ErrorAction SilentlyContinue) | Where-Object { $_ -like "*pid=$($raceProc.Id) action=accept*outcome=early_connect_*" }).Count)"
  # AND IT STILL SERVES. An online pipe that cannot answer is a listener, not a helper.
  $raceRes = Invoke-WpmElevated -Action 'window' -Hwnd 1 -Op 'minimize'
  Assert-Case 'the raced helper still answers a frame' ($raceRes.error -and $raceRes.error -notmatch 'helper_absent|helper_timeout') "err=$($raceRes.error)"
  $script:WpmElevState = $raceSaved
  try { Stop-Process -Id $raceProc.Id -Force -ErrorAction SilentlyContinue } catch { }

  # ---- the target: a real cross-process window -----------------------------------------------
  $targetTitle = 'WpmElevationTarget'
  $exitF = Join-Path $env:TEMP ('wpm-elev-' + [guid]::NewGuid().ToString('N') + '.stop')
  $stateF = Join-Path $env:TEMP ('wpm-elev-' + [guid]::NewGuid().ToString('N') + '.state')
  $targetProc = Start-Process -FilePath $ps -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA',
    '-File', (Join-Path $root 'scripts\winforms-target.ps1'), '-HoldMs', '120000',
    '-Title', $targetTitle, '-ExitFile', "`"$exitF`"", '-StateFile', "`"$stateF`"" -PassThru
  $hwnd = 0
  for ($i = 0; $i -lt 40 -and -not $hwnd; $i++) {
    Start-Sleep -Milliseconds 400
    $hit = @(Get-WpmWindowList) | Where-Object { $_.title -like "*$targetTitle*" } | Select-Object -First 1
    if ($hit) { $hwnd = [long]$hit.hwnd }
  }
  Assert-Case 'winforms target appeared' ($hwnd -gt 0) 'no target window, write cases skipped'

  if ($hwnd -gt 0) {
    $kids = [WpmElevTest]::Children([IntPtr]$hwnd)
    $edit = [IntPtr]::Zero
    foreach ($k in $kids) { if ([WpmElevTest]::ClassOf($k) -like '*Edit*') { $edit = $k; break } }
    Assert-Case 'an editable child window was found' ($edit -ne [IntPtr]::Zero)

    if ($edit -ne [IntPtr]::Zero) {
      $editI = [long]$edit
      # THE GOOD FRAME. Nothing here is mocked: the helper sends WM_CHAR to a control in a third process
      # and the assertion reads what that process believes its own text is (StateFile, written in-process),
      # which is the oracle this repo established for exactly this question (winforms-target.ps1 documents
      # why a cross-process WM_GETTEXT is not it).
      $r = Invoke-WpmElevated -Action 'type' -Hwnd $hwnd -Child $editI -Text 'ELV' -Replace $true
      $appText = ''
      for ($i = 0; $i -lt 12 -and -not ($appText -like '*ELV*'); $i++) {
        Start-Sleep -Milliseconds 250
        if (Test-Path -LiteralPath $stateF) { $appText = [string](Get-Content -LiteralPath $stateF -Raw) }
      }
      Assert-Case 'forwarded write lands in the target app' ($r.ok -and $appText -like '*ELV*') `
        "ok=$($r.ok) err=$($r.error) detail=$($r.detail) appText='$appText'"
      Assert-Case 'round trip stays inside the budget' ($r.latencyMs -lt 2000) "latencyMs=$($r.latencyMs)"
      Assert-Case 'effect vocabulary is not invented on the way past' ($r.effect -in @('readback-verified', 'reported-by-send')) "effect=$($r.effect)"

      # THE TAMPERED FRAME: same fields, one byte of the signature changed. This is the case that proves the
      # helper checks the HMAC at all -- a verifier with a bug that always returns true passes every
      # positive test above and is the worst possible outcome for a privileged process.
      $canon = Get-WpmElevCanonical -Action 'type' -Hwnd $hwnd -Child $editI -X 0 -Y 0 -Text 'NOPE' -Replace $true -Caret 'idle'
      $flipped = Get-WpmElevHmacHex -Canonical $canon
      $flipped = $flipped.Substring(0, $flipped.Length - 1) + $(if ($flipped.EndsWith('0')) { '1' } else { '0' })
      $badFrame = @{ v = 1; hmac = $flipped; action = 'type'; hwnd = $hwnd; child = $editI; x = 0; y = 0; text = 'NOPE'; replace = $true; caret = 'idle' } | ConvertTo-Json -Compress
      $bad = Send-WpmElevFrame -Frame $badFrame
      $badRes = if ($bad.ok) { $bad.raw | ConvertFrom-Json } else { $null }
      Assert-Case 'a tampered hmac is refused by the helper' ($badRes -and -not [bool]$badRes.ok -and [string]$badRes.error -eq 'bad_hmac') `
        "reply=$($bad.raw)"
      Assert-Case 'the refused frame did not write anything' ($appText -notlike '*NOPE*')

      # CHILD NOT UNDER TARGET: the check that keeps the helper a delegate for ONE window instead of a
      # service that presses any handle it is sent. A child of a different top-level window must be refused.
      $other = @(Get-WpmWindowList) | Where-Object { [long]$_.hwnd -ne $hwnd } | Select-Object -First 1
      if ($other) {
        $otherKids = [WpmElevTest]::Children([IntPtr][long]$other.hwnd)
        $otherChild = 0
        foreach ($k in $otherKids) { if ([long]$k -ne 0) { $otherChild = [long]$k; break } }
        if ($otherChild) {
          $r2 = Invoke-WpmElevated -Action 'click' -Hwnd $hwnd -Child $otherChild -X 10 -Y 10
          Assert-Case 'a child outside the named target is refused' ($r2.error -like 'child_not_under_target*') "err=$($r2.error)"
        } else { '  (no foreign child window to test)' }
      }

      # A frame the executor does not own. The action vocabulary is three verbs; a fourth must not run.
      $canonX = Get-WpmElevCanonical -Action 'shell' -Hwnd $hwnd -Child $editI -X 0 -Y 0 -Text '' -Replace $false -Caret 'idle'
      $frameX = @{ v = 1; hmac = (Get-WpmElevHmacHex -Canonical $canonX); action = 'shell'; hwnd = $hwnd; child = $editI; x = 0; y = 0; text = ''; replace = $false; caret = 'idle' } | ConvertTo-Json -Compress
      $rx = Send-WpmElevFrame -Frame $frameX
      $rxRes = if ($rx.ok) { $rx.raw | ConvertFrom-Json } else { $null }
      Assert-Case 'an action outside the vocabulary does not run' ($rxRes -and [string]$rxRes.error -eq 'unknown_action') "reply=$($rx.raw)"

      # ---- 0.23.0 the `window` verb --------------------------------------------------------------
      # A real ShowWindow across a process boundary, graded by what the WINDOW says afterwards. This is the
      # surface that used to be silently dropped: the call returned true, the window did not move, and the
      # only trace was verified=false. The helper's answer must therefore be the read-back, not the call.
      $wm = Invoke-WpmElevated -Action window -Hwnd $hwnd -Op 'minimize'
      Assert-Case 'forwarded minimize reports iconic' ($wm.ok -and [WpmWin]::IsIconic([IntPtr]$hwnd)) "ok=$($wm.ok) err=$($wm.error) detail=$($wm.detail)"
      Assert-Case 'a window op that lands is readback-verified' ($wm.effect -eq 'readback-verified') "effect=$($wm.effect)"
      $wr = Invoke-WpmElevated -Action window -Hwnd $hwnd -Op 'restore'
      Assert-Case 'forwarded restore clears iconic' ($wr.ok -and -not [WpmWin]::IsIconic([IntPtr]$hwnd)) "ok=$($wr.ok) err=$($wr.error) detail=$($wr.detail)"

      # AN OP OUTSIDE THE FIVE. The verb is `window`; its vocabulary is the schema's enum, and ShowWindow
      # accepts far more than that. A sixth name must not reach the API.
      $wo = Invoke-WpmElevated -Action window -Hwnd $hwnd -Op 'maximize'
      Assert-Case 'an unadvertised window op does not run' ($wo.error -like 'unknown_window_op*') "err=$($wo.error)"

      # THE BINDING, pointed the other way: `window` may only reshape a TOP-LEVEL window. The edit control
      # in this same target is a child, so a frame naming it must be refused rather than having its root
      # moved on the caller's behalf.
      $wc = Invoke-WpmElevated -Action window -Hwnd $editI -Op 'minimize'
      Assert-Case 'a child handle is not a window target' ($wc.error -like 'not_top_level*') "err=$($wc.error)"

      # THE TAIL IS SIGNED. Same frame, size changed after signing: this is the replay the three new fields
      # exist to stop, so it must fail as bad_hmac rather than as an unknown field.
      $canonS = Get-WpmElevCanonical -Action 'window' -Hwnd $hwnd -Op 'minimize'
      $sigS = Get-WpmElevHmacHex -Canonical $canonS
      $frameS = @{ v = 1; hmac = $sigS; action = 'window'; hwnd = $hwnd; op = 'minimize'; width = 800; height = 600 } | ConvertTo-Json -Compress
      $rs = Send-WpmElevFrame -Frame $frameS
      $rsRes = if ($rs.ok) { $rs.raw | ConvertFrom-Json } else { $null }
      Assert-Case 'a resized window frame fails the signature' ($rsRes -and [string]$rsRes.error -eq 'bad_hmac') "reply=$($rs.raw)"

      # Audit: the file must exist and record the refused frame. An audit trail that only records successes
      # is a marketing document, not a log.
      $auditPath = Join-Path $env:LOCALAPPDATA 'wpm\elevation-audit.log'
      $audit = if (Test-Path -LiteralPath $auditPath) { [string](Get-Content -LiteralPath $auditPath -Raw) } else { '' }
      Assert-Case 'the audit log names the refused hmac' ($audit -like '*bad_hmac*') "path=$auditPath"
      Assert-Case 'the audit log records the successful write' ($audit -like '*outcome=ok*')
      Assert-Case 'the audit log never carries the typed text' ($audit -notlike '*NOPE*' -and $audit -notlike '*outcome=ELV*')
    }
  }
  try { Set-Content -LiteralPath $exitF -Value 'stop' -Encoding ASCII } catch { }
  Start-Sleep -Milliseconds 300
  try { Stop-Process -Id $targetProc.Id -Force -ErrorAction SilentlyContinue } catch { }
  try { Remove-Item -LiteralPath $exitF, $stateF -Force -ErrorAction SilentlyContinue } catch { }

  ''
  '--- lifetime ---'
  # WHERE THIS RUN'S AUDIT LINES START. The log is append-only across runs and Windows recycles pids, so
  # "a line with this pid exists" is not evidence on its own -- slicing at the line count taken here bounds
  # the search to the helpers this arm actually started.
  $auditPathG = Join-Path $env:LOCALAPPDATA 'wpm\elevation-audit.log'
  $auditSeen = if (Test-Path -LiteralPath $auditPathG) { @(Get-Content -LiteralPath $auditPathG).Count } else { 0 }
  # THE SELF-DESTRUCT. A separate helper, bound to a throwaway parent, because the property under test is
  # "dies when its owner dies" and that cannot be observed with this test process as the parent without
  # killing the test. The budget is the checklist's 5s, measured rather than asserted from the code.
  $ghostGuid = ([guid]::NewGuid().ToString('N'))
  $ghostToken = (([System.BitConverter]::ToString((1..32 | ForEach-Object { Get-Random -Minimum 0 -Maximum 255 }))).Replace('-', '')).ToLowerInvariant()
  # A parent that exists now and vanishes on command: notepad with no window would do, but a bare
  # Start-Job child powershell is cheaper to kill deterministically.
  $parentArgs = '-NoProfile -Command "Start-Sleep -Seconds 600"'
  $ghostParent = Start-Process -FilePath $ps -ArgumentList $parentArgs -WindowStyle Hidden -PassThru
  $ghostArgs = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $helperPath + '"' +
               " -PipeGuid $ghostGuid -SessionToken $ghostToken -ParentPid $($ghostParent.Id) -IdleMs 600000"
  $ghost = Start-Process -FilePath $ps -ArgumentList $ghostArgs -WindowStyle Hidden -PassThru
  $seen = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 25000
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $seen) {
    try { [void][System.Diagnostics.Process]::GetProcessById($ghost.Id); break } catch { Start-Sleep -Milliseconds 250 }
  }
  Assert-Case 'the orphan-bound helper started' $(try { [bool][System.Diagnostics.Process]::GetProcessById($ghost.Id) } catch { $false })
  try { Stop-Process -Id $ghostParent.Id -Force -ErrorAction Stop } catch { '  (could not kill the parent)' }
  $goneAt = 0
  $by = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 8000
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $by) {
    try { [void][System.Diagnostics.Process]::GetProcessById($ghost.Id) } catch { $goneAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); break }
    Start-Sleep -Milliseconds 250
  }
  $elapsed = $goneAt - $by + 8000
  Assert-Case 'helper exits within 5s of its parent dying' ($goneAt -gt 0 -and $elapsed -le 5000) "elapsedMs=$elapsed"
  # THE REASON, NOT THE FACT. "The process is gone" is also true of a crash, and a lifetime arm that passes
  # on a crash is how the 0.22.0/0.23.0 accept race hid: the idle arm below was green for two releases while
  # the same helper was dying on a pipe error instead of on its budget. The audit line is the only record of
  # WHICH kill condition fired, so it is the thing asserted. Note the `parent_gone` line carries the PARENT's
  # pid, because that is the fact it records (the helper's own pid appears on its `start`/`stop` pair), and
  # `-like` matches the WHOLE string, hence the leading star on every pattern here.
  $auditNew = @( @(Get-Content -LiteralPath $auditPathG -ErrorAction SilentlyContinue) | Select-Object -Skip $auditSeen )
  $ghostCrash = @($auditNew | Where-Object { $_ -like "*pid=$($ghost.Id) action=*" -and $_ -match 'outcome=(crashed_|begin_failed_|accept_failed_|reopen_failed|begin_gave_up|accept_gave_up)' })
  Assert-Case 'the orphan-bound helper names parent_gone as its exit reason' (@($auditNew | Where-Object { $_ -like "*pid=$($ghostParent.Id) action=exit*outcome=parent_gone*" }).Count -ge 1) "new=$(($auditNew | Select-Object -First 3) -join ' / ')"
  Assert-Case 'the orphan-bound helper did not crash on the way out' ($ghostCrash.Count -eq 0) " $($ghostCrash -join ' / ')"

  # THE SECOND KILL CONDITION, measured rather than read off the code. The helper is supposed to leave on
  # its own after idleMs with a LIVE parent -- that is what keeps a consented High-IL process from sitting
  # on the desktop for the rest of a session because the worker forgot about it. Short budget, live parent,
  # so this cannot pass by accident: the parent outlives the helper here, and only the idle clock fires.
  $idleGuid = ([guid]::NewGuid().ToString('N'))
  $idleToken = (([System.BitConverter]::ToString((1..32 | ForEach-Object { Get-Random -Minimum 0 -Maximum 255 }))).Replace('-', '')).ToLowerInvariant()
  $idleArgs = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $helperPath + '"' +
              " -PipeGuid $idleGuid -SessionToken $idleToken -ParentPid $PID -IdleMs 3000"
  $idleProc = Start-Process -FilePath $ps -ArgumentList $idleArgs -WindowStyle Hidden -PassThru
  $idleSeen = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 25000
  $idleOnline = $false
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $idleSeen -and -not $idleOnline) {
    if (-not (Get-Process -Id $idleProc.Id -ErrorAction SilentlyContinue)) { break }
    $savedState = $script:WpmElevState
    $script:WpmElevState = @{ pipeName = 'wpm-elev-' + $idleGuid; token = $idleToken; helperPid = $idleProc.Id; attempts = 0; lastError = '' }
    $idleOnline = Test-WpmElevHelperOnline
    $script:WpmElevState = $savedState
    if (-not $idleOnline) { Start-Sleep -Milliseconds 300 }
  }
  Assert-Case 'the idle-bound helper opened its pipe first' $idleOnline "pid=$($idleProc.Id)"
  $idleGoneAt = 0
  $idleBy = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 12000
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $idleBy) {
    if (-not (Get-Process -Id $idleProc.Id -ErrorAction SilentlyContinue)) { $idleGoneAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); break }
    Start-Sleep -Milliseconds 250
  }
  # 3s budget + a 200ms poll tick + a 2s grace for the accept-loop wake-up.
  Assert-Case 'helper exits on its idle budget with the parent still alive' ($idleGoneAt -gt 0) "pidAlive=$((Get-Process -Id $idleProc.Id -ErrorAction SilentlyContinue) -ne $null) waitedMs=$($idleBy - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
  # SAME RULE AS THE GHOST ARM: the idle clock has to be what killed it. This is the case that would have
  # stayed green through the whole accept race, because a crash also removes the process.
  $auditNew2 = @( @(Get-Content -LiteralPath $auditPathG -ErrorAction SilentlyContinue) | Select-Object -Skip $auditSeen )
  $idleLines = @($auditNew2 | Where-Object { $_ -like "*pid=$($idleProc.Id) action=*" })
  Assert-Case 'the idle-bound helper names its budget as the exit reason' (@($idleLines | Where-Object { $_ -like '*outcome=idle_*' }).Count -ge 1) "last=$($idleLines | Select-Object -Last 1)"
  Assert-Case 'the idle-bound helper did not crash on the way out' (@($idleLines | Where-Object { $_ -match 'outcome=(crashed_|begin_failed_|accept_failed_|reopen_failed|begin_gave_up|accept_gave_up)' }).Count -eq 0) "$($idleLines -join ' / ')"
  try { Stop-Process -Id $idleProc.Id -Force -ErrorAction SilentlyContinue } catch { }

  try { Stop-Process -Id $helperProc.Id -Force -ErrorAction SilentlyContinue } catch { }
  try { Remove-Item -LiteralPath $outF, $errF -Force -ErrorAction SilentlyContinue } catch { }
}

''
'--- live elevated arm ---'
if (-not $Live) {
  '  SKIPPED: -Live runs the UAC arm (High-IL helper against a real elevated window).'
  '  Manual: -Live, then approve one consent dialog and point the case at taskmgr.'
} else {
  $st = Start-WpmElevHelper -OpenBudgetMs 30000
  Assert-Case 'the elevated helper came online' ([bool]$st.ok) "reason=$($st.reason) $($st.detail)"
  if ($st.ok) {
    $tm = @(Get-WpmWindowList) | Where-Object { $_.title -like '*Task Manager*' -or $_.title -like '*任务管理器*' } | Select-Object -First 1
    if (-not $tm) {
      '  NOTE: no elevated Task Manager window found. Open one (Ctrl+Shift+Esc, "More details") and re-run.'
    } else {
      $tmH = [long]$tm.hwnd
      # THE POINT OF THE WHOLE FEATURE: a read that works from Medium IL, and a write that only the
      # High-IL helper can perform. Both are asserted, because a helper that "works" while the read was
      # already fine proves nothing about elevation.
      $kids = [WpmElevTest]::Children([IntPtr]$tmH)
      $btn = [IntPtr]::Zero
      foreach ($k in $kids) { if ([WpmElevTest]::ClassOf($k) -like 'Button*') { $btn = $k; break } }
      if ($btn -eq [IntPtr]::Zero -and $kids.Count) { $btn = $kids[0] }
      if ($btn -ne [IntPtr]::Zero) {
        $rc = [WpmElevTest]::Rect($btn)
        $cx = [int](($rc[0] + $rc[2]) / 2); $cy = [int](($rc[1] + $rc[3]) / 2)
        $r = Invoke-WpmElevated -Action 'click' -Hwnd $tmH -Child ([long]$btn) -X $cx -Y $cy
        Assert-Case 'click through the elevated helper is delivered' ([bool]$r.ok) "err=$($r.error) detail=$($r.detail)"
      } else { '  (no child control under the elevated window to press)' }
    }
    $es = Get-WpmElevStatus
    Assert-Case 'status reports the helper as online' ([bool]$es.online -and [int]$es.helperPid -gt 0) ($es | ConvertTo-Json -Compress)
    if (-not $es.online) {
      # Print the crash record rather than just the refusal. An elevated `-WindowStyle Hidden` child has no
      # console the owner can read, and this arm is the only place its failure mode is ever seen, so a human
      # running -Live should not have to know that %LOCALAPPDATA%\wpm\elevation-crash.txt exists.
      $crashF = Join-Path (Join-Path $env:LOCALAPPDATA 'wpm') 'elevation-crash.txt'
      if (Test-Path -LiteralPath $crashF) {
        "  helper crash record (last entry): " + (([string](Get-Content -LiteralPath $crashF -Raw)).Trim() -split "`n`r`n" | Select-Object -Last 1)
      } else {
        '  (no crash record; the helper left through a normal exit or was killed)'
      }
    }
  }
}

''
"elevation-helper: $pass passed, $fail failed"
if ($fail -gt 0) { exit 1 } else { exit 0 }
