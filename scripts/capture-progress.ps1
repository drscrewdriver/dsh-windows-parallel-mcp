# capture-progress.ps1 -- a real picture of the task-level card, taken by the card rasterising itself.
#
# WHY NOT A SCREENSHOT OF THE DESKTOP. Capturing the screen would drag whatever the owner has open into
# the artefact, and the card is capture-excluded anyway: the screen capture would come back with a hole
# where the card is. So the card renders its OWN visual on the thread that owns it (RenderTargetBitmap
# must run there) and reports a bright-pixel count with the file.
#
# WHY THE BRIGHT COUNT IS GATED. PrintWindow -- what an evidence script would otherwise use -- returns
# nothing once a window carries WDA_EXCLUDEFROMCAPTURE (measured 2026-12-06, probe-capture-affinity). An
# artefact that quietly proves nothing is worse than one that fails, so a zero fails the script instead
# of shipping a black rectangle next to a release.
param([string]$Out = '.tmp/progress-shot.png', [string]$Lang = 'en', [string]$Preset = 'bottom-right')
Set-StrictMode -Version 2.0
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/engine.ps1')
. (Join-Path $root 'src/engine/progress.ps1')

$outPath = Join-Path $root $Out
$dir = Split-Path -Parent $outPath
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }

$start = Start-WpmProgress -Width 360 -Height 240 -Lang $Lang -Preset $Preset -WaitMs 3000
if (-not $start.started) {
  @{ ok = $false; reason = [string]$start.reason } | ConvertTo-Json -Compress
  exit 1
}
# A REAL TURN'S CONTENT, not a placeholder: step 2 of a running task, 1.4s in, 12 characters typed.
[void](Update-WpmProgressTurn -TurnKey 'evidence#1' -TurnStep 2)
[void](Set-WpmProgressFromTurn -Action 'click' -Step 2 -ElapsedMs 1400 -InjectedChars 12)
Start-Sleep -Milliseconds 500

if (-not (Test-WpmPixelReady)) {
  @{ ok = $false; reason = 'WpmPixel unavailable (no WPF assemblies), so the card cannot render itself' } | ConvertTo-Json -Compress
  [void](Stop-WpmProgress)
  exit 1
}

# Ask, then wait for that thread to answer. A missing answer is a hang in the pump, not a soft pass.
[WpmCtl]::ProgressShotPath = $outPath
[WpmCtl]::ProgressShotReq = [WpmCtl]::ProgressShotReq + 1
$by = (Get-Date).AddSeconds(5)
while ([WpmCtl]::ProgressShotDone -ne [WpmCtl]::ProgressShotReq -and (Get-Date) -lt $by) { Start-Sleep -Milliseconds 50 }
$answered = [WpmCtl]::ProgressShotDone -eq [WpmCtl]::ProgressShotReq
$bright = [int][WpmCtl]::ProgressShotBright
$err = [string][WpmCtl]::ProgressReason
$st = Get-WpmProgressState -WaitMs 200
[void](Stop-WpmProgress)

$exists = Test-Path -LiteralPath $outPath
$bytes = if ($exists) { (Get-Item -LiteralPath $outPath).Length } else { 0 }
# Three separate ways this can be a false artefact, each named so a failure says which one it was.
$fail = if (-not $answered) { 'the card pump never answered the shot request' }
        elseif (-not $exists -or $bytes -le 0) { 'the shot file is missing or zero-length' }
        elseif ($bright -le 0) { 'the shot rendered no bright pixels: ' + $err }
        else { $null }
if ($fail) {
  @{ ok = $false; reason = $fail; file = $outPath; brightSamples = $bright; error = $err } | ConvertTo-Json -Compress
  exit 1
}

@{ ok = $true; file = $outPath; bytes = $bytes; width = [int]$st.rect.right - [int]$st.rect.left
   height = [int]$st.rect.bottom - [int]$st.rect.top; preset = [string][WpmCtl]::ProgressPreset
   lang = [string][WpmCtl]::ProgressLang; excluded = [bool]$st.excluded
   brightSamples = $bright } | ConvertTo-Json -Compress
exit 0
