# probe-read-transient.ps1 -- S-05 first-measure probe: does a read-only UIA probe fail transiently?
#
# 3 targets x 50 iterations. Each iteration takes one snapshot and one get (get uses the label from
# that snapshot). For every exception-like outcome the probe retries THE SAME read once and records
# whether the retry succeeded on a non-empty tree. Empty-tree outcomes are counted separately and
# never retried by the probe (matching the product rule). Writes nothing to any target.
param(
  [int]$Iterations = 50,
  [string]$ChromiumTitlePart = 'uTools',
  [string]$OutFile = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')

function Find-WindowByTitle([string]$part) {
  foreach ($w in @(Get-WpmWindowList)) { if ([string]$w.title -like ('*' + $part + '*')) { return [string]$w.hwnd } }
  return ''
}
function Wait-WindowByTitle([string]$part, [int]$timeoutMs = 15000) {
  $deadline = (Get-Date).AddMilliseconds($timeoutMs)
  while ((Get-Date) -lt $deadline) { $h = Find-WindowByTitle $part; if ($h) { return $h }; Start-Sleep -Milliseconds 200 }
  return ''
}

$tag = [guid]::NewGuid().ToString('N')
$procs = @(); $stops = @()
function Start-Fixture([string]$script, [string[]]$extra) {
  $stop = Join-Path ([IO.Path]::GetTempPath()) ('wpm-probe-stop-' + [guid]::NewGuid().ToString('N'))
  $args = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', (Join-Path $root $script), '-HoldMs', '180000', '-ExitFile', $stop) + $extra
  $p = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList $args
  $script:procs += $p; $script:stops += $stop
  return $p
}

$targets = @()
try {
  Start-Fixture 'scripts\winforms-target.ps1' @('-Title', 'WpmTransientWinForms') | Out-Null
  $hWf = Wait-WindowByTitle 'WpmTransientWinForms'
  if ($hWf) { $targets += @{ name = 'WinForms'; hwnd = $hWf; kind = 'classic' } }
  Start-Fixture 'scripts\wpf-target.ps1' @() | Out-Null
  $hWpf = Wait-WindowByTitle 'WpmWpfTarget'
  if ($hWpf) { $targets += @{ name = 'WPF'; hwnd = $hWpf; kind = 'uia' } }
  $hChr = Find-WindowByTitle $ChromiumTitlePart
  if (-not $hChr) {
    $cand = @(Get-WpmWindowList) | Where-Object { [string]$_.cls -like 'Chrome_WidgetWin*' } | Select-Object -First 1
    if ($cand) { $hChr = [string]$cand.hwnd }
  }
  if ($hChr) { $targets += @{ name = 'Chromium'; hwnd = $hChr; kind = 'chromium' } }

  $results = @()
  foreach ($t in $targets) {
    $stats = [ordered]@{
      target = $t.name; hwnd = $t.hwnd; iterations = $Iterations
      snapshotAttempts = 0; snapshotExceptions = 0; snapshotEmptyTree = 0; snapshotOtherRefusals = 0; snapshotOk = 0
      snapshotRetries = 0; snapshotRetrySuccess = 0; snapshotRetryNonEmptySuccess = 0
      getAttempts = 0; getExceptions = 0; getOtherRefusals = 0; getOk = 0
      getRetries = 0; getRetrySuccess = 0; getRetryNonEmptySuccess = 0
      exceptionMessages = @(); samples = @()
    }
    $lastSnapId = ''; $lastLabel = 0
    for ($i = 0; $i -lt $Iterations; $i++) {
      # ---- snapshot read ----
      $stats.snapshotAttempts++
      $s = $null
      try { $s = Invoke-WpmAction -Hwnd ([string]$t.hwnd) -Action snapshot -MaxElements 120 -InteractableOnly $true -RequiredLevel 4 -Policy 'readonly' } catch { $s = @{ refusal = 'uia_probe_failed'; reason = $_.Exception.Message } }
      $scode = [string]$s['refusal']
      $sisExc = ($scode -in @('uia_probe_failed', 'action_failed')) -or ([string]$s['reason'] -match '(?i)exception|threw|COMException|ElementNotAvailable|RPC_E|UIA_E')
      if ($sisExc) {
        $stats.snapshotExceptions++
        $msg = ($scode + ': ' + [string]$s['reason'])
        if ($stats.exceptionMessages.Count -lt 10) { $stats.exceptionMessages += @{ op = 'snapshot'; at = $i; message = $msg } }
        $stats.snapshotRetries++
        Start-Sleep -Milliseconds 80
        $s2 = $null
        try { $s2 = Invoke-WpmAction -Hwnd ([string]$t.hwnd) -Action snapshot -MaxElements 120 -InteractableOnly $true -RequiredLevel 4 -Policy 'readonly' } catch { $s2 = @{ refusal = 'uia_probe_failed'; reason = $_.Exception.Message } }
        $s2ok = ([string]$s2['refusal'] -eq '') -and ($s2['ok'] -eq $true) -and ([int]$s2['count'] -gt 0)
        if ($s2ok) { $stats.snapshotRetrySuccess++; $stats.snapshotRetryNonEmptySuccess++; if ($stats.samples.Count -lt 5) { $stats.samples += @{ op = 'snapshot'; at = $i; first = $msg; retry = 'ok count=' + [int]$s2['count'] } }; $s = $s2; $scode = '' }
      } elseif ($scode -eq 'uia_tree_empty' -or ($scode -eq '' -and [int]$s['count'] -eq 0)) {
        $stats.snapshotEmptyTree++
      } elseif ($scode -ne '') {
        $stats.snapshotOtherRefusals++
        if ($stats.exceptionMessages.Count -lt 10) { $stats.exceptionMessages += @{ op = 'snapshot-other'; at = $i; message = ($scode + ': ' + [string]$s['reason']) } }
      } else {
        $stats.snapshotOk++
      }
      if ($scode -eq '' -and $s['ok'] -eq $true -and [int]$s['count'] -gt 0 -and $s['elements']) {
        $lastSnapId = [string]$s['snapId']; $lastLabel = [int]$s['elements'][0].label
      }
      # ---- get read (label from the latest non-empty snapshot) ----
      if ($lastLabel -gt 0 -and $lastSnapId) {
        $stats.getAttempts++
        $g = $null
        try { $g = Get-WpmElementProperty -Hwnd ([IntPtr][int64]$t.hwnd) -Label $lastLabel -SnapId $lastSnapId -Property 'value' } catch { $g = @{ ok = $false; code = 'uia_probe_failed'; reason = $_.Exception.Message } }
        $gcode = if ($g['ok'] -eq $true) { '' } else { [string]$g['code'] }
        $gisExc = ($gcode -in @('uia_probe_failed', 'action_failed'))
        if ($gisExc) {
          $stats.getExceptions++
          $msg = ($gcode + ': ' + [string]$g['reason'])
          if ($stats.exceptionMessages.Count -lt 10) { $stats.exceptionMessages += @{ op = 'get'; at = $i; message = $msg } }
          $stats.getRetries++
          Start-Sleep -Milliseconds 80
          $g2 = $null
          try { $g2 = Get-WpmElementProperty -Hwnd ([IntPtr][int64]$t.hwnd) -Label $lastLabel -SnapId $lastSnapId -Property 'value' } catch { $g2 = @{ ok = $false; code = 'uia_probe_failed'; reason = $_.Exception.Message } }
          if ($g2['ok'] -eq $true) { $stats.getRetrySuccess++; $stats.getRetryNonEmptySuccess++; if ($stats.samples.Count -lt 5) { $stats.samples += @{ op = 'get'; at = $i; first = $msg; retry = 'ok' } } }
        } elseif ($gcode -ne '') { $stats.getOtherRefusals++ } else { $stats.getOk++ }
      }
    }
    $results += $stats
    Write-Output ('TARGET ' + $stats.target + ' hwnd=' + $stats.hwnd + ' iterations=' + $stats.iterations)
    Write-Output ('  snapshot: attempts=' + $stats.snapshotAttempts + ' ok=' + $stats.snapshotOk + ' exceptions=' + $stats.snapshotExceptions + ' emptyTree=' + $stats.snapshotEmptyTree + ' otherRefusals=' + $stats.snapshotOtherRefusals + ' retries=' + $stats.snapshotRetries + ' retrySuccess=' + $stats.snapshotRetrySuccess + ' retryNonEmptySuccess=' + $stats.snapshotRetryNonEmptySuccess)
    Write-Output ('  get:      attempts=' + $stats.getAttempts + ' ok=' + $stats.getOk + ' exceptions=' + $stats.getExceptions + ' otherRefusals=' + $stats.getOtherRefusals + ' retries=' + $stats.getRetries + ' retrySuccess=' + $stats.getRetrySuccess + ' retryNonEmptySuccess=' + $stats.getRetryNonEmptySuccess)
    foreach ($m in $stats.exceptionMessages) { Write-Output ('  EXC[' + $m.op + '@' + $m.at + '] ' + $m.message) }
    foreach ($sm in $stats.samples) { Write-Output ('  SAMPLE[' + $sm.op + '@' + $sm.at + '] first=' + $sm.first + ' retry=' + $sm.retry) }
  }
  $summary = [ordered]@{ at = (Get-Date).ToString('o'); iterations = $Iterations; targetsAttempted = $targets.Count; targets = $results; measuredTransientNonEmpty = [bool](@($results | Where-Object { $_.snapshotRetryNonEmptySuccess -gt 0 -or $_.getRetryNonEmptySuccess -gt 0 }).Count -gt 0) }
  if ($OutFile) { try { $summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutFile -Encoding UTF8 -Force } catch { } }
  Write-Output ('PROBE_SUMMARY targets=' + $targets.Count + ' transientNonEmpty=' + $summary.measuredTransientNonEmpty)
  if ($targets.Count -eq 0) { exit 1 }
} finally {
  foreach ($st in $stops) { try { Set-Content -LiteralPath $st -Value 'stop' -Force -ErrorAction Stop } catch { } }
  Start-Sleep -Milliseconds 500
  foreach ($p in $procs) { try { if ($p -and -not $p.HasExited) { $p.Kill() } } catch { } }
  foreach ($st in $stops) { Remove-Item -LiteralPath $st -Force -ErrorAction SilentlyContinue }
}
