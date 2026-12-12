# capture-hud.ps1 -- a screenshot of the REAL HUD window, taken by the HUD rasterising itself.
#
# task_37 asks for a HUD screenshot from a real session. Capturing the whole desktop would drag whatever
# the owner has on screen into the artefact, so the script must render the HUD's OWN surface while the
# window never takes the foreground. That used to mean PrintWindow(PW_RENDERFULLCONTENT); it now means
# an in-process RenderTargetBitmap, asked for over the same field handshake the pixel tests use and
# written by the HUD's own thread (the render must run on the thread that owns the visual).
#
# WHY THE SWAP IS NOT COSMETIC. PrintWindow is precisely the call that capture exclusion kills: measured
# 2026-12-06 (scripts/probe-capture-affinity.ps1) that a window carrying WDA_EXCLUDEFROMCAPTURE returns
# nothing through it, exactly as through the screen BitBlt. This script feeds the README's evidence
# images, so on the capture-exclusion release the old version would have quietly written a black
# rectangle and still printed ok:true. The bright-pixel count is therefore reported AND gated: an
# artefact that proves nothing fails instead of shipping.
param([string]$Out = '.tmp/hud-shot.png', [int]$ArmMs = 0, [string]$Phase = 'active')
Set-StrictMode -Version 2.0
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')
. (Join-Path $root 'src/engine/hud.ps1')

$outPath = Join-Path $root $Out
$dir = Split-Path -Parent $outPath
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }

$start = Start-WpmHud -Action 'click' -MaxMs 10000 -ArmMs $ArmMs
if (-not $start.ready) {
  @{ ok = $false; reason = [string] $start.reason } | ConvertTo-Json -Compress
  exit 1
}
$st = Get-WpmHudState -WaitMs 1500
# Drive the phase the caller asked for and give the pump (50ms) a couple of ticks to apply it.
[void] (Set-WpmHudPhase -Phase $Phase -Action 'click' -MaxMs 10000 -ElapsedMs 1200)
[WpmCtl]::InjectedChars = 7
Start-Sleep -Milliseconds 400

$r = New-Object 'WpmWin+RECT'
$hwnd = [IntPtr] [int64] $st.hwnd
[void] [WpmWin]::GetWindowRect($hwnd, [ref] $r)
$w = $r.Right - $r.Left
$h = $r.Bottom - $r.Top

if (-not (Test-WpmPixelReady)) {
  @{ ok = $false; reason = 'WpmPixel unavailable (no WPF assemblies), so the HUD cannot render itself' } | ConvertTo-Json -Compress
  [void] (Stop-WpmHud)
  exit 1
}

# Ask, then wait for that thread to answer. A missing answer is a hang in the pump, not a soft pass.
[WpmCtl]::HudShotPath = $outPath
[WpmCtl]::HudShotReq = [WpmCtl]::HudShotReq + 1
$by = (Get-Date).AddSeconds(5)
while ([WpmCtl]::HudShotDone -ne [WpmCtl]::HudShotReq -and (Get-Date) -lt $by) { Start-Sleep -Milliseconds 50 }
$answered = [WpmCtl]::HudShotDone -eq [WpmCtl]::HudShotReq
$bright = [int] [WpmCtl]::HudShotBright
$err = [string] [WpmCtl]::PixelError
[void] (Stop-WpmHud)

$exists = Test-Path -LiteralPath $outPath
$bytes = if ($exists) { (Get-Item -LiteralPath $outPath).Length } else { 0 }
# Three separate ways this can be a false artefact, each named so a failure says which one it was:
# the pump never answered, the render wrote nothing, or the file is there but empty of light.
$fail = if (-not $answered) { 'the HUD pump never answered the shot request' }
        elseif (-not $exists -or $bytes -le 0) { 'the shot file is missing or zero-length' }
        elseif ($bright -le 0) { 'the shot rendered no bright pixels: ' + $err }
        else { $null }

if ($fail) {
  @{ ok = $false; reason = $fail; file = $outPath; brightSamples = $bright; error = $err } | ConvertTo-Json -Compress
  exit 1
}

@{ ok = $true; file = $outPath; bytes = $bytes; width = $w; height = $h; phase = $Phase
   brightSamples = $bright; abortChord = [string] $st.abortChordLabel } | ConvertTo-Json -Compress
exit 0