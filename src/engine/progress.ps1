# progress.ps1 -- the task-level progress surface (0.30.0-rc.2). OFF by default.
#
# WHY THIS IS A SEPARATE FILE FROM hud.ps1. The HUD is a SAFETY surface: it exists because a takeover
# costs the owner their pointer, so it must be up whenever an action runs and must never be a setting.
# This window is the opposite -- a convenience that says which step of a longer task is running. Putting
# the two in one file would mean one lifecycle, one setting, and one reason for a bug to be ambiguous.
# They share the ARCHITECTURE (STA runspace + WPF + a DispatcherTimer that only reads and writes
# [WpmCtl] fields -- overlay.ps1:163-176 measured why a cross-thread Dispatcher.Invoke is unusable
# here), not the code.
#
# COST WHEN OFF IS ZERO, AND THAT IS ASSERTED RATHER THAN PROMISED. Nothing in this file runs unless a
# caller asks: no runspace, no thread, no window, and `status` does not carry the progress fields at all.
# A switch whose off still starts a thread is the failure test/progress-test.ps1 is written against.
#
# THE CORNER LABEL IS EARNED. The window carries a capture-excluded marker, and the only honest way to
# show it is to apply WDA_EXCLUDEFROMCAPTURE, READ THE WINDOW BACK, and reveal the label only when the
# readback says 17. A label drawn because we called the API is a claim, not a fact -- this repository
# has already shipped that bug once (the whole 0.32.0 line exists because of it).

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}


# ---- 0.30.0-rc.3: the card's WORDS come from the same ten tables the HUD uses -------------------
# Dot-sourced here rather than by the caller, for the same reason hud.ps1 does it: the resolution has to
# happen in the scope that CREATES the runspace (the pump cannot call a function defined out here), and
# a card that invented its own vocabulary would be an eleventh place to translate.
. (Join-Path $PSScriptRoot 'strings.ps1')

function Get-WpmProgressShape {
  <#
    The HUMAN name of the action, derived from the action NAME and nothing else.

    THE WHOLE POINT IS WHAT IT DOES NOT LOOK AT. A subtitle built from the call's arguments would put the
    owner's typed text, a URL, a selector or a coordinate pair on a surface that sits on top of everything
    and is excluded from the model's own screenshots -- i.e. in front of the owner's eyes and invisible to
    the agent that wrote it. So the mapping is a fixed table over the action name; an unknown action gets
    the generic word rather than its own name echoed back.
  #>
  param([string]$Action)
  $key = switch ([string]$Action) {
    'snapshot' { 'shapeRead' }
    'screenshot' { 'shapeRead' }
    'preview' { 'shapeRead' }
    'windows' { 'shapeRead' }
    'status' { 'shapeRead' }
    'get' { 'shapeRead' }
    'click' { 'shapeWrite' }
    'type' { 'shapeWrite' }
    'key' { 'shapeWrite' }
    'focus' { 'shapeWrite' }
    'window' { 'shapeWrite' }
    'scroll' { 'shapeWrite' }
    'hover' { 'shapeWrite' }
    'drag' { 'shapeWrite' }
    'mouse' { 'shapeWrite' }
    'sequence' { 'shapeWrite' }
    'launch' { 'shapeWrite' }
    'takeover' { 'shapeTakeover' }
    default { 'actionOther' }
  }
  return [string]$key
}

function Get-WpmProgressLines {
  <#
    The three lines the card shows, composed from the word table. A PURE function: no window, no clock,
    no [WpmCtl] -- so the arms that assert "no user text reaches the card" can call it directly instead
    of scraping a screenshot.

    -Step is the turn's step number, -ElapsedMs the accumulated time, -InjectedChars the characters typed,
    -Done switches the last line from the running body to the returned line.
  #>
  param(
    [hashtable]$Words,
    [string]$Action = '',
    [int]$Step = 1,
    [int]$ElapsedMs = 0,
    [int]$InjectedChars = 0,
    [switch]$Done
  )
  $w = { param($k) if ($Words -and $Words.ContainsKey($k)) { [string]$Words[$k] } else { [string]$k } }
  $secs = [Math]::Round(([double]$ElapsedMs / 1000.0), 1).ToString([System.Globalization.CultureInfo]::InvariantCulture)
  $state = if ($Done) { (& $w 'stateReturned') } else { (& $w 'stateRunning') }
  $shape = & $w (Get-WpmProgressShape -Action $Action)
  $title = ((& $w 'progressTitle') -f $Step.ToString(), $state)
  $body = ((& $w 'progressBody') -f $Step.ToString(), $secs, $InjectedChars.ToString())
  if ($Done) { $body = ((& $w 'progressDoneLine') -f $secs) }
  return @{ title = $title; subtitle = $shape; body = $body; state = $state; shape = $shape }
}
if (-not (Get-Variable -Name WpmProgressRunspace -Scope Script -ErrorAction SilentlyContinue)) {
  $script:WpmProgressRunspace = $null
  $script:WpmProgressPowerShell = $null
  $script:WpmProgressHandle = $null
}

