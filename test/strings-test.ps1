# strings-test.ps1 -- the HUD's word tables, measured against the contract they claim to keep.
#
# THE POINT OF THIS SUITE. A word table is the kind of artefact that looks done the moment it has ten
# entries: the file is there, the languages are there, the window still opens. What it cannot show by
# existing is whether every table has every key (a missing one silently falls back to the key NAME, so
# the owner reads "armingLine" on a HUD), whether the placeholders survived translation (a Russian
# `{0}` dropped is a number that never appears), or whether an untranslated table is really English
# (nine tables pasted from one source is not a translation, and the CJK check is what makes that claim
# falsifiable rather than rhetorical).
#
# Every arm here is red-green: the whole file was written after deliberately deleting a key, emptying a
# value, dropping a placeholder and pasting Chinese into the German table, and each mutation was seen to
# turn exactly one arm red (see the release notes for the recorded pairs).
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'src/engine/strings.ps1')

$pass = 0; $fail = 0; $skips = 0
function Ok([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Output ("  PASS  " + $name) }
  else { $script:fail++; Write-Output ("  FAIL  " + $name + $(if ($detail) { ' :: ' + $detail } else { '' })) }
}

# 1: THE TEN LANGUAGES ARE THE TEN THE REPOSITORY SHIPS DOCS IN. If this drifts, a README language has
# no HUD and the inconsistency is exactly the one this feature exists to remove.
$expected = @('en', 'zh', 'ja', 'ko', 'fr', 'de', 'it', 'es', 'pt', 'ru')
Ok 'strings: the ten documented languages are all present' `
  ((($script:WpmHudLangs | Sort-Object) -join ',') -eq (($expected | Sort-Object) -join ',')) `
  ('have: ' + ($script:WpmHudLangs -join ','))
Ok 'strings: every language has a table' `
  (@($script:WpmHudLangs | Where-Object { -not $script:WpmHudStrings.ContainsKey($_) }).Count -eq 0) `
  ('missing tables: ' + (@($script:WpmHudLangs | Where-Object { -not $script:WpmHudStrings.ContainsKey($_) }) -join ','))
Ok 'strings: no table exists for a language that is not declared' `
  (@($script:WpmHudStrings.Keys | Where-Object { $script:WpmHudLangs -notcontains $_ }).Count -eq 0) `
  ('extra tables: ' + (@($script:WpmHudStrings.Keys | Where-Object { $script:WpmHudLangs -notcontains $_ }) -join ','))

# 2: KEY SETS ARE EXACTLY EQUAL. A missing key is not an error at runtime -- it renders the key name --
# which is why it has to be an error here.
foreach ($lang in $script:WpmHudLangs) {
  $t = $script:WpmHudStrings[$lang]
  $missing = @($script:WpmHudKeys | Where-Object { -not $t.ContainsKey($_) })
  $extra = @($t.Keys | Where-Object { $script:WpmHudKeys -notcontains $_ })
  Ok ("strings: table '$lang' has exactly the declared keys") `
    ($missing.Count -eq 0 -and $extra.Count -eq 0) `
    ("missing=" + ($missing -join ',') + " extra=" + ($extra -join ','))
  $empty = @($script:WpmHudKeys | Where-Object { [string]::IsNullOrWhiteSpace([string]$t[$_]) })
  Ok ("strings: table '$lang' has no empty value") ($empty.Count -eq 0) ('empty=' + ($empty -join ','))
}

# 3: PLACEHOLDERS SURVIVE TRANSLATION. {0}/{1}/{2} are formatted by the caller; a translation that drops
# one loses a number the owner needed ("{1}s of {2}s" without {2} is a clock with no limit on it).
foreach ($lang in $script:WpmHudLangs) {
  $t = $script:WpmHudStrings[$lang]
  $bad = @()
  foreach ($k in $script:WpmHudKeys) {
    $want = [regex]::Matches([string]$script:WpmHudStrings['en'][$k], '\{\d+\}') | ForEach-Object { $_.Value } | Sort-Object
    $got = [regex]::Matches([string]$t[$k], '\{\d+\}') | ForEach-Object { $_.Value } | Sort-Object
    if (($want -join ',') -ne ($got -join ',')) { $bad += ($k + ' want[' + ($want -join ',') + '] got[' + ($got -join ',') + ']') }
  }
  Ok ("strings: table '$lang' keeps the same placeholders as English") ($bad.Count -eq 0) ($bad -join '; ')
}

