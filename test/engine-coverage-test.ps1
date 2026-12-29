# engine-coverage-test.ps1 -- the three engine files no test referenced (test-shadow --check listed them).
#
# WHY THESE THREE AND WHY THIS SHAPE. elevate.ps1 waits on a UAC consent dialog, mouse-inject.ps1 sends
# real input, subtree.ps1 needs a live UI Automation tree: none of them can be exercised end to end
# without a desktop, which is exactly what the gate's own allow-list is NOT for (it is for generated
# files and pure types). So each file is held to the part that IS decidable here:
#   * mouse-inject: the refusal branch is reachable -- with no matching foreground the function must
#     answer ok=false, sent=0 and name the reason, never fall through to SendInput. That branch is the
#     whole point of the file and it costs nothing to prove.
#   * subtree/elevate: the shipped contract is checked against the parsed AST -- the functions a caller
#     binds to, the parameters the host passes, and the promises the file makes about itself (no
#     Read-Host in the UAC path, no engine dependency in the subtree walker).
#
# Runs in about a second: one Add-Type compile, no windows, no input, no UAC. Exit 1 on any failure.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot '..\src\engine\mouse-inject.ps1')

$script:pass = 0
$script:fail = 0
function Assert-True([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; "  PASS  $name" }
  else { $script:fail++; "  FAIL  $name :: $detail" }
}

function Get-Parsed([string]$relative) {
  $path = Join-Path $PSScriptRoot (Join-Path '..' $relative)
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
  $functions = @($ast.FindAll({
    param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst]
  }, $true) | ForEach-Object { $_.Name })
  [pscustomobject]@{
    Path = $path
    Ast = $ast
    Errors = @($errors)
    Text = (Get-Content -LiteralPath $path -Raw)
    Functions = $functions
  }
}

# ---- mouse-inject: the refusal branch ------------------------------------------------------------
$refused = Send-WpmMouseButton -Hwnd ([IntPtr]::Zero) -Button 'right' -Direction 'up'
Assert-True 'mouse injection refuses when the target is not the foreground window' (
  $refused.ok -eq $false -and $refused.sent -eq 0) ("ok=$($refused.ok) sent=$($refused.sent)")
Assert-True 'the refusal names the foreground as the reason' (
  $refused.reason -match 'foreground') $refused.reason
Assert-True 'the refusal echoes the requested button and direction' (
  $refused.button -eq 'right' -and $refused.direction -eq 'up') ("$($refused.button)/$($refused.direction)")
$mouse = Get-Parsed 'src/engine/mouse-inject.ps1'
# The header NAMES the primitives it refuses to have; the assertion is about the code, so comments go.
$mouseCode = (($mouse.Text -split "\r?\n") | Where-Object { $_ -notmatch '^\s*#' }) -join "\n"
Assert-True 'mouse-inject still exposes only the button families it promised' (
  $mouseCode -notmatch 'MOUSEEVENTF_WHEEL' -and
  $mouseCode -notmatch 'MOUSEEVENTF_(XDOWN|XUP)' -and
  $mouseCode -notmatch 'MOUSEEVENTF_(MOVE|ABSOLUTE)') 'a banned mouse primitive came back'
$inputSize = [System.Runtime.InteropServices.Marshal]::SizeOf([type]'WpmMouseInject+INPUT')
$expectedInputSize = if ([IntPtr]::Size -eq 8) { 40 } else { 28 }
Assert-True 'INPUT is the Win32 size SendInput requires (x64=40, x86=28)' (
  $inputSize -eq $expectedInputSize) "sizeof=$inputSize expected=$expectedInputSize"

# ---- subtree: the drilled-snapshot walker is self-contained --------------------------------------
$subtree = Get-Parsed 'src/engine/subtree.ps1'
Assert-True 'subtree.ps1 parses with no syntax error' ($subtree.Errors.Count -eq 0) ("$($subtree.Errors.Count) error(s)")
Assert-True 'it defines the drilled walker the host binds to' (($subtree.Functions -contains 'Get-WpmSubtreeRows')) ($subtree.Functions -join ', ')
Assert-True 'it stands alone: no Add-Type and no dot-source of another engine file' (
  $subtree.Text -notmatch 'Add-Type' -and $subtree.Text -notmatch '(?m)^\s*\.\s+') 'found a dependency on another engine file'

# ---- elevate: the UAC path answers in JSON, and never reads the console --------------------------
$elevate = Get-Parsed 'src/engine/elevate.ps1'
Assert-True 'elevate.ps1 parses with no syntax error' ($elevate.Errors.Count -eq 0) ("$($elevate.Errors.Count) error(s)")
Assert-True 'it answers through Write-Answer (one JSON line, exit 0)' (($elevate.Functions -contains 'Write-Answer')) ($elevate.Functions -join ', ')
$scriptParams = @($elevate.Ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
Assert-True 'the host can pass the pipe, the token and its own pid' (
  ($scriptParams -contains 'PipeGuid') -and ($scriptParams -contains 'SessionToken') -and ($scriptParams -contains 'ParentPid')) ($scriptParams -join ', ')
Assert-True 'it never prompts on the console (the consent dialog belongs to the OS)' (
  $elevate.Text -notmatch 'Read-Host') 'Read-Host found in the elevation path'

""
"engine-coverage: $script:pass passed, $script:fail failed"
if ($script:fail -ne 0) { exit 1 }
