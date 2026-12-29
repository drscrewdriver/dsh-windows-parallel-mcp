# display-surface-test.ps1 -- pure display-surface verdicts and the no-display-surface error classifier.
#
# The environment-only branch (a disconnected RDP session or a non-interactive window station) cannot
# be produced on an ordinary machine, so the mapping and the error classifier are tested directly.
# test/worker-smoke.mjs drives the live refusal through the WPM_FORCE_NO_SURFACE=1 test hook.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')

$pass = 0; $fail = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}

$a = Get-WpmDisplaySurfaceVerdict -SessionId 3 -SessionState 'Active' -WindowStation 'WinSta0'
Ok 'V1 active interactive session has a display surface' ($a.available -eq $true) ([string]$a.reason)
$c = Get-WpmDisplaySurfaceVerdict -SessionId 3 -SessionState 'Connected' -WindowStation 'WinSta0'
Ok 'V2 connected session counts as usable' ($c.available -eq $true) ([string]$c.reason)
$d = Get-WpmDisplaySurfaceVerdict -SessionId 3 -SessionState 'Disconnected' -WindowStation 'WinSta0'
Ok 'V3 disconnected session is unavailable' ($d.available -eq $false -and [string]$d.reason -match 'Disconnected') ([string]$d.reason)
$w = Get-WpmDisplaySurfaceVerdict -SessionId 0 -SessionState 'Active' -WindowStation 'Service-0x0'
Ok 'V4 non-interactive window station is unavailable' ($w.available -eq $false -and [string]$w.reason -match 'WinSta0') ([string]$w.reason)
$u = Get-WpmDisplaySurfaceVerdict -SessionId 3 -SessionState 'Unknown' -WindowStation 'WinSta0'
Ok 'V5 an unknown non-empty state is unavailable, not guessed' ($u.available -eq $false) ([string]$u.reason)
$n = Get-WpmDisplaySurfaceVerdict -SessionId 3 -SessionState '' -WindowStation 'WinSta0'
Ok 'V6 unknown probe answers stay usable (the capture itself decides)' ($n.available -eq $true) ([string]$n.reason)

Ok 'N1 win32 ERROR_INVALID_HANDLE (6) is classified as no surface' (Test-WpmNoSurfaceError -Native 6)
Ok 'N2 HRESULT 0x80070006 is classified as no surface' (Test-WpmNoSurfaceError -HResult ([int64]0x80070006))
Ok 'N3 localized prose is only a secondary signal' (Test-WpmNoSurfaceError -Text 'The handle is invalid.')
Ok 'N4 an unrelated error is not classified as no surface' (-not (Test-WpmNoSurfaceError -HResult ([int64]0x80004005) -Native 5 -Text 'Access is denied'))

$saved = $env:WPM_FORCE_NO_SURFACE
try {
  $env:WPM_FORCE_NO_SURFACE = '1'
  $forced = Get-WpmDisplaySurfaceInfo
  Ok 'H1 the test hook forces an unavailable surface with session facts' ($forced.available -eq $false -and $forced.sessionState -eq 'Simulated' -and $forced.windowStation -eq 'Simulated') ([string]$forced.sessionState)
} finally {
  if ($null -eq $saved) { Remove-Item Env:WPM_FORCE_NO_SURFACE -ErrorAction SilentlyContinue } else { $env:WPM_FORCE_NO_SURFACE = $saved }
}

Write-Output ('display-surface-test: ' + $pass + ' passed, ' + $fail + ' failed')
if ($fail -gt 0) { exit 1 }