$script:WpmProgressBody = @'
param([int]$Width, [int]$Height)
try {
  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase

  $win = [System.Windows.Window]::new()
  $win.Title = 'WpmProgress'
  $win.WindowStyle = [System.Windows.WindowStyle]::None
  $win.ResizeMode = [System.Windows.ResizeMode]::NoResize
  $win.ShowActivated = $false
  $win.ShowInTaskbar = $false
  $win.Topmost = $true
  $win.Width = [double]$Width
  $win.Height = [double]$Height
  $win.Left = -3000.0
  $win.Top = -3000.0
  $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
  # A rounded card needs a layered window: WPF can only draw corners that are not the desktop's corners
  # when the window itself is transparent.
  $win.AllowsTransparency = $true
  $win.Background = [System.Windows.Media.Brushes]::Transparent

  $card = [System.Windows.Controls.Border]::new()
  $card.CornerRadius = [System.Windows.CornerRadius]::new(8.0)
  $card.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 25, 29, 38))
  $card.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(140, 117, 161, 218))
  $card.BorderThickness = [System.Windows.Thickness]::new(1.0)
  $card.Padding = [System.Windows.Thickness]::new(16.0, 14.0, 16.0, 14.0)

  $stack = [System.Windows.Controls.StackPanel]::new()
  $stack.Orientation = [System.Windows.Controls.Orientation]::Vertical
  $card.Child = $stack

  # A 0.75px black shadow under white text: on a dark card the text does not need it for contrast, it
  # needs it for the edges the eye uses to keep a line steady while the number beside it changes.
  function New-Text([double]$size, [bool]$bold) {
    $t = [System.Windows.Controls.TextBlock]::new()
    $t.FontFamily = [System.Windows.Media.FontFamily]::new('Segoe UI')
    $t.FontSize = $size
    $t.Foreground = [System.Windows.Media.Brushes]::White
    $t.TextWrapping = [System.Windows.TextWrapping]::Wrap
    if ($bold) { $t.FontWeight = [System.Windows.FontWeights]::SemiBold }
    $fx = [System.Windows.Media.Effects.DropShadowEffect]::new()
    $fx.BlurRadius = 1.0
    $fx.ShadowDepth = 0.75
    $fx.Direction = 270.0
    $fx.Opacity = 0.75
    $fx.Color = [System.Windows.Media.Colors]::Black
    $t.Effect = $fx
    return $t
  }

  $title = New-Text 14.0 $true
  $title.Text = 'WPM'
  [void]$stack.Children.Add($title)

  $subtitle = New-Text 11.0 $false
  $subtitle.Margin = [System.Windows.Thickness]::new(0.0, 6.0, 0.0, 0.0)
  $subtitle.Opacity = 0.82
  [void]$stack.Children.Add($subtitle)

  $body = New-Text 11.0 $false
  $body.Margin = [System.Windows.Thickness]::new(0.0, 10.0, 0.0, 0.0)
  [void]$stack.Children.Add($body)

  # THE CORNER LABEL STARTS HIDDEN AND IS EARNED BY THE READBACK BELOW.
  $excl = New-Text 10.0 $false
  $excl.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Right
  $excl.Margin = [System.Windows.Thickness]::new(0.0, 10.0, 0.0, 0.0)
  $excl.Opacity = 0.6
  $excl.Visibility = [System.Windows.Visibility]::Collapsed
  [void]$stack.Children.Add($excl)

  $win.Content = $card
  $win.Show()
  $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle
  [WpmCtl]::ProgressHwnd = [int64]$hwnd

  $bits = [WpmWin]::WS_EX_TOPMOST -bor [WpmWin]::WS_EX_NOACTIVATE
  [void][WpmWin]::AddExStyles($hwnd, $bits)

  # Apply, then read the WINDOW back, then reveal the label from the READBACK. SetWindowDisplayAffinity
  # can return true and leave the previous value (win.ps1 records that), so its return value is not
  # evidence -- the readback is.
  if ([WpmWin]::CaptureAffinitySupported()) {
    [WpmCtl]::ProgressAffinity = [int][WpmWin]::ApplyDisplayAffinity([IntPtr]$hwnd, [WpmWin]::WDA_EXCLUDEFROMCAPTURE)
  }
  if ([WpmCtl]::ProgressAffinity -eq 17) {
    $excl.Text = 'capture-excluded'
    $excl.Visibility = [System.Windows.Visibility]::Visible
  }
  # Physical placement bottom-right, above where the HUD sits: WPF's Left/Top are device independent and
  # did not agree with this desktop at 150%, so placement is SetWindowPos in physical pixels after
  # reading the real rect once (same sequence as hud.ps1).
  $rc0 = New-Object 'WpmWin+RECT'
  [void][WpmWin]::GetWindowRect([IntPtr]$hwnd, [ref]$rc0)
  $pw = [int]($rc0.Right - $rc0.Left); $ph = [int]($rc0.Bottom - $rc0.Top)
  if ($pw -le 0) { $pw = $Width }
  if ($ph -le 0) { $ph = $Height }
  # Physical pixels, all monitors: WpmWin's VirtualScreen is the only metric this class exposes, and it
  # is also the right one -- a window placed against the PRIMARY screen would land off-screen on a
  # multi-monitor desktop whose origin is negative.
  $vs = [WpmWin]::VirtualScreen()
  $screenW = [int]($vs[0] + $vs[2])
  $screenH = [int]($vs[1] + $vs[3])
  [void][WpmWin]::MoveNoActivate([IntPtr]$hwnd, ($screenW - $pw - 24), ($screenH - $ph - 180), $pw, $ph)

  # ONE TIMER, READS ONLY. The window never decides anything: which step it is showing is written by the
  # host, and a surface that computed its own state would be a second owner of it -- the same rule the
  # HUD follows with HudPhase.
  $pump = [System.Windows.Threading.DispatcherTimer]::new()
  $pump.Interval = [TimeSpan]::FromMilliseconds(100)
  $pump.Add_Tick({
    try {
      $rc = New-Object 'WpmWin+RECT'
      if ([WpmWin]::GetWindowRect([IntPtr][WpmCtl]::ProgressHwnd, [ref]$rc)) {
        [WpmCtl]::ProgressLeft = [int]$rc.Left
        [WpmCtl]::ProgressTop = [int]$rc.Top
        [WpmCtl]::ProgressWidth = [int]($rc.Right - $rc.Left)
        [WpmCtl]::ProgressHeight = [int]($rc.Bottom - $rc.Top)
      }
      $title.Text = [string][WpmCtl]::ProgressTitle
      $subtitle.Text = [string][WpmCtl]::ProgressSubtitle
      $body.Text = [string][WpmCtl]::ProgressBody
      # Publish what the layout MEASURED, not what was asked for: the arm that asserts the card really
      # drew has to read the window's own number, or it would pass on a window that never laid out.
      [WpmCtl]::ProgressRendered = [bool]($win.ActualWidth -gt 0.0 -and $title.ActualWidth -gt 0.0)
      [WpmCtl]::ProgressTicks = [int][WpmCtl]::ProgressTicks + 1
    } catch {
      [WpmCtl]::ProgressReason = $_.Exception.Message
    }
  })
  $pump.Start()

  [WpmCtl]::Dispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
  [WpmCtl]::Window = $win
  [WpmCtl]::Timer = $pump
  [WpmCtl]::ProgressOn = $true
  [System.Windows.Threading.Dispatcher]::Run()
} catch {
  [WpmCtl]::ProgressReason = $_.Exception.Message
} finally {
  [WpmCtl]::ProgressOn = $false
  [WpmCtl]::Window = $null
  [WpmCtl]::Timer = $null
  [WpmCtl]::Dispatcher = $null
  [WpmCtl]::ProgressHwnd = 0
}
'@
function Start-WpmProgress {
  <#
    Create the progress surface. OFF unless called: this is the only entry point, and nothing else in the
    engine calls it yet (0.30.0-rc.5 adds the setting that does).

    -Width/-Height are CLAMPED, not rejected: 240..1600 is the range the plan allows a caller to pick
    from, and the number actually used is reported back rather than assumed.
  #>
  param([int]$Width = 360, [int]$Height = 240, [int]$WaitMs = 2500, [string]$Lang = '')
  $w = [Math]::Max(240, [Math]::Min(1600, $Width))
  $h = [Math]::Max(240, [Math]::Min(1600, $Height))
  if ($script:WpmProgressRunspace -and $script:WpmProgressRunspace.RunspaceStateInfo.State -eq 'Opened') {
    return @{ started = $false; reused = $true; width = $w; height = $h; reason = 'already running' }
  }
  [WpmCtl]::ProgressReason = ''
  [WpmCtl]::ProgressAffinity = -1
  [WpmCtl]::ProgressTicks = 0
  [WpmCtl]::ProgressRendered = $false
  # THE LANGUAGE IS RESOLVED HERE, ONCE, EXACTLY AS THE HUD DOES IT: the pump's runspace cannot call
  # Get-WpmHudWord, so the resolved tag and the ONE matching table are copied in as data. A card that
  # looked the words up per tick would also be free to change language mid-life, which is a new bug.
  $resolvedLang = Resolve-WpmHudLang -Lang $Lang
  $words = @{}
  $table = $script:WpmHudStrings[$resolvedLang]
  if ($table) { foreach ($k in $script:WpmHudKeys) { $words[$k] = [string]$table[$k] } }
  [WpmCtl]::ProgressLang = [string]$resolvedLang
  [WpmCtl]::ProgressWords = $words
  $initial = Get-WpmProgressLines -Words $words -Action '' -Step 1 -ElapsedMs 0 -InjectedChars 0
  [WpmCtl]::ProgressTitle = [string]$initial.title
  [WpmCtl]::ProgressSubtitle = [string]$initial.subtitle
  [WpmCtl]::ProgressBody = [string]$initial.body
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
  $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
  $rs.ApartmentState = [System.Threading.ApartmentState]::STA
  $rs.ThreadOptions = [System.Management.Automation.Runspaces.PSThreadOptions]::Default
  $rs.Open()
  if ($rs.RunspaceStateInfo.State -ne 'Opened') {
    return @{ started = $false; reused = $false; width = $w; height = $h; reason = "runspace failed to open: $($rs.RunspaceStateInfo)" }
  }
  $ps = [PowerShell]::Create()
  $ps.Runspace = $rs
  [void]$ps.AddScript($script:WpmProgressBody).AddArgument($w).AddArgument($h)
  $script:WpmProgressHandle = $ps.BeginInvoke()
  $script:WpmProgressRunspace = $rs
  $script:WpmProgressPowerShell = $ps
  $st = Get-WpmProgressState -WaitMs $WaitMs
  return @{ started = [bool]$st.running; reused = $false; width = $w; height = $h; reason = [string]$st.reason; state = $st }
}

function Get-WpmProgressState {
  param([int]$WaitMs = 2500)
  $deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $WaitMs
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $deadline -and -not [WpmCtl]::ProgressOn) {
    Start-Sleep -Milliseconds 50
  }
  $hwnd = [WpmCtl]::ProgressHwnd
  $ex = 0
  $rect = $null
  if ($hwnd -ne 0) {
    $ex = [WpmWin]::GetWindowLong([IntPtr]$hwnd, [WpmWin]::GWL_EXSTYLE)
    $rc = New-Object 'WpmWin+RECT'
    if ([WpmWin]::GetWindowRect([IntPtr]$hwnd, [ref]$rc)) {
      $rect = @{ left = [int]$rc.Left; top = [int]$rc.Top; right = [int]$rc.Right; bottom = [int]$rc.Bottom }
    }
  }
  return @{
    running = [bool][WpmCtl]::ProgressOn
    starting = (-not [WpmCtl]::ProgressOn) -and ($script:WpmProgressHandle -ne $null) -and
               (-not $script:WpmProgressHandle.AsyncWaitHandle.WaitOne(0))
    hwnd = [string]$hwnd
    rect = $rect
    affinity = [int][WpmCtl]::ProgressAffinity
    excluded = [bool]([WpmCtl]::ProgressAffinity -eq 17)
    ticks = [int][WpmCtl]::ProgressTicks
    rendered = [bool][WpmCtl]::ProgressRendered
    reason = [string][WpmCtl]::ProgressReason
    exStyle = '0x{0:X8}' -f $ex
    topmost = [bool]($ex -band [WpmWin]::WS_EX_TOPMOST)
    noActivate = [bool]($ex -band [WpmWin]::WS_EX_NOACTIVATE)
    transparent = [bool]($ex -band [WpmWin]::WS_EX_TRANSPARENT)
  }
}

function Test-WpmProgressReady {
  return [bool]([WpmCtl]::ProgressOn -and [WpmCtl]::ProgressHwnd -ne 0)
}

function Set-WpmProgressFromTurn {
  <#
    THE ONE CALLER-FACING UPDATE (0.30.0-rc.3). Everything the card shows is derived here, from the turn's
    NUMBERS and the action's NAME -- never from the arguments. A caller cannot put a string on the card:
    there is no parameter that carries one, which is a stronger guarantee than filtering one.
  #>
  param([string]$Action = '', [int]$Step = 1, [int]$ElapsedMs = 0, [int]$InjectedChars = 0, [switch]$Done)
  $lines = Get-WpmProgressLines -Words ([hashtable][WpmCtl]::ProgressWords) -Action $Action -Step $Step -ElapsedMs $ElapsedMs -InjectedChars $InjectedChars -Done:$Done
  [WpmCtl]::ProgressTitle = [string]$lines.title
  [WpmCtl]::ProgressSubtitle = [string]$lines.subtitle
  [WpmCtl]::ProgressBody = [string]$lines.body
  [WpmCtl]::ProgressDone = [bool]$Done
  return $lines
}

function Set-WpmProgressText {
  <# A REQUEST, not an action: three field writes applied by the window's own pump. #>
  param([string]$Title = '', [string]$Subtitle = '', [string]$Body = '')
  if ($Title) { [WpmCtl]::ProgressTitle = $Title }
  [WpmCtl]::ProgressSubtitle = $Subtitle
  [WpmCtl]::ProgressBody = $Body
  return @{ title = [string][WpmCtl]::ProgressTitle; subtitle = $Subtitle; body = $Body }
}

function Stop-WpmProgress {
  param([int]$WaitMs = 2500)
  $hwnd = [WpmCtl]::ProgressHwnd
  $posted = $false
  if ($hwnd -ne 0) {
    try { $posted = [bool][WpmWin]::PostMessageW([IntPtr]$hwnd, [uint32][WpmWin]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) } catch { $posted = $false }
  }
  $completed = $false
  if ($script:WpmProgressHandle) {
    $spin = 0
    while (-not $script:WpmProgressHandle.IsCompleted -and $spin -lt 6) { Start-Sleep -Milliseconds 50; $spin++ }
    $completed = [bool]$script:WpmProgressHandle.IsCompleted
  }
  if (-not $completed) {
    $d = [WpmCtl]::Dispatcher
    if ($d) { try { [void]$d.InvokeShutdown() } catch { } }
    $spin = 0
    while ($script:WpmProgressHandle -and -not $script:WpmProgressHandle.IsCompleted -and $spin -lt 20) { Start-Sleep -Milliseconds 25; $spin++ }
    $completed = [bool]($script:WpmProgressHandle -and $script:WpmProgressHandle.IsCompleted)
  }
  if ($script:WpmProgressHandle) { try { $script:WpmProgressPowerShell.EndInvoke($script:WpmProgressHandle) | Out-Null } catch { } }
  if ($script:WpmProgressPowerShell) { try { $script:WpmProgressPowerShell.Dispose() } catch { }; $script:WpmProgressPowerShell = $null }
  if ($script:WpmProgressRunspace) { try { $script:WpmProgressRunspace.Dispose() } catch { }; $script:WpmProgressRunspace = $null }
  $script:WpmProgressHandle = $null
  $st = Get-WpmProgressState -WaitMs 150
  if (-not $st.running) {
    [WpmCtl]::ProgressHwnd = [int64]0
    [WpmCtl]::Window = $null
    [WpmCtl]::Timer = $null
    [WpmCtl]::Dispatcher = $null
  }
  return @{ stopped = $true; completed = $completed; posted = $posted; state = $st }
}
