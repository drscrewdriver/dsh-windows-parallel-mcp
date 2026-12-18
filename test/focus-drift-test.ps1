# focus-drift-test.ps1 -- S-02: a synthetic key must not land in a sibling control that stole focus.
#
# THE SCENARIO IS THE ONE PR #2's REVIEW REPRODUCED: a window holds two ordinary edit controls; focus
# moves from the first to the second between arming and send; an unguarded injection types into the
# second. The guard compares the focus hwnd captured BEFORE the HUD/raise with the one at send time and
# refuses with keyinject_unavailable.
#
# THE FOCUS MOVE IS REAL, not a mocked flag: a background thread sends one Tab to the foreground form
# while the engine is parked in its arming window (TakeoverArmMs). SendKeys writes the same OS input
# queue a person would, so the engine's own focus reading sees a genuine change.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')
. (Join-Path $root 'src/engine/input-inject.ps1')
foreach ($sw in 'Switch.UseLegacyAccessibilityFeatures', 'Switch.UseLegacyAccessibilityFeatures.2', 'Switch.UseLegacyAccessibilityFeatures.3', 'Switch.System.Windows.Forms.UseLegacyAccessibilityFeatures', 'Switch.System.Windows.Forms.UseLegacyAccessibilityFeatures.2', 'Switch.System.Windows.Forms.UseLegacyAccessibilityFeatures.3') {
  try { [AppContext]::SetSwitch($sw, $false) } catch { }
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$pass = 0; $fail = 0; $skips = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Skip([string]$name, [string]$why) { $script:skips++; Write-Output ('  SKIP  ' + $name + ' :: ' + $why) }

$form = New-Object System.Windows.Forms.Form
$form.Text = 'wpm-focus-drift-test'
$form.Width = 460; $form.Height = 240
$form.StartPosition = 'Manual'
$form.Left = 140; $form.Top = 140
$tb1 = New-Object System.Windows.Forms.TextBox
$tb1.Name = 'firstBox'
$tb1.TabIndex = 0
$tb1.Left = 20; $tb1.Top = 20; $tb1.Width = 400
$tb2 = New-Object System.Windows.Forms.TextBox
$tb2.Name = 'secondBox'
$tb2.TabIndex = 1
$tb2.Left = 20; $tb2.Top = 70; $tb2.Width = 400
[void]$form.Controls.Add($tb1)
[void]$form.Controls.Add($tb2)
$form.Show()
[System.Windows.Forms.Application]::DoEvents()
Start-Sleep -Milliseconds 300
$null = [WpmWin]::RestoreForeground([IntPtr]$form.Handle)
Start-Sleep -Milliseconds 200
$tb1.Focus()
[System.Windows.Forms.Application]::DoEvents()
Start-Sleep -Milliseconds 100

$hwnd = [string]$form.Handle
$fg = Test-WpmTargetForeground -Hwnd $hwnd
if (-not $fg.ok) {
  Skip 'focus drift' ('the test could not make its own form the foreground (foreground=' + [string]$fg.foreground + ')')
  $form.Close()
  Write-Output ('RESULT: pass=' + $pass + ' fail=' + $fail + ' skip=' + $skips)
  exit 0
}

# ---- the drift arm: one real Tab during the arming window -----------------------------------
$tab = [System.Threading.Thread]::new([System.Threading.ThreadStart] {
  Start-Sleep -Milliseconds 700
  try { [System.Windows.Forms.SendKeys]::SendWait('{TAB}') } catch { }
})
$tab.IsBackground = $true
$tab.Start()
$r = Invoke-WpmAction -Hwnd $hwnd -Action 'key' -KeyName 'A' -Takeover -KeyInject -TakeoverMaxMs 5000 `
  -TakeoverArmMs 1500 -Policy 'full' -RequiredLevel 1
$tab.Join(2000)
[System.Windows.Forms.Application]::DoEvents()
Ok 'drift: the call was refused' ($r['refusal'] -eq 'keyinject_unavailable') ([string]$r['refusal'] + ' ' + [string]$r['reason'])
Ok 'drift: the reason names both focus hwnds' (([string]$r['reason'] -match 'focus moved') -and ([string]$r['reason'] -match '\[')) ([string]$r['reason'])
Ok 'drift: neither edit received a character' (($tb1.Text -eq '') -and ($tb2.Text -eq '')) ('first="' + $tb1.Text + '" second="' + $tb2.Text + '"')

# ---- the normal arm: no Tab, focus stable ---------------------------------------------------
$tb1.Focus()
[System.Windows.Forms.Application]::DoEvents()
Start-Sleep -Milliseconds 100
$n = Invoke-WpmAction -Hwnd $hwnd -Action 'key' -KeyName 'B' -Takeover -KeyInject -TakeoverMaxMs 5000 `
  -TakeoverArmMs 300 -Policy 'full' -RequiredLevel 1
[System.Windows.Forms.Application]::DoEvents()
Start-Sleep -Milliseconds 150
Ok 'normal: the key is accepted' ($n['ok'] -eq $true) ([string]$n['refusal'] + ' ' + [string]$n['reason'])
Ok 'normal: the first edit received it' ($tb1.Text -eq 'b') ('first="' + $tb1.Text + '"')
Ok 'normal: the result reports focusMoved=false|unknown' ([string]$n['detail'] -match 'focusMoved=(false|unknown)') ([string]$n['detail'])

$form.Close()
Write-Output ('RESULT: pass=' + $pass + ' fail=' + $fail + ' skip=' + $skips)
if ($fail -gt 0) { exit 1 }
exit 0