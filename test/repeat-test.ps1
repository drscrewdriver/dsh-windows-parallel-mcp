# repeat-test.ps1 -- S-03 runtime repeat guard (repeat-blocked) against a real WPF button.
#
# WHAT IS ASSERTED:
#   R1 a named click dispatches once and the fixture's independent counter becomes 1
#   R2 the same click on the same snapshot and turn is refused with repeat-blocked, zero dispatch
#      (the fixture counter stays 1)
#   R3 a new snapshot (new snapId) lets the same button be clicked again (counter 2)
#   R4 allowRepeat:true lets a repeat through, reports repeatForced=true, counter 3
#   R5 a coordinate click (no label/elementName) is not affected by the guard: it still clicks
#      on the same turn and snapshot (counter 4)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')

$pass = 0; $fail = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Read-State([string]$file) {
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  try { return (Get-Content -LiteralPath $file -Raw -ErrorAction Stop | ConvertFrom-Json) } catch { return $null }
}
function Wait-Clicks([string]$file, [int]$want, [int]$timeoutMs = 3000) {
  $deadline = (Get-Date).AddMilliseconds($timeoutMs)
  while ((Get-Date) -lt $deadline) {
    $s = Read-State $file
    if ($s -and [int]$s.clicks -eq $want) { return $s }
    Start-Sleep -Milliseconds 80
  }
  return (Read-State $file)
}

# ---- pure key shape --------------------------------------------------------------------------
$k1 = Get-WpmRepeatKey -TurnKey 'turn-1' -Hwnd '1234' -RuntimeId '42.7' -Action 'click'
Ok 'K: key is turnKey|hwnd|runtimeId|action' ($k1 -eq 'turn-1|1234|42.7|click') $k1
Ok 'K: empty turnKey disables the guard key' ((Get-WpmRepeatKey -TurnKey '' -Hwnd '1' -RuntimeId '9') -eq '')
Ok 'K: empty RuntimeId disables the guard key' ((Get-WpmRepeatKey -TurnKey 't' -Hwnd '1' -RuntimeId '') -eq '')
Ok 'K: the key differs across turnKey, hwnd, runtimeId' ((Get-WpmRepeatKey -TurnKey 't2' -Hwnd '1' -RuntimeId '9') -ne $k1 -and (Get-WpmRepeatKey -TurnKey 'turn-1' -Hwnd '9' -RuntimeId '42.7' -Action 'click') -ne $k1)

# ---- fixture ---------------------------------------------------------------------------------
$tag = [guid]::NewGuid().ToString('N')
$stateFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-repeat-state-' + $tag + '.json')
$exitFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-repeat-stop-' + $tag)
$fixture = Join-Path $PSScriptRoot 'fixtures\repeat-target.ps1'
$proc = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList @(
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', $fixture,
  '-HoldMs', '90000', '-StateFile', $stateFile, '-ExitFile', $exitFile)
$state = $null
for ($i = 0; $i -lt 60 -and $null -eq $state; $i++) { Start-Sleep -Milliseconds 200; $state = Read-State $stateFile }
Ok 'fixture: the WPF repeat target started' ($null -ne $state) ('state=' + [string]$stateFile)
if ($null -eq $state) {
  try { $proc.Kill() } catch { }
  Write-Output ('repeat-test: ' + $pass + ' passed, ' + $fail + ' failed')
  exit 1
}
$hwnd = [string]$state.hwnd
Ok 'fixture: real hwnd and zero clicks' ($hwnd -match '^\d+$' -and [int]$state.clicks -eq 0) ($hwnd + ' clicks=' + [string]$state.clicks)

