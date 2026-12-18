# repeat-target.ps1 -- S-03 oracle fixture: one WPF button, a click counter written to a state file.
#
# WHY WPF AND A SEPARATE PROCESS: UIA Invoke works on a WPF Button (WinForms surfaces only bare
# Panes on this host), and the button's UI thread must keep pumping while the engine drives it.
# The state file is the independent count a double-dispatch cannot fake.
param(
  [int]$HoldMs = 60000,
  [string]$StateFile = '',
  [string]$ExitFile = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
$w = New-Object System.Windows.Window
$w.Title = 'wpm-repeat-target'
$w.Width = 360; $w.Height = 200
$w.WindowStartupLocation = 'Manual'
$w.Left = 180; $w.Top = 180
$btn = New-Object System.Windows.Controls.Button
$btn.Name = 'repeatButton'
$btn.Content = 'Submit'
[System.Windows.Automation.AutomationProperties]::SetName($btn, 'RepeatSubmit')
$btn.Width = 160; $btn.Height = 44
$script:clicks = 0
$btn.Add_Click({ $script:clicks++; Write-State })
$w.Content = $btn
$w.Show()
$helper = New-Object System.Windows.Interop.WindowInteropHelper($w)
$hwnd = [string]$helper.Handle
function Write-State {
  if (-not $StateFile) { return }
  $st = [ordered]@{ hwnd = $hwnd; clicks = [int]$script:clicks; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
  try { Set-Content -LiteralPath $StateFile -Value ($st | ConvertTo-Json -Compress) -Force -ErrorAction Stop } catch { }
}
Write-State
$started = Get-Date
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(100)
$timer.Add_Tick({
  Write-State
  if ($ExitFile -and (Test-Path -LiteralPath $ExitFile)) { $w.Close(); return }
  if (((Get-Date) - $started).TotalMilliseconds -gt $HoldMs) { $w.Close() }
})
$timer.Start()
[System.Windows.Threading.Dispatcher]::Run()