# 4: THE TABLES ARE ACTUALLY DIFFERENT LANGUAGES. This is the arm that makes "ten languages" falsifiable:
# copying one table into nine slots passes every other check in this file.
#
# The CJK test has to EXCLUDE Japanese: Japanese legitimately uses Han characters, so "no CJK outside zh"
# would fail on a perfectly good ja table -- which is exactly what the first version of this arm did
# (`cjk in: armingLine,chordMissing,...`). The honest pair of assertions is: the Han-script languages
# (zh, ja) are the only ones containing Han, and no two tables are identical, which is what a pasted
# table would be.
$hanLangs = @('zh', 'ja')
foreach ($lang in $script:WpmHudLangs) {
  $t = $script:WpmHudStrings[$lang]
  $cjk = @($script:WpmHudKeys | Where-Object { ([string]$t[$_]) -match '[\u4e00-\u9fff]' })
  if ($hanLangs -contains $lang) {
    Ok ("strings: table '$lang' really uses Han script") ($cjk.Count -gt 0) ('han keys=' + $cjk.Count)
  } else {
    Ok ("strings: table '$lang' contains no Han script") ($cjk.Count -eq 0) ('han in: ' + ($cjk -join ','))
  }
}
Ok 'strings: the zh table really is Chinese' `
  (@($script:WpmHudKeys | Where-Object { ([string]$script:WpmHudStrings['zh'][$_]) -match '[\u4e00-\u9fff]' }).Count -eq $script:WpmHudKeys.Count) `
  'not every zh value is Chinese'

# No two tables are identical: a pasted table is the specific failure "ten languages" invites, and it is
# invisible to every other arm in this file (the keys match, the placeholders match, the values are not
# empty). Compared on the ordered join of every value, so one differing word is enough to pass.
$seen = @{}
$dupes = @()
foreach ($lang in $script:WpmHudLangs) {
  $sig = (@($script:WpmHudKeys | ForEach-Object { [string]$script:WpmHudStrings[$lang][$_] }) -join "`u{1}")
  if ($seen.ContainsKey($sig)) { $dupes += ($seen[$sig] + '=' + $lang) } else { $seen[$sig] = $lang }
}
Ok 'strings: no two language tables are identical (no pasted table)' ($dupes.Count -eq 0) ('identical: ' + ($dupes -join ','))

# 5: LOOKUP SEMANTICS, the three documented answers.
Ok 'lookup: a regional tag resolves to its primary subtag' `
  ((Get-WpmHudWord -Lang 'zh-CN' -Key 'btnCancel') -eq [string]$script:WpmHudStrings['zh']['btnCancel']) `
  (Get-WpmHudWord -Lang 'zh-CN' -Key 'btnCancel')
Ok 'lookup: an unknown language falls back to English' `
  ((Get-WpmHudWord -Lang 'xx' -Key 'btnCancel') -eq [string]$script:WpmHudStrings['en']['btnCancel']) `
  (Get-WpmHudWord -Lang 'xx' -Key 'btnCancel')
Ok 'lookup: a missing KEY returns the key name, so a half table is visibly broken' `
  ((Get-WpmHudWord -Lang 'en' -Key 'noSuchKey') -eq 'noSuchKey') `
  (Get-WpmHudWord -Lang 'en' -Key 'noSuchKey')
Ok 'lookup: an empty language argument resolves to English rather than throwing' `
  ((Get-WpmHudWord -Lang '' -Key 'btnDone') -eq [string]$script:WpmHudStrings['en']['btnDone']) `
  (Get-WpmHudWord -Lang '' -Key 'btnDone')
Ok 'lookup: an underscore tag resolves the same as a hyphen tag' `
  ((Get-WpmHudWord -Lang 'pt_BR' -Key 'btnDone') -eq [string]$script:WpmHudStrings['pt']['btnDone']) `
  (Get-WpmHudWord -Lang 'pt_BR' -Key 'btnDone')

# 6: THE zh VALUES ARE THE STRINGS THE HUD SHIPPED BEFORE THIS TABLE EXISTED, character for character.
# Without this arm the "translation" could quietly reword the one language that has been in production.
$zhExpected = @{
  armingLine   = '即将使用你的鼠标/键盘/焦点 · {0}'
  chordCancel  = '可取消'
  chordMissing = '中断键不可用，请点按钮'
  activeLine   = '占用中 · {0} · 已用 {1}s / 上限 {2}s'
  injected     = '已注入 {0} 字'
  returned     = '已归还：光标已复位'
  chordActive  = '可中断'
  btnCancel    = '取消'
  btnStop      = '停止'
  btnDone      = '完成'
}
$zhDrift = @()
foreach ($k in $zhExpected.Keys) {
  if ([string]$script:WpmHudStrings['zh'][$k] -ne $zhExpected[$k]) {
    $zhDrift += ($k + ': got[' + [string]$script:WpmHudStrings['zh'][$k] + '] want[' + $zhExpected[$k] + ']')
  }
}
Ok 'zh: every value is the string the HUD shipped before this table existed' ($zhDrift.Count -eq 0) ($zhDrift -join '; ')

Write-Output ''
Write-Output ("strings-test: {0} passed, {1} failed, {2} skipped" -f $pass, $fail, $skips)
if ($fail -gt 0) { exit 1 }
