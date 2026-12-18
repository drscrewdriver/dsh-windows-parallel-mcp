# sequence-test.ps1 -- S-04: per-step `when` / `expect` conditions (one probe, first failure stops).
#
# WHY THE STEPS HERE ARE `ping`. The worker protocol has a side-effect-free echo action that returns
# ok:true; a batch of pings proves where the loop stopped without clicking, typing or touching a
# window. The positive arms use the separate-process WPF fixture the S-01 suite already relies on:
# its 'Plain field' (enabled) and 'Password field' (exists) are real UIA elements.
#
# WHAT IS ASSERTED:
#   H  host normalizeSteps: when/expect shape validation, invalid_argument, default steps unchanged
#   W1 when holds and expect holds: the whole batch runs
#   W2 when is false at step 1: only step 0 ran, stoppedAt=1, condition='when', ok=false, refusal=''
#   W3 expect is false after step 0: step 0 ran, step 1 never ran, stoppedAt=0, condition='expect'
#   W0 a batch without when/expect behaves exactly as before (all steps run, no stoppedAt/condition)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$pass = 0; $fail = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Read-State([string]$file) {
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  try { return (Get-Content -LiteralPath $file -Raw -ErrorAction Stop | ConvertFrom-Json) } catch { return $null }
}

# ---- H: host shape validation (Node is the host language) -----------------------------------
$indexUrl = ([Uri](Join-Path $root 'lib/index.js')).AbsoluteUri
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('wpm-sequence-host-' + [guid]::NewGuid().ToString('N') + '.mjs')
$code = @"
import { _internals } from '$indexUrl';
let pass = 0, fail = 0;
function ok(name, cond, detail = '') { if (cond) { pass++; console.log('  PASS  ' + name); } else { fail++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); } }
const { normalizeSteps } = _internals;
const plain = [{ action: 'click', hwnd: '1', x: 10, y: 10 }, { action: 'key', hwnd: '1', key: 'enter', takeover: true }];
const out = normalizeSteps(plain);
ok('H: default steps pass through byte-identically', JSON.stringify(out) === JSON.stringify(plain), JSON.stringify(out));
const good = normalizeSteps([{ action: 'hover', hwnd: '1', x: 1, y: 1, when: { elementName: 'Plain field', state: 'enabled' }, expect: { elementName: 'Done' } }]);
ok('H: well-formed when/expect are accepted', good.length === 1 && good[0].when.state === 'enabled' && good[0].expect.elementName === 'Done', JSON.stringify(good));
for (const [label, cond] of [['empty elementName', { elementName: '' }], ['missing elementName', { state: 'exists' }], ['non-object', 'now'], ['array', []], ['bad state', { elementName: 'X', state: 'visible' }]]) {
  for (const key of ['when', 'expect']) {
    let got = '';
    try { normalizeSteps([{ action: 'hover', hwnd: '1', x: 1, y: 1, [key]: cond }]); } catch (e) { got = String(e?.refusal || ''); }
    ok('H: illegal ' + key + ' (' + label + ') is invalid_argument', got === 'invalid_argument', got);
  }
}
console.log('HOST: pass=' + pass + ' fail=' + fail);
process.exit(fail > 0 ? 1 : 0);
"@
[IO.File]::WriteAllText($tmp, $code, (New-Object System.Text.UTF8Encoding($false)))
$out = & node $tmp 2>&1
$nodeExit = $LASTEXITCODE
Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
$sawFail = $false
foreach ($l in @($out)) {
  $s = [string]$l
  if ($s -match '^\s+PASS\s+') { $pass++; Write-Output $s }
  elseif ($s -match '^\s+FAIL\s+') { $fail++; $sawFail = $true; Write-Output $s }
  elseif ($s -match '^HOST:') { }
  else { Write-Output $s }
}
if ($nodeExit -ne 0 -and -not $sawFail) { $fail++; Write-Output ('  FAIL  H: host check exited ' + $nodeExit) }

# ---- the separate-process WPF fixture (real UIA elements, no foreground needed) --------------
$tag = [guid]::NewGuid().ToString('N')
$stateFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-sequence-state-' + $tag + '.json')
$exitFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-sequence-stop-' + $tag)
$fixture = Join-Path $PSScriptRoot 'fixtures\wpf-secret-target.ps1'
$fixtureProc = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList @(
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', $fixture,
  '-HoldMs', '90000', '-StateFile', $stateFile, '-ExitFile', $exitFile)
$state = $null
for ($i = 0; $i -lt 50 -and $null -eq $state; $i++) { Start-Sleep -Milliseconds 200; $state = Read-State $stateFile }
Ok 'fixture: the WPF target started' ($null -ne $state) ('state=' + [string]$stateFile)
$hwnd = if ($state) { [string]$state.hwnd } else { '' }

# ---- the worker process ---------------------------------------------------------------------
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = 'powershell.exe'
$psi.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -STA -File "' + (Join-Path $root 'src/engine/worker.ps1') + '"'
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$worker = [System.Diagnostics.Process]::Start($psi)
$ready = $worker.StandardError.ReadLine()
Ok 'worker: ready banner' ($ready -like 'wpm-worker ready*') ([string]$ready)
function Send-Req([string]$id, $payload) {
  $req = @{ id = $id } + $payload
  $worker.StandardInput.WriteLine(($req | ConvertTo-Json -Depth 20 -Compress))
  $worker.StandardInput.Flush()
  $line = $worker.StandardOutput.ReadLine()
  if ($null -eq $line) { throw ('worker closed stdout before answering ' + $id) }
  return ($line | ConvertFrom-Json)
}
try {
  # W0: no when/expect -- every step runs exactly as in 0.38.0
  $r0 = Send-Req 'w0' @{ action = 'sequence'; steps = @(@{ action = 'ping'; text = 'a' }, @{ action = 'ping'; text = 'b' }) }
  $b0 = $r0.result
  Ok 'W0: a default batch still runs every step' ($r0.ok -eq $true -and $b0.ok -eq $true -and @($b0.completed).Count -eq 2) (($b0 | ConvertTo-Json -Depth 8 -Compress).Substring(0, [Math]::Min(200, (($b0 | ConvertTo-Json -Depth 8 -Compress).Length))))
  Ok 'W0: no condition stopped it' ($null -eq $b0.stoppedAt -and $null -eq $b0.condition -and [string]$b0.refusal -eq '') ('stoppedAt=' + [string]$b0.stoppedAt + ' condition=' + [string]$b0.condition + ' refusal=' + [string]$b0.refusal)

  # W1: when=true (Plain field enabled) and expect=true (Password field exists) -> all run
  $r1 = Send-Req 'w1' @{ action = 'sequence'; steps = @(
    @{ action = 'ping'; hwnd = $hwnd; when = @{ elementName = 'Plain field'; state = 'enabled' }; expect = @{ elementName = 'Password field'; state = 'exists' } },
    @{ action = 'ping'; text = 'second' }) }
  $b1 = $r1.result
  Ok 'W1: when+expect hold -> ok:true and both steps ran' ($r1.ok -eq $true -and $b1.ok -eq $true -and @($b1.completed).Count -eq 2 -and [int]$b1.ranCount -eq 2) (($b1 | ConvertTo-Json -Depth 8 -Compress))
  Ok 'W1: no stop recorded' ($null -eq $b1.stoppedAt -and $null -eq $b1.condition) ('stoppedAt=' + [string]$b1.stoppedAt + ' condition=' + [string]$b1.condition)

  # W2: when=false at step 1 -> step 0 runs, step 1 does not, step 2 never reached
  $r2 = Send-Req 'w2' @{ action = 'sequence'; steps = @(
    @{ action = 'ping'; text = 'first' },
    @{ action = 'ping'; hwnd = $hwnd; when = @{ elementName = 'No Such Element wpm'; state = 'exists' } },
    @{ action = 'ping'; text = 'third' }) }
  $b2 = $r2.result
  Ok 'W2: when false stops the batch with ok:false' ($r2.ok -eq $true -and $b2.ok -eq $false) (($b2 | ConvertTo-Json -Depth 8 -Compress))
  Ok 'W2: stoppedAt=1 and condition=when' ([int]$b2.stoppedAt -eq 1 -and [string]$b2.condition -eq 'when') ('stoppedAt=' + [string]$b2.stoppedAt + ' condition=' + [string]$b2.condition)
  Ok 'W2: completed[] keeps only the step that ran' (@($b2.completed).Count -eq 1 -and [int]$b2.completed[0].index -eq 0 -and [string]$b2.completed[0].action -eq 'ping' -and [bool]$b2.completed[0].ok) ('completed=' + @($b2.completed).Count)
  Ok 'W2: a condition failure is not a refusal code' ([string]$b2.refusal -eq '' -and $null -eq $b2.refusedAt) ('refusal=' + [string]$b2.refusal)
  Ok 'W2: detail names the when condition' ([string]$b2.detail -match "'when' condition did not hold") ([string]$b2.detail)

  # W3: expect=false after step 0 -> step 0 completed, step 1 not run
  $r3 = Send-Req 'w3' @{ action = 'sequence'; steps = @(
    @{ action = 'ping'; hwnd = $hwnd; expect = @{ elementName = 'No Such Element wpm'; state = 'exists' } },
    @{ action = 'ping'; text = 'never' }) }
  $b3 = $r3.result
  Ok 'W3: expect false stops the batch with ok:false' ($r3.ok -eq $true -and $b3.ok -eq $false) (($b3 | ConvertTo-Json -Depth 8 -Compress))
  Ok 'W3: stoppedAt=0 and condition=expect' ([int]$b3.stoppedAt -eq 0 -and [string]$b3.condition -eq 'expect') ('stoppedAt=' + [string]$b3.stoppedAt + ' condition=' + [string]$b3.condition)
  Ok 'W3: the step itself completed; the next one did not' (@($b3.completed).Count -eq 1 -and [bool]$b3.completed[0].ok -and [int]$b3.ranCount -eq 1) ('completed=' + @($b3.completed).Count)
  Ok 'W3: a condition failure is not a refusal code' ([string]$b3.refusal -eq '' -and $null -eq $b3.refusedAt) ('refusal=' + [string]$b3.refusal)
  Ok 'W3: detail names the expect condition' ([string]$b3.detail -match "'expect' condition did not hold") ([string]$b3.detail)
} finally {
  try { $worker.StandardInput.Close() } catch { }
  try { if (-not $worker.WaitForExit(3000)) { $worker.Kill() } } catch { }
  try { Set-Content -LiteralPath $exitFile -Value 'stop' -Force -ErrorAction Stop } catch { }
  Start-Sleep -Milliseconds 600
  try { if ($fixtureProc -and -not $fixtureProc.HasExited) { $fixtureProc.Kill() } } catch { }
  Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $exitFile -Force -ErrorAction SilentlyContinue
}

Write-Output ('sequence-test: ' + $pass + ' passed, ' + $fail + ' failed')
if ($fail -gt 0) { exit 1 }
exit 0
