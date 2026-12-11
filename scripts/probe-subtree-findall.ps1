<#
  probe-subtree-findall.ps1 -- is FindAll(Descendants) from a SUBTREE root equivalent to filtering
  the whole-tree result down to that subtree?

  WHY THIS MUST BE MEASURED AND NOT ASSUMED. The drill-down feature (snapshot root=0, depth=0) plans
  to re-walk from a chosen element instead of filtering the full tree, because filtering costs a full
  walk anyway. If UI Automation's FindAll from a non-root element silently differs -- excludes the
  subtree root itself, loses offscreen nodes, or counts differently under shadow hosts -- then the
  drilled snapshot would disagree with the full one for reasons no reader could see. This probe
  answers it with an identity comparison (RuntimeId), not with a count.

  OUTPUT: one JSON line. exit 0 = the probe ran (whatever the verdict); exit 2 = no window to probe.
#>
param([string]$TitleLike = 'Notepad')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$A = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]

function Rid($el) {
  try { return (($el.GetRuntimeId()) -join '.') } catch { return '' }
}

$win = $null
foreach ($p in (Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match $TitleLike })) {
  try { $c = $A::FromHandle($p.MainWindowHandle); if ($c) { $win = $c; break } } catch { }
}
if (-not $win) { Write-Output (@{ ok = $false; reason = "no window matching '$TitleLike'" } | ConvertTo-Json -Compress); exit 2 }

$rootRid = Rid $win
$all = $win.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$fullCount = $all.Count

# Build the full-tree identity set and a parent map (parent -> children) so "descendant of S" can be
# answered without a second FindAll.
$parents = @{}
$rids = @{}
for ($i = 0; $i -lt $fullCount; $i++) {
  $el = $all[$i]
  $r = Rid $el
  if (-not $r) { continue }
  $rids[$r] = $el
  try {
    $w = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $p = $w.GetParent($el)
    if ($p) { $pr = Rid $p; if ($pr) { $parents[$r] = $pr } }
  } catch { }
}

# Pick a subtree root that actually has descendants: the deepest node with the largest subtree.
$childCount = @{}
foreach ($r in $parents.Keys) {
  $p = $parents[$r]
  if ($p) { if ($childCount.ContainsKey($p)) { $childCount[$p]++ } else { $childCount[$p] = 1 } }
}
$subtreeRoot = $null
$best = 0
foreach ($r in $childCount.Keys) {
  if ($r -eq $rootRid) { continue }
  # count real descendants
  $n = 0
  foreach ($x in $parents.Keys) {
    $cur = $parents[$x]; $guard = 0
    while ($cur -and $guard -lt 200) { if ($cur -eq $r) { $n++; break }; $cur = $parents[$cur]; $guard++ }
  }
  if ($n -gt $best) { $best = $n; $subtreeRoot = $r }
}
if (-not $subtreeRoot) {
  Write-Output (@{ ok = $true; verdict = 'no-subtree'; full = $fullCount } | ConvertTo-Json -Compress); exit 0
}

# Expected: every full-tree element strictly below the subtree root (excluding the root itself).
$expected = New-Object 'System.Collections.Generic.HashSet[string]'
foreach ($x in $parents.Keys) {
  $cur = $parents[$x]; $guard = 0
  while ($cur -and $guard -lt 200) { if ($cur -eq $subtreeRoot) { [void]$expected.Add($x); break }; $cur = $parents[$cur]; $guard++ }
}

# Actual: one FindAll from the subtree root.
$subEl = $rids[$subtreeRoot]
$actual = $subEl.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$actualSet = New-Object 'System.Collections.Generic.HashSet[string]'
for ($i = 0; $i -lt $actual.Count; $i++) { $r = Rid $actual[$i]; if ($r) { [void]$actualSet.Add($r) } }

$missing = @($expected | Where-Object { -not $actualSet.Contains($_) })
$extra = @($actualSet | Where-Object { -not $expected.Contains($_) })

# Does FindAll from a subtree root ever return the subtree root itself?
$includesSelf = $actualSet.Contains($subtreeRoot)

$out = @{
  ok = $true
  verdict = if ($missing.Count -eq 0 -and $extra.Count -eq 0) { 'equivalent' } else { 'differs' }
  full = $fullCount
  subtreeRootRid = $subtreeRoot
  expectedCount = $expected.Count
  actualCount = $actualSet.Count
  missing = $missing.Count
  extra = $extra.Count
  includesSubtreeRootItself = $includesSelf
  sampleMissing = @($missing | Select-Object -First 5)
  sampleExtra = @($extra | Select-Object -First 5)
}
Write-Output ($out | ConvertTo-Json -Compress)
