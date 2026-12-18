# secret-mask-test.ps1 -- S-01: a password field's value must never enter a result.
#
# THE FIXTURE IS WPF ON PURPOSE. WinForms' UIA provider on this host surfaces every control as a
# bare Pane with no patterns (measured 2026-12-18, both MSAA and native EDIT children), so a WinForms
# fixture would test the instrument, not the mask. WPF's PasswordBox is a real UIA Edit with
# IsPassword=True and a working ValuePattern, which is exactly the shape S-01 has to handle.
#
# THE FIXTURE RUNS IN ITS OWN PROCESS (test/fixtures/wpf-secret-target.ps1): the driver must call the
# engine while the UI thread keeps pumping, and one STA thread for both deadlocks at the first action.
# The fixture writes only length + SHA-256 of the live password, never the text.
#
# WHAT IS ASSERTED:
#   P1  a password element is recognised by IsPassword (and by name/automationId patterns)
#   P2  `get value` on a password returns null + masked, and never the text
#   P3  `type` replace writes the value, reports readback=masked, and never upgrades to readback-verified
#   P4  `type` append is refused with invalid_argument and dispatches nothing
#   P5  a plain field still reads and verifies exactly as before
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')

$pass = 0; $fail = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Get-Hash([string]$text) {
  if (-not $text) { return '' }
  return [BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace('-', '')
}
function Read-State([string]$file) {
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  try { return (Get-Content -LiteralPath $file -Raw -ErrorAction Stop | ConvertFrom-Json) } catch { return $null }
}

# ---- P1: the predicate, including the name/automationId fallbacks ---------------------------
$fakePwd = [pscustomobject]@{ Current = [pscustomobject]@{ IsPassword = $true; Name = ''; AutomationId = '' } }
$fakeName = [pscustomobject]@{ Current = [pscustomobject]@{ IsPassword = $false; Name = 'Account password'; AutomationId = '' } }
$fakeAid = [pscustomobject]@{ Current = [pscustomobject]@{ IsPassword = $false; Name = ''; AutomationId = 'passwdBox' } }
$fakePlain = [pscustomobject]@{ Current = [pscustomobject]@{ IsPassword = $false; Name = 'Owner'; AutomationId = 'ownerBox' } }
Ok 'P1: IsPassword is recognised' (Test-WpmSecretControl $fakePwd)
Ok 'P1: name pattern is recognised' (Test-WpmSecretControl $fakeName)
Ok 'P1: automationId pattern is recognised' (Test-WpmSecretControl $fakeAid)
Ok 'P1: an ordinary field is not masked' (-not (Test-WpmSecretControl $fakePlain))
Ok 'P1: null element is not masked' (-not (Test-WpmSecretControl $null))

# ---- the separate-process WPF fixture -------------------------------------------------------
$tag = [guid]::NewGuid().ToString('N')
$stateFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-secret-state-' + $tag + '.json')
$exitFile = Join-Path ([IO.Path]::GetTempPath()) ('wpm-secret-stop-' + $tag)
$fixture = Join-Path $PSScriptRoot 'fixtures\wpf-secret-target.ps1'
$proc = Start-Process powershell.exe -PassThru -WindowStyle Hidden -ArgumentList @(
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', $fixture,
  '-HoldMs', '90000', '-StateFile', $stateFile, '-ExitFile', $exitFile)

$state = $null
for ($i = 0; $i -lt 50 -and $null -eq $state; $i++) { Start-Sleep -Milliseconds 200; $state = Read-State $stateFile }
Ok 'fixture: the WPF target started' ($null -ne $state) ('state=' + [string]$stateFile)
if ($null -eq $state) {
  try { $proc.Kill() } catch { }
  Write-Output ('RESULT: pass=' + $pass + ' fail=' + $fail)
  exit 1
}
$hwnd = [string]$state.hwnd
Ok 'fixture: the target exposes a real hwnd' ($hwnd -match '^\d+$') $hwnd

# ---- P2: get value --------------------------------------------------------------------------
$got = Get-WpmElementProperty -Hwnd ([IntPtr][int64]$hwnd) -ElementName 'Password field' -Property 'value'
Ok 'P2: get value reports ok' ($got['ok'] -eq $true) ([string]$got['reason'])
Ok 'P2: get value is null' ($null -eq $got['value']) ([string]$got['value'])
Ok 'P2: get value is marked masked' ($got['masked'] -eq $true) ([string]$got['masked'])
$plainGot = Get-WpmElementProperty -Hwnd ([IntPtr][int64]$hwnd) -ElementName 'Plain field' -Property 'value'
Ok 'P2: a plain field still reads its value' ($plainGot['ok'] -eq $true -and $plainGot['value'] -eq 'hello' -and -not $plainGot['masked']) ([string]$plainGot['value'])

# ---- P3: type replace -----------------------------------------------------------------------
$before = 'Secret123'
$r = Invoke-WpmAction -Hwnd $hwnd -Action 'type' -ElementName 'Password field' -Text $before -Replace -SettleMs 100 -Policy 'full' -RequiredLevel 2
Start-Sleep -Milliseconds 500
$state = Read-State $stateFile
  # On a session whose foreground window cannot be restored after the UIA flash the engine reports
  # restore_failed AFTER the write already ran; the app-side hash below is the dispatch oracle.
  Ok 'P3: replace dispatched (ok, or restore_failed after the write)' (([string]$r['refusal'] -eq '') -or ([string]$r['refusal'] -eq 'restore_failed')) ([string]$r['refusal'] + ' ' + [string]$r['reason'])
Ok 'P3: the app received the exact value' ($state -and [int]$state.passwordLen -eq $before.Length -and [string]$state.passwordHash -eq (Get-Hash $before)) ('len=' + [string]$state.passwordLen)
Ok 'P3: detail says readback=masked' ([string]$r['detail'] -match 'readback=masked') ([string]$r['detail'])
Ok 'P3: detail does not carry the secret' (-not ([string]$r['detail'] -match [regex]::Escape($before))) ([string]$r['detail'])
Ok 'P3: effect is never readback-verified' ($r['effect'] -ne 'readback-verified') ([string]$r['effect'])

# ---- P4: append is refused before dispatch --------------------------------------------------
$append = Invoke-WpmAction -Hwnd $hwnd -Action 'type' -ElementName 'Password field' -Text 'x' -SettleMs 100 -Policy 'full' -RequiredLevel 2
Start-Sleep -Milliseconds 500
$stateAfter = Read-State $stateFile
Ok 'P4: append is invalid_argument' ($append['refusal'] -eq 'invalid_argument') ([string]$append['refusal'] + ' ' + [string]$append['reason'])
Ok 'P4: append changed nothing' ($stateAfter -and [string]$stateAfter.passwordHash -eq [string]$state.passwordHash) ('len=' + [string]$stateAfter.passwordLen)
Ok 'P4: append result does not carry the secret' (-not ([string]$append['detail'] -match [regex]::Escape($before)))

# ---- P5: a plain field still verifies -------------------------------------------------------
$p = Invoke-WpmAction -Hwnd $hwnd -Action 'type' -ElementName 'Plain field' -Text 'world' -Replace -SettleMs 100 -Policy 'full' -RequiredLevel 2
Start-Sleep -Milliseconds 500
$statePlain = Read-State $stateFile
  Ok 'P5: plain replace dispatched' (([string]$p['refusal'] -eq '') -or ([string]$p['refusal'] -eq 'restore_failed')) ([string]$p['refusal'] + ' ' + [string]$p['reason'])
Ok 'P5: plain readback is verified' ($p['effect'] -eq 'readback-verified') ([string]$p['effect'] + ' ' + [string]$p['detail'])
Ok 'P5: plain app value is exact' ($statePlain -and [string]$statePlain.plain -eq 'world') ([string]$statePlain.plain)

# ---- teardown -------------------------------------------------------------------------------
try { Set-Content -LiteralPath $exitFile -Value 'stop' -Force -ErrorAction Stop } catch { }
Start-Sleep -Milliseconds 500
try { if (-not $proc.HasExited) { $proc.Kill() } } catch { }
Remove-Item -LiteralPath $stateFile, $exitFile -Force -ErrorAction SilentlyContinue
Write-Output ('RESULT: pass=' + $pass + ' fail=' + $fail)
if ($fail -gt 0) { exit 1 }
exit 0
