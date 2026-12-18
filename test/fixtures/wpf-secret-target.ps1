# wpf-secret-target.ps1 -- the S-01 oracle: a WPF password field in its own process.
#
# WHY A SEPARATE PROCESS. The driving test has to call the engine while the fixture's UI thread keeps
# pumping; running both on one STA thread deadlocks at the first action. This process owns the window,
# runs the dispatcher, and writes only a length + SHA-256 of the live .NET Password value, never the
# value itself -- the same "lengths only" rule the audit log follows.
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
$w.Title = 'wpm-secret-target'
$w.Width = 440; $w.Height = 220
$w.WindowStartupLocation = 'Manual'
$w.Left = 160; $w.Top = 160
$stack = New-Object System.Windows.Controls.StackPanel
$pb = New-Object System.Windows.Controls.PasswordBox
$pb.Name = 'pwBox'
[System.Windows.Automation.AutomationProperties]::SetName($pb, 'Password field')
$tb = New-Object System.Windows.Controls.TextBox
$tb.Name = 'plainBox'
$tb.Text = 'hello'
[System.Windows.Automation.AutomationProperties]::SetName($tb, 'Plain field')
[void]$stack.Children.Add($pb)
[void]$stack.Children.Add($tb)
$w.Content = $stack
$w.Show()
$helper = New-Object System.Windows.Interop.WindowInteropHelper($w)
$hwnd = [string]$helper.Handle

$started = Get-Date
$sha = [System.Security.Cryptography.SHA256]::Create()
function Get-Hash([string]$text) {
  if (-not $text) { return '' }
  return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace('-', '')
}
function Write-State {
  if (-not $StateFile) { return }
  $state = [ordered]@{
    hwnd = $hwnd
    passwordLen = $pb.Password.Length
    passwordHash = Get-Hash $pb.Password
    plain = $tb.Text
    at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  }
  try { Set-Content -LiteralPath $StateFile -Value ($state | ConvertTo-Json -Compress) -Force -ErrorAction Stop } catch { }
}
Write-State

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(150)
$timer.Add_Tick({
  Write-State
  if ($ExitFile -and (Test-Path -LiteralPath $ExitFile)) { $w.Close(); return }
  if (((Get-Date) - $started).TotalMilliseconds -gt $HoldMs) { $w.Close() }
})
$timer.Start()
[System.Windows.Threading.Dispatcher]::Run()