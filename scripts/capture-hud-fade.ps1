# capture-hud-fade.ps1 -- the fade ramp, rendered by the HUD itself at named points of the curve.
#
# capture-hud.ps1 proves one phase colour at rest. This one proves the FADE: it schedules a fade with
# Set-WpmHudFade, then walks HudElapsedMs through the ramp and asks the HUD's own thread to rasterise
# itself at each point. The alpha in the written PNGs is the compositor's own, so the strip shows what
# the owner sees, not a redraw of it.
param([string]$Out = '.tmp/hud-fade', [int]$DurationMs = 160)
Set-StrictMode -Version 2.0
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')
. (Join-Path $root 'src/engine/hud.ps1')

$dir = Join-Path $root $Out
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }

$start = Start-WpmHud -Action 'click' -MaxMs 10000 -ArmMs 0
if (-not $start.ready) { @{ ok = $false; reason = [string]$start.reason } | ConvertTo-Json -Compress; exit 1 }
[void] (Get-WpmHudState -WaitMs 1500)
[void] (Set-WpmHudPhase -Phase 'done' -Action 'click' -MaxMs 10000 -ElapsedMs 1200)
[void] (Set-WpmHudFade -AtMs 1200 -DurationMs $DurationMs)
Start-Sleep -Milliseconds 300

$points = @(1200, 1240, 1280, 1320, 1360)
$written = @()
foreach ($t in $points) {
  [void] (Set-WpmHudPhase -Phase 'done' -ElapsedMs $t)
  Start-Sleep -Milliseconds 180          # two pump ticks so the opacity write lands
  $p = Join-Path $dir ('fade-' + $t + '.png')
  [WpmCtl]::HudShotPath = $p
  [WpmCtl]::HudShotReq = [WpmCtl]::HudShotReq + 1
  $by = (Get-Date).AddSeconds(5)
  while ([WpmCtl]::HudShotDone -ne [WpmCtl]::HudShotReq -and (Get-Date) -lt $by) { Start-Sleep -Milliseconds 50 }
  $applied = [double][WpmCtl]::HudOpacity
  $want = [WpmCtl]::FadeOpacity($t, 1200, $DurationMs)
  $written += @{ elapsed = $t; wantOpacity = $want; appliedOpacity = $applied; file = $p; bytes = (Get-Item -LiteralPath $p).Length }
}
[void] (Stop-WpmHud)
@{ ok = $true; frames = $written } | ConvertTo-Json -Depth 4 -Compress