$base = @{ Hwnd = $hwnd; Action = 'click'; ElementName = 'RepeatSubmit'; Policy = 'full'; RequiredLevel = 2; SettleMs = 120; TakeoverArmMs = 0; HudDoneMs = 0 }
$coordStateFile = ''; $coordExitFile = ''; $coordProc = $null
try {
  # R1: first named click succeeds and is confirmed by the fixture's own counter
  $r1 = Invoke-WpmAction @base -SnapId 'snap-A' -TurnKey 'turn-1'
  $state = Wait-Clicks $stateFile 1
  # The UIA flash may report restore_failed AFTER the Invoke already ran when the session's previous
  # foreground cannot be restored; the fixture's own click counter below is the dispatch oracle.
  Ok 'R1: first named click is dispatched (ok, or restore_failed after the Invoke)' (([string]$r1['refusal'] -eq '') -or ([string]$r1['refusal'] -eq 'restore_failed')) ([string]$r1['refusal'] + ' ' + [string]$r1['reason'] + ' detail=' + [string]$r1['detail'])
  Ok 'R1: the button received exactly one click' ($null -ne $state -and [int]$state.clicks -eq 1) ('clicks=' + [string]$state.clicks)
  Ok 'R1: the click was a UIA pattern dispatch' ([string]$r1['effect'] -eq 'reported-by-pattern') ([string]$r1['effect'] + ' ' + [string]$r1['detail'])
  Ok 'R1: the guard recorded the confirmed click in this turn/snapshot' ($script:WpmRepeat.Count -ge 1) ('records=' + $script:WpmRepeat.Count)

  # R2: the exact same click again, same turnKey + snapId -> repeat-blocked, zero dispatch
  $r2 = Invoke-WpmAction @base -SnapId 'snap-A' -TurnKey 'turn-1'
  Start-Sleep -Milliseconds 350
  $state = Read-State $stateFile
  Ok 'R2: second identical click is refused with repeat-blocked' ([string]$r2['refusal'] -eq 'repeat-blocked' -and $r2['ok'] -eq $false) ([string]$r2['refusal'] + ' ok=' + [string]$r2['ok'])
  Ok 'R2: the reason names the next step (new snapshot or allowRepeat:true)' ([string]$r2['reason'] -match 'take a new snapshot' -and [string]$r2['reason'] -match 'allowRepeat:true') ([string]$r2['reason'])
  Ok 'R2: the button still received only the first click' ($null -ne $state -and [int]$state.clicks -eq 1) ('clicks=' + [string]$state.clicks)

  # R3: a new snapshot has a new snapId and is allowed again
  $r3 = Invoke-WpmAction @base -SnapId 'snap-B' -TurnKey 'turn-1'
  $state = Wait-Clicks $stateFile 2
  Ok 'R3: a new snapshot lets the same button be clicked again' ((([string]$r3['refusal'] -eq '') -or ([string]$r3['refusal'] -eq 'restore_failed')) -and $null -ne $state -and [int]$state.clicks -eq 2) ([string]$r3['refusal'] + ' clicks=' + [string]$state.clicks)
  Ok 'R3: no repeatForced is reported on an ordinary allowed click' ([string]$r3['repeatForced'] -eq '') ([string]$r3['repeatForced'])

  # R4: allowRepeat:true on the same snapshot lets it through and marks the escape hatch
  $r4 = Invoke-WpmAction @base -SnapId 'snap-B' -TurnKey 'turn-1' -AllowRepeat
  $state = Wait-Clicks $stateFile 3
  Ok 'R4: allowRepeat:true lets the repeat dispatch' ((([string]$r4['refusal'] -eq '') -or ([string]$r4['refusal'] -eq 'restore_failed')) -and $null -ne $state -and [int]$state.clicks -eq 3) ([string]$r4['refusal'] + ' clicks=' + [string]$state.clicks)
  Ok 'R4: result marks repeatForced=true' ([string]$r4['repeatForced'] -eq 'true') ([string]$r4['repeatForced'])
  Ok 'R4: detail carries repeatForced=true' ([string]$r4['detail'] -match 'repeatForced=true') ([string]$r4['detail'])

  # R5: coordinate click is NOT part of the guard -- same turn and snapId still dispatches.
  # A classic WinForms button serves the message door, so this arm does not depend on foreground.
  $coordStateFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-repeat-coord-' + $tag + '.json')
  $coordExitFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-repeat-coord-stop-' + $tag)
  $coordFixture = Join-Path $PSScriptRoot 'fixtures\repeat-coord-target.ps1'
  $coordProc = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', $coordFixture,
    '-HoldMs', '90000', '-StateFile', $coordStateFile, '-ExitFile', $coordExitFile)
  $cs = $null
  for ($i = 0; $i -lt 60 -and ($null -eq $cs -or -not $cs.hwnd -or [int]$cs.x -le 0); $i++) { Start-Sleep -Milliseconds 200; $cs = Read-State $coordStateFile }
  Ok 'R5 fixture: the WinForms coordinate target started' ($null -ne $cs -and [string]$cs.hwnd -match '^\d+$' -and [int]$cs.x -gt 0) ('state=' + [string]$coordStateFile)
  $coord = @{ Hwnd = [string]$cs.hwnd; Action = 'click'; X = [int]$cs.x; Y = [int]$cs.y; Policy = 'full'; RequiredLevel = 2; SettleMs = 120; TakeoverArmMs = 0; HudDoneMs = 0; SnapId = 'snap-B'; TurnKey = 'turn-1' }
  $r5 = Invoke-WpmAction @coord
  $cs = Wait-Clicks $coordStateFile 1
  $r5b = Invoke-WpmAction @coord
  $cs = Wait-Clicks $coordStateFile 2
  Ok 'R5: a coordinate click on the same turn and snapId succeeds' ($r5['ok'] -eq $true -and [string]$r5['refusal'] -eq '' -and [string]$r5b['refusal'] -eq '') ('r5=' + [string]$r5['refusal'] + '/' + [string]$r5['reason'] + ' r5b=' + [string]$r5b['refusal'] + '/' + [string]$r5b['reason']) 
  Ok 'R5: coordinate clicks are not blocked as repeats (two presses, counter 2)' ($null -ne $cs -and [int]$cs.clicks -eq 2) ('clicks=' + [string]$cs.clicks)
} finally {
  try { Set-Content -LiteralPath $coordExitFile -Value 'stop' -Force -ErrorAction Stop } catch { }
  Start-Sleep -Milliseconds 400
  try { if ($coordProc -and -not $coordProc.HasExited) { $coordProc.Kill() } } catch { }
  Remove-Item -LiteralPath $coordStateFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $coordExitFile -Force -ErrorAction SilentlyContinue
  try { Set-Content -LiteralPath $exitFile -Value 'stop' -Force -ErrorAction Stop } catch { }
  Start-Sleep -Milliseconds 500
  try { if ($proc -and -not $proc.HasExited) { $proc.Kill() } } catch { }
  Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $exitFile -Force -ErrorAction SilentlyContinue
}
Write-Output ('repeat-test: ' + $pass + ' passed, ' + $fail + ' failed')
if ($fail -gt 0) { exit 1 }
exit 0
