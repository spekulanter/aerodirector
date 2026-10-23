# Regression: Timeline-SeekIntoClip post-click JSON shape guard.
# Extracts the function from native-ui-smoke.ps1 via the AST and drives it with a
# stubbed Dom; no app, CDP or network needed.  Exit 0 = pass, 1 = fail.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$smoke = Join-Path $PSScriptRoot 'native-ui-smoke.ps1'
$errs = $null; $tokens = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($smoke, [ref]$tokens, [ref]$errs)
if ($errs.Count -gt 0) { Write-Host 'FAIL: smoke script has parse errors'; exit 1 }
$fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Timeline-SeekIntoClip' }, $true)
if ($null -eq $fn) { Write-Host 'FAIL: Timeline-SeekIntoClip not found'; exit 1 }
# $PSScriptRoot is empty inside a created scriptblock; pin it to this directory.
$fnText = $fn.Extent.Text.Replace('$PSScriptRoot', "'" + $PSScriptRoot.Replace("'", "''") + "'")
. ([scriptblock]::Create($fnText))
$script:projectGridFlicks = 1
$pfpsNum = 30; $pfpsDen = 1

$script:readCalls = 0
$script:postRaw = $null
function Dom($js) {
    if ($js -like '*return !!clips*') { return $true }
    if ($js -like '*StatusMono*') { return '00:00:00:00' }
    if ($js -like '(function(){var ct=*') { return '500' }
    if ($js -like '*runDispatchPipelineWithRate*') { return '{"ok":true,"targetFrame":500,"midpoint":500,"clientX":10}' }
    $script:readCalls++
    if ($script:readCalls -eq 1) { return '{"playhead":100,"clipStart":0,"clipEnd":1000,"clipLeft":0,"clipWidth":200,"playheadX":5}' }
    return $script:postRaw
}

$cases = @(
    @{ name = 'null';             raw = $null;                    reason = 'post-click-dom-null' },
    @{ name = 'empty-string';     raw = '';                       reason = 'post-click-dom-null' },
    @{ name = 'malformed';        raw = '{not json';              reason = 'post-click-json-parse-failed' },
    @{ name = 'json-null';        raw = 'null';                   reason = 'post-click-json-shape-invalid' },
    @{ name = 'empty-array';      raw = '[]';                     reason = 'post-click-json-shape-invalid' },
    @{ name = 'array-of-object';  raw = '[{"playhead":500,"clipStart":0,"clipEnd":1000}]'; reason = 'post-click-json-shape-invalid' },
    @{ name = 'empty-object';     raw = '{}';                     reason = 'post-click-json-shape-invalid' },
    @{ name = 'string';           raw = '"hello"';                reason = 'post-click-json-shape-invalid' },
    @{ name = 'number';           raw = '42';                     reason = 'post-click-json-shape-invalid' },
    @{ name = 'boolean';          raw = 'true';                   reason = 'post-click-json-shape-invalid' },
    @{ name = 'explicit-error';   raw = '{"error":"no-clip"}';    reason = 'no-clip' },
    @{ name = 'error-unsafe';     raw = '{"error":"C:\\secret\\x"}'; reason = 'post-click-error-invalid' },
    @{ name = 'error-object';     raw = '{"error":{"a":1}}';      reason = 'post-click-error-invalid' },
    @{ name = 'string-fields';    raw = '{"playhead":"500","clipStart":"0","clipEnd":"1000"}'; reason = 'post-click-json-shape-invalid' },
    @{ name = 'missing-fields';   raw = '{"playhead":500}';       reason = 'missing-data-attrs' },
    @{ name = 'valid-geometry';   raw = '{"playhead":500,"clipStart":0,"clipEnd":1000,"clipLeft":0,"clipWidth":200,"playheadX":100}'; reason = $null }
)
$fail = 0
foreach ($c in $cases) {
    $script:readCalls = 0
    $script:postRaw = $c.raw
    $out = Timeline-SeekIntoClip 0
    $r = $out | ConvertFrom-Json
    if ($null -eq $c.reason) {
        $good = ($r.ok -eq $true -and $r.temporalInterior -eq $true -and $r.playhead -eq 500 -and $r.clipWidth -eq 200 -and $r.playheadX -eq 100)
    } else {
        $good = ($r.ok -eq $false -and $r.reason -eq $c.reason)
    }
    if ($out -match 'secret|Exception|\\\\') { $good = $false }
    if ($good) { Write-Host ('PASS ' + $c.name) } else { Write-Host ('FAIL ' + $c.name + ' => ' + $out); $fail++ }
}
if ($fail -gt 0) { Write-Host ("FAILED: $fail case(s)"); exit 1 }
Write-Host ('OK: ' + $cases.Count + ' cases'); exit 0
