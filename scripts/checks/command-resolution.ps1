# AST command-resolution gate for the native B acceptance harness.
#
# WHY THIS EXISTS: at head 62ab8a0 a region edit deleted the Cleanup and
# Get-Project-Facts function definitions while nine call sites remained. The
# PowerShell parse gate PASSED and all 51 app-free self-tests PASSED, because the
# parser accepts any unknown command name and -SelfTest exits before Main-Flow.
# Every native run would have aborted in G5 and left the launched app running,
# holding the exclusive GUI lease. Syntax checking cannot catch this class; only
# resolving every command name can.
#
# It resolves each CommandAst name to either a function defined in this script or
# a command Get-Command can find (cmdlet, alias, function or external executable).
# Anything else is reported. PARSE/REFLECT ONLY: the harness is never executed,
# no app is launched, nothing is built and no GUI or CDP port is touched.
#
# Windows PowerShell 5.1, ASCII only.
# Usage: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\checks\command-resolution.ps1 [-Repo <path>]
[CmdletBinding()]
param(
    [string]$Repo = ''
)

$ErrorActionPreference = 'Stop'
if (-not $Repo) { $Repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
$target = Join-Path $Repo 'scripts\native-ui-b-acceptance.ps1'

if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
    Write-Host ('FAIL command-resolution: target missing | ' + $target)
    Write-Host 'RESULT: FAIL (command resolution)'
    exit 1
}

$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($target, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors -and $parseErrors.Count -gt 0) {
    foreach ($e in $parseErrors) { Write-Host ('  parse error line ' + $e.Extent.StartLineNumber + ': ' + $e.Message) }
    Write-Host ('FAIL command-resolution: the file does not parse, so command names cannot be resolved | ' + $parseErrors.Count + ' error(s)')
    Write-Host 'RESULT: FAIL (command resolution)'
    exit 1
}

# Every function the script itself defines.
$defined = @{}
foreach ($f in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    $defined[$f.Name] = $f.Extent.StartLineNumber
}
Write-Host ('  script-defined functions: ' + $defined.Count)

# Every command invocation in the AST.
$cmds = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true)
Write-Host ('  command invocations found: ' + @($cmds).Count)

$unresolved = @()
$checkedNames = @{}
$scriptCalls = 0
$builtinCalls = 0
foreach ($c in $cmds) {
    $name = $null
    try { $name = $c.GetCommandName() } catch { $name = $null }
    if (-not $name) { continue }          # expression form, e.g. & $sb
    $isTopLevel = $true
    $p = $c.Parent
    while ($p -ne $null) {
        if ($p -is [System.Management.Automation.Language.FunctionDefinitionAst]) {
            $isTopLevel = $false
            break
        }
        $p = $p.Parent
    }
    if ($isTopLevel -and $defined.ContainsKey($name)) {
        if ($c.Extent.StartLineNumber -lt $defined[$name]) {
            $unresolved += ('top-level call to ' + $name + ' at line ' + $c.Extent.StartLineNumber + ' precedes its definition at line ' + $defined[$name])
        }
    }

    if ($checkedNames.ContainsKey($name)) { continue }
    $checkedNames[$name] = $true
    if ($defined.ContainsKey($name)) { $scriptCalls++; continue }
    $found = $null
    try { $found = Get-Command $name -ErrorAction SilentlyContinue } catch { $found = $null }
    if ($found) {
        if ($found.CommandType -eq 'Application') {
            $allow = @('git.exe', 'git', 'ffmpeg.exe', 'ffmpeg', 'ffprobe.exe', 'ffprobe', 'aerodirector.exe')
            if ($allow -notcontains $found.Name -and $allow -notcontains $name) {
                $unresolved += ('external application not allowed: ' + $name + ' (' + $found.Name + ')')
                continue
            }
        }
        $builtinCalls++; continue
    }
    $line = 0
    try { $line = $c.Extent.StartLineNumber } catch { $line = 0 }
    $unresolved += ($name + ' (first invoked at line ' + $line + ')')
}

Write-Host ('  resolved to a script function: ' + $scriptCalls)
Write-Host ('  resolved to a cmdlet/alias/external command: ' + $builtinCalls)

# Sanity: the gate must be looking at a real script, not an empty AST. A harness
# this size defines many functions and invokes many commands; if either count is
# implausibly low the gate is broken and must not report PASS.
if ($defined.Count -lt 40 -or @($cmds).Count -lt 200) {
    Write-Host ('FAIL command-resolution: implausibly small AST (functions=' + $defined.Count + ' commands=' + @($cmds).Count + '); the gate is not seeing the whole script, so it cannot vouch for it')
    Write-Host 'RESULT: FAIL (command resolution)'
    exit 1
}

# The two functions whose deletion motivated this gate must be present.
foreach ($must in @('Cleanup', 'Get-Project-Facts', 'Main-Flow', 'Get-GitBlobId', 'Select-OwnedLeftovers', 'Invoke-ArgvBounded', 'Format-Argv', 'Resolve-ExecutionRoute', 'Assert-ProvenancePins', 'Generation-WaitTerminal')) {
    if (-not $defined.ContainsKey($must)) {
        Write-Host ('FAIL command-resolution: required helper is not defined | ' + $must)
        $unresolved += ('missing definition: ' + $must)
    }
}

if ($unresolved.Count -gt 0) {
    foreach ($u in ($unresolved | Sort-Object -Unique)) { Write-Host ('FAIL unresolved command: ' + $u) }
    Write-Host ('RESULT: FAIL (' + @($unresolved | Sort-Object -Unique).Count + ' unresolved command name(s))')
    exit 1
}
Write-Host 'RESULT: PASS (every command name resolves to a script function or an existing cmdlet/external command)'
exit 0
