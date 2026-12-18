# repeat-coord-target.ps1 -- S-03 oracle for the coordinate-click arm: one classic WinForms button.
# A coordinate click has no label/elementName, so the runtime repeat guard must not apply. The
# fixture writes its independent click count and button screen center to a state file.
param(
  [int]$HoldMs = 60000,
  [string]$StateFile = '',
  [string]$ExitFile = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class WinShowRepeat{[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int cmd);}'
$form = New-Object System.Windows.Forms.Form
$form.Text = 'wpm-repeat-coord'
$form.Size = New-Object System.Drawing.Size(360, 220)
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(220, 220)
$form.Topmost = $true
$btn = New-Object System.Windows.Forms.Button
$btn.Text = 'RepeatCoord'
$btn.Location = New-Object System.Drawing.Point(40, 40)
$btn.Size = New-Object System.Drawing.Size(160, 44)
$script:clicks = 0
$script:hwnd = ''
$script:bx = 0; $script:by = 0
function Write-State {
  if (-not $StateFile) { return }
  $st = [ordered]@{ hwnd = [string]$script:hwnd; clicks = [int]$script:clicks; x = [int]$script:bx; y = [int]$script:by; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
  try { Set-Content -LiteralPath $StateFile -Value ($st | ConvertTo-Json -Compress) -Force -ErrorAction Stop } catch { }
}
$btn.Add_Click({ $script:clicks++; Write-State })
$form.Controls.Add($btn)
$form.Add_Shown({
  try { [void][WinShowRepeat]::ShowWindow($form.Handle, 8) } catch { }
  $script:hwnd = [string]$form.Handle
  $p = $btn.PointToScreen((New-Object System.Drawing.Point([int]($btn.Width / 2), [int]($btn.Height / 2))))
  $script:bx = [int]$p.X; $script:by = [int]$p.Y
  Write-State
})
$started = Get-Date
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 100
$timer.Add_Tick({
  Write-State
  if ($ExitFile -and (Test-Path -LiteralPath $ExitFile)) { $form.Close(); return }
  if (((Get-Date) - $started).TotalMilliseconds -gt $HoldMs) { $form.Close() }
})
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
