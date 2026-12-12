# flash-test.ps1 -- the capture-outline flash: which rectangle it draws, how it ends, and why it can
# never appear in the picture it outlines.
#
# THE REGION RULE IS THE WHOLE FEATURE. A flash that outlined the REQUESTED rectangle would be wrong in
# the common case: a full-screen capture requests nothing, and a window capture is clipped by the desktop
# it sits on. So the rule is clamp-then-fall-back, and the fallback is the interesting half -- a 3px
# outline around a 2px sliver is not a highlight, it is a stray line nobody can associate with anything.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/win.ps1')
. (Join-Path $root 'src/engine/flash.ps1')

$pass = 0
$fail = 0
$skips = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ('  PASS  ' + $name) }
  else { $script:fail++; Write-Output ('  FAIL  ' + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}
function Skip([string]$name, [string]$why) { $script:skips++; Write-Output ('  SKIP  ' + $name + ' :: ' + $why) }

# ---- 1. THE REGION RULE: CLAMP, THEN FALL BACK ------------------------------------------------
$in = Get-WpmFlashRect -Left 100 -Top 100 -Right 400 -Bottom 300 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: a rectangle inside the capture is used as given' ([int]$in.left -eq 100 -and [int]$in.right -eq 400 -and [int]$in.top -eq 100 -and [int]$in.bottom -eq 300) (([string]$in.left) + ',' + ([string]$in.top) + ' ' + ([string]$in.right) + 'x' + ([string]$in.bottom))
Ok 'region: it is not marked as a fallback' (-not [bool]$in.fellBack)
$over = Get-WpmFlashRect -Left -500 -Top -200 -Right 3000 -Bottom 2000 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: a rectangle larger than the capture is clipped to it' ([int]$over.left -eq 0 -and [int]$over.top -eq 0 -and [int]$over.right -eq 1920 -and [int]$over.bottom -eq 1080) (([string]$over.left) + ',' + ([string]$over.top) + ' ' + ([string]$over.right) + 'x' + ([string]$over.bottom))
$part = Get-WpmFlashRect -Left -50 -Top 500 -Right 400 -Bottom 2000 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: a partially outside rectangle keeps only the visible part' ([int]$part.left -eq 0 -and [int]$part.top -eq 500 -and [int]$part.right -eq 400 -and [int]$part.bottom -eq 1080) (([string]$part.left) + ',' + ([string]$part.top) + ' ' + ([string]$part.right) + 'x' + ([string]$part.bottom))
# THE FALLBACK: too small to be worth drawing resolves to the capture itself, which is always meaningful.
$tiny = Get-WpmFlashRect -Left 500 -Top 500 -Right 502 -Bottom 900 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: a 2px-wide request falls back to the whole capture' ([int]$tiny.width -eq 1920 -and [int]$tiny.height -eq 1080) (([string]$tiny.width) + 'x' + [string]$tiny.height)
Ok 'region: the fallback is reported, not silent' ([bool]$tiny.fellBack)
$short = Get-WpmFlashRect -Left 100 -Top 100 -Right 900 -Bottom 105 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: a 5px-tall request also falls back' ([bool]$short.fellBack) (([string]$short.width) + 'x' + [string]$short.height)
$edge = Get-WpmFlashRect -Left 100 -Top 100 -Right 108 -Bottom 900 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: exactly 8px on the short side is drawn, not fallen back' (-not [bool]$edge.fellBack) (([string]$edge.width) + 'x' + [string]$edge.height)
$out = Get-WpmFlashRect -Left 3000 -Top 3000 -Right 3100 -Bottom 3100 -CapLeft 0 -CapTop 0 -CapRight 1920 -CapBottom 1080
Ok 'region: a rectangle entirely outside the capture falls back rather than drawing nothing' ([bool]$out.fellBack)

# ---- 2. THE ENVELOPE IS THREE PHASES, NOT A SWELL ----------------------------------------------
Ok 'envelope: nothing before the flash starts' ([WpmCtl]::FlashEnvelope(0) -eq 0.0)
Ok 'envelope: the wind-up is still ramping up' ([WpmCtl]::FlashEnvelope(40) -gt 0.0 -and [WpmCtl]::FlashEnvelope(40) -lt 1.0) ([string][WpmCtl]::FlashEnvelope(40))
Ok 'envelope: the burst reaches full strength' ([WpmCtl]::FlashEnvelope(100) -eq 1.0) ([string][WpmCtl]::FlashEnvelope(100))
Ok 'envelope: the burst is flat, not a peak' ([WpmCtl]::FlashEnvelope(120) -eq 1.0 -and [WpmCtl]::FlashEnvelope(190) -eq 1.0)
Ok 'envelope: the fade is linear down' ([Math]::Abs([WpmCtl]::FlashEnvelope(300) - 0.5) -lt 0.06) ([string][WpmCtl]::FlashEnvelope(300))
Ok 'envelope: it ends at zero' ([WpmCtl]::FlashEnvelope(400) -eq 0.0) ([string][WpmCtl]::FlashEnvelope(400))
Ok 'envelope: past the end stays at zero' ([WpmCtl]::FlashEnvelope(9999) -eq 0.0)
Ok 'envelope: a negative elapsed is zero rather than a negative alpha' ([WpmCtl]::FlashEnvelope(-20) -eq 0.0)
# THE WHOLE CURVE IS MONOTONE UP, THEN FLAT, THEN DOWN -- a swell would dip in the middle of the burst.
$mono = $true
for ($ms = 0; $ms -lt 400; $ms += 10) {
  $a = [WpmCtl]::FlashEnvelope($ms)
  $b = [WpmCtl]::FlashEnvelope($ms + 10)
  if ($a -gt 1.0 -or $a -lt 0.0) { $mono = $false }
  if ($ms -ge 200 -and $b -gt $a) { $mono = $false }
}
Ok 'envelope: no sample leaves 0..1 and nothing rises during the fade' ([bool]$mono)

# ---- 3. THE LIVE FLASH: A REAL WINDOW THAT ENDS ITSELF -----------------------------------------
$start = Start-WpmFlash -Left 100 -Top 100 -Right 500 -Bottom 400 -WaitMs 1500
Ok 'live: the flash starts' ([bool]$start.started) ([string]$start.reason)
Ok 'live: it reports the rectangle it outlined' ([int]$start.rect.width -eq 400 -and [int]$start.rect.height -eq 300) (([string]$start.rect.width) + 'x' + [string]$start.rect.height)
$st = Get-WpmFlashState
Ok 'live: the window is up' ([bool]$st.running) ([string]$st.hwnd)
Ok 'live: the hwnd is real' ([string]$st.hwnd -ne '0') ([string]$st.hwnd)
if ([WpmWin]::CaptureAffinitySupported()) {
  Ok 'live: the flash is excluded from the capture it outlines' ([int]$st.affinity -eq 17) ('affinity=' + [string]$st.affinity)
} else {
  Skip 'live: this build is older than 19041' 'no WDA_EXCLUDEFROMCAPTURE to read back'
}
# IT ENDS ITSELF: 400ms is the whole envelope, and nobody is asked to close it.
Start-Sleep -Milliseconds 900
$after = Get-WpmFlashState
Ok 'live: the flash is gone 900ms later, without anyone closing it' (-not [bool]$after.running) ([string]$after.reason)
Ok 'live: no hwnd is left behind' ([string]$after.hwnd -eq '0') ([string]$after.hwnd)
# A SECOND flash after the first is still possible: a one-shot that leaves its runspace behind would
# fail here, and that is the leak a self-ending window invites.
$start2 = Start-WpmFlash -Left 0 -Top 0 -Right 200 -Bottom 200 -WaitMs 1500
Ok 'live: a second flash starts after the first ended' ([bool]$start2.started) ([string]$start2.reason)
Start-Sleep -Milliseconds 900
Ok 'live: the second one ends too' (-not [bool](Get-WpmFlashState).running)
[void](Stop-WpmFlash)

Write-Output ('flash-test: ' + $script:pass + ' passed, ' + $script:fail + ' failed, ' + $script:skips + ' skipped')
if ($script:fail -gt 0) { exit 1 }
exit 0
