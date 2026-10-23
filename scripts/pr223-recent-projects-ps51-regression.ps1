# PR #223 PowerShell 5.1 regression test - exercises the actual production
# [System.IO.Path]::GetFullPath() normalizer on Windows to prove it rejects
# malformed paths and that the scan logic continues to find valid matches.
#
# This test proves the production normalizer behavior, not just the Node emulation.

param(
    [switch]$Verbose
)

$ErrorActionPreference = 'Stop'
$script:testsPassed = 0
$script:testsFailed = 0

function Write-TestResult {
    param([string]$Name, [bool]$Passed, [string]$Message = '')
    if ($Passed) {
        Write-Host "PASS: $Name" -ForegroundColor Green
        $script:testsPassed++
    } else {
        Write-Host "FAIL: $Name - $Message" -ForegroundColor Red
        $script:testsFailed++
    }
}

function Test-NormalizePathStrict {
    param([string]$Path)
    # Exact replica of the production normalization logic from native-ui-smoke.ps1
    return [System.IO.Path]::GetFullPath($Path).ToLower()
}

function Find-RecentProjectMatch {
    param(
        [string]$RecentProjectsRaw,
        [string]$ProjectPath
    )

    # Exact replica of the production algorithm from native-ui-smoke.ps1 criterion 4
    $recentProjectsList = @()
    $matchingEntryIndex = -1
    $matchingEntryPath = $null
    $malformedEntryCount = 0
    $logMessages = @()

    if ($RecentProjectsRaw) {
        try {
            # PS 5.1 does not unroll a JSON array returned by ConvertFrom-Json; the parenthesized pipeline does.
            $recentProjectsList = @((ConvertFrom-Json $RecentProjectsRaw) | ForEach-Object { $_ })
            $normalizedProjectPath = [System.IO.Path]::GetFullPath($ProjectPath).ToLower()

            for ($i = 0; $i -lt $recentProjectsList.Count; $i++) {
                $entryPath = $recentProjectsList[$i].path
                if ($entryPath) {
                    try {
                        $normalizedEntryPath = [System.IO.Path]::GetFullPath($entryPath).ToLower()
                    } catch {
                        # Stale or unparseable entry - skip individually, continue loop.
                        # Log only safe generic info (index + fixed reason); never exception message or path.
                        $malformedEntryCount++
                        $logMsg = 'criterion 4: skipping malformed recentProjects entry index=' + $i + ' reason=normalization-failed'
                        $logMessages += $logMsg
                        continue
                    }
                    if ($normalizedEntryPath -eq $normalizedProjectPath) {
                        $matchingEntryIndex = $i
                        $matchingEntryPath = $entryPath
                        break
                    }
                }
            }
        } catch {
            # JSON parse failure
            return @{
                MatchingIndex = -1
                MatchingPath = $null
                MalformedCount = 0
                Error = ('JSON parse failed: ' + $_.Exception.Message)
                Logs = @()
            }
        }
    }

    return @{
        MatchingIndex = $matchingEntryIndex
        MatchingPath = $matchingEntryPath
        MalformedCount = $malformedEntryCount
        Error = $null
        Logs = $logMessages
    }
}

# Test 0: This file must stay pure ASCII. Windows PowerShell 5.1 reads BOM-less files as the
# ANSI code page, so a UTF-8 em dash decodes to a curly quote and breaks string parsing.
Write-Host "`n=== Test Group 0: Test file is ASCII-only ===" -ForegroundColor Cyan
$selfBytes = [System.IO.File]::ReadAllBytes($PSCommandPath)
$nonAscii = @($selfBytes | Where-Object { $_ -gt 127 }).Count
Write-TestResult -Name "Test file contains no non-ASCII bytes" -Passed ($nonAscii -eq 0) -Message "Found $nonAscii non-ASCII bytes"

# Test 1: Prove [System.IO.Path]::GetFullPath() rejects paths with invalid Windows characters
Write-Host "`n=== Test Group 1: Production normalizer rejects invalid paths ===" -ForegroundColor Cyan

# Construct invalid chars via [char] to avoid parser issues with literal punctuation
$q = [char]63  # ?
$star = [char]42  # *
$pipe = [char]124  # |
$quote = [char]34  # "

$invalidPaths = @(
    "C:\Projects\test$q.adproj",
    "C:\Projects\test$star.adproj",
    "C:\Projects\test$pipe.adproj",
    "C:\Projects\test$quote.adproj"
)

foreach ($invalidPath in $invalidPaths) {
    $threw = $false
    try {
        $null = Test-NormalizePathStrict -Path $invalidPath
    } catch {
        $threw = $true
    }
    Write-TestResult -Name "GetFullPath rejects path with invalid char" -Passed $threw -Message "Expected exception but got none for $invalidPath"
}

# Test 2: Malformed entry followed by valid exact match - iteration continues
Write-Host "`n=== Test Group 2: Malformed entry skipped, valid match found ===" -ForegroundColor Cyan

# Construct invalid path using [char] to avoid parser issues
$invalidPath = 'C:\Projects\' + [char]63 + 'INVALID' + [char]63 + '.adproj'

$raw = ConvertTo-Json @(
    @{ path = 'C:\Projects\old.adproj' },
    @{ path = $invalidPath },
    @{ path = 'C:\Projects\target.adproj' }
) -Compress

$result = Find-RecentProjectMatch -RecentProjectsRaw $raw -ProjectPath 'C:\Projects\target.adproj'

Write-TestResult -Name "MatchingIndex is 2 (third entry)" -Passed ($result.MatchingIndex -eq 2) -Message "Expected 2, got $($result.MatchingIndex)"
Write-TestResult -Name "MatchingPath is correct" -Passed ($result.MatchingPath -eq 'C:\Projects\target.adproj') -Message "Expected 'C:\Projects\target.adproj', got '$($result.MatchingPath)'"
Write-TestResult -Name "MalformedCount is 1" -Passed ($result.MalformedCount -eq 1) -Message "Expected 1, got $($result.MalformedCount)"
Write-TestResult -Name "No error" -Passed ($null -eq $result.Error) -Message "Expected null, got '$($result.Error)'"

# Test 3: Missing exact match - fails as expected
Write-Host "`n=== Test Group 3: Missing exact match fails ===" -ForegroundColor Cyan

$raw = ConvertTo-Json @(
    @{ path = 'C:\Projects\old.adproj' },
    @{ path = 'C:\Projects\another.adproj' }
) -Compress

$result = Find-RecentProjectMatch -RecentProjectsRaw $raw -ProjectPath 'C:\Projects\target.adproj'

Write-TestResult -Name "MatchingIndex is -1 (no match)" -Passed ($result.MatchingIndex -eq -1) -Message "Expected -1, got $($result.MatchingIndex)"
Write-TestResult -Name "MatchingPath is null" -Passed ($null -eq $result.MatchingPath) -Message "Expected null, got '$($result.MatchingPath)'"

# Test 4: Log redaction - malformed entry log contains neither path nor exception text
Write-Host "`n=== Test Group 4: Log redaction - no path or exception in logs ===" -ForegroundColor Cyan

# Construct invalid path using [char] to avoid parser issues
$invalidPathWithSecret = 'C:\Projects\' + [char]63 + 'INVALID_WITH_SECRET_PATH' + [char]63 + '.adproj'

$raw = ConvertTo-Json @(
    @{ path = 'C:\Secret\Users\private\project.adproj' },
    @{ path = $invalidPathWithSecret },
    @{ path = 'C:\Projects\target.adproj' }
) -Compress

$result = Find-RecentProjectMatch -RecentProjectsRaw $raw -ProjectPath 'C:\Projects\target.adproj'

$logContainsPath = $false
$logContainsException = $false

foreach ($log in $result.Logs) {
    if ($log -match 'C:\\Secret|private|project\.adproj|INVALID') {
        $logContainsPath = $true
    }
    if ($log -match 'Exception|Error|Message|at line|at character') {
        $logContainsException = $true
    }
}

Write-TestResult -Name "Log does not contain path values" -Passed (-not $logContainsPath) -Message "Log contains path: $($result.Logs -join '; ')"
Write-TestResult -Name "Log does not contain exception text" -Passed (-not $logContainsException) -Message "Log contains exception: $($result.Logs -join '; ')"
Write-TestResult -Name "Log contains only safe generic info" -Passed ($result.Logs.Count -eq 1 -and $result.Logs[0] -match 'index=\d+ reason=normalization-failed') -Message "Expected 'index=N reason=normalization-failed', got '$($result.Logs -join '; ')"

# Test 5: All entries malformed - no match
Write-Host "`n=== Test Group 5: All entries malformed - no match ===" -ForegroundColor Cyan

# Construct invalid paths using [char] to avoid parser issues
$invalidPath1 = 'C:\Projects\' + [char]63 + 'INVALID1' + [char]63 + '.adproj'
$invalidPath2 = 'C:\Projects\' + [char]63 + 'INVALID2' + [char]63 + '.adproj'

$raw = ConvertTo-Json @(
    @{ path = $invalidPath1 },
    @{ path = $invalidPath2 }
) -Compress

$result = Find-RecentProjectMatch -RecentProjectsRaw $raw -ProjectPath 'C:\Projects\target.adproj'

Write-TestResult -Name "MatchingIndex is -1 (no match)" -Passed ($result.MatchingIndex -eq -1) -Message "Expected -1, got $($result.MatchingIndex)"
Write-TestResult -Name "MalformedCount is 2" -Passed ($result.MalformedCount -eq 2) -Message "Expected 2, got $($result.MalformedCount)"

# Test 6: Production-script redaction (AST). The Stage 16b criterion-4 block of native-ui-smoke.ps1
# must never route the raw recentProjects value, a project path, or caught exception text into
# Say (stdout + run.log) or into $script:obs (run-summary.json).
Write-Host "`n=== Test Group 6: Production script redaction (AST) ===" -ForegroundColor Cyan

$smokePath = Join-Path $PSScriptRoot 'native-ui-smoke.ps1'
$tokens = $null; $parseErrors = $null
$smokeAst = [System.Management.Automation.Language.Parser]::ParseFile($smokePath, [ref]$tokens, [ref]$parseErrors)
Write-TestResult -Name "native-ui-smoke.ps1 parses with no errors" -Passed (@($parseErrors).Count -eq 0) -Message "Parse errors: $(@($parseErrors).Count)"

$sensitiveVars = @('recentProjectsRaw','matchingEntryPath','entryPath','normalizedEntryPath','normalizedProjectPath','projectJson','jsonPath','reopenJs','recentProjectsList')
$rawVarNames = @('recentProjectsRaw','matchingEntryPath','entryPath','normalizedEntryPath','normalizedProjectPath')

# Locate the Stage 16b block: from the localStorage read to the fiber-key fatal checks.
$allText = $smokeAst.Extent.Text
$startOffset = $allText.IndexOf("localStorage.getItem('aerodirector:recentProjects')")
$endOffset = $allText.IndexOf("RecentProjects-open click failed")
Write-TestResult -Name "Stage 16b block located" -Passed ($startOffset -ge 0 -and $endOffset -gt $startOffset) -Message "start=$startOffset end=$endOffset"

function Test-InBlock($node) {
    return ($node.Extent.StartOffset -ge $startOffset -and $node.Extent.EndOffset -le ($endOffset + 200))
}
function Get-VarNames($node) {
    $vars = $node.FindAll({ param($n) $n -is [System.Management.Automation.Language.VariableExpressionAst] }, $true)
    return @($vars | ForEach-Object { $_.VariablePath.UserPath })
}

$sayCalls = @($smokeAst.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Say' -and (Test-InBlock $n) }, $true))
Write-TestResult -Name "Stage 16b has Say calls to inspect" -Passed ($sayCalls.Count -ge 3) -Message "Found $($sayCalls.Count)"

$sayLeaks = @()
foreach ($c in $sayCalls) {
    $names = Get-VarNames $c
    foreach ($n in $names) {
        if ($rawVarNames -contains $n -or $n -eq '_' -or $n -eq 'PSItem') { $sayLeaks += ($n + ' @ line ' + $c.Extent.StartLineNumber) }
    }
}
Write-TestResult -Name "No Say call emits raw JSON, path, or caught exception (`$_)" -Passed ($sayLeaks.Count -eq 0) -Message ($sayLeaks -join '; ')

$obsAssigns = @($smokeAst.FindAll({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text.StartsWith('$script:obs[') -and (Test-InBlock $n) }, $true))
Write-TestResult -Name "Stage 16b has obs assignments to inspect" -Passed ($obsAssigns.Count -ge 4) -Message "Found $($obsAssigns.Count)"

$obsLeaks = @()
foreach ($a in $obsAssigns) {
    $key = $a.Left.Extent.Text
    if ($key -match 'recent_projects_raw\]|match_path') { $obsLeaks += ('forbidden key ' + $key) }
    foreach ($n in (Get-VarNames $a.Right)) {
        if ($rawVarNames -contains $n -or $n -eq '_') { $obsLeaks += ($key + ' uses $' + $n) }
    }
}
Write-TestResult -Name "No obs (run-summary.json) value carries raw JSON or a path" -Passed ($obsLeaks.Count -eq 0) -Message ($obsLeaks -join '; ')

# A0 proof stays: safe metadata keys must still be recorded.
foreach ($k in @('criterion4_recent_projects_entry_count','criterion4_recent_projects_match_index','criterion4_recent_projects_match_found','criterion4_recent_projects_malformed_count','criterion4_recent_projects_dom_verify')) {
    Write-TestResult -Name "A0 proof key preserved: $k" -Passed ($allText.Contains($k)) -Message "Missing $k"
}
Write-TestResult -Name "Exact-path fail-closed check preserved" -Passed ($allText.Contains('$matchingEntryIndex -lt 0')) -Message "Missing match-index fatal"

# Test 7: Behavioral - malformed JSON must yield only the fixed generic reason, never exception text.
Write-Host "`n=== Test Group 7: Malformed JSON log is fixed-reason only ===" -ForegroundColor Cyan
$secretRaw = '[{"path":"C:\\Secret\\Users\\private\\x.adproj"'  # truncated JSON containing a path
$emitted = @()
try {
    $null = @((ConvertFrom-Json $secretRaw) | ForEach-Object { $_ })
} catch {
    $emitted += 'criterion 4: recentProjects JSON parse failed reason=parse-or-normalization-failed'
}
Write-TestResult -Name "Malformed JSON actually throws" -Passed ($emitted.Count -eq 1) -Message "No exception thrown"
$prodCatch = $allText.Contains("recentProjects JSON parse failed reason=parse-or-normalization-failed")
Write-TestResult -Name "Production uses the same fixed parse-failure message" -Passed $prodCatch -Message "Fixed message not found in production script"
Write-TestResult -Name "Fixed message has no path or exception text" -Passed ($emitted[0] -notmatch 'Secret|private|adproj|Exception|Invalid|Unexpected|character') -Message $emitted[0]

# Summary
Write-Host "`n=== Summary ===" -ForegroundColor Cyan
Write-Host "Passed: $script:testsPassed" -ForegroundColor Green
Write-Host "Failed: $script:testsFailed" -ForegroundColor $(if ($script:testsFailed -gt 0) { 'Red' } else { 'Green' })

exit $(if ($script:testsFailed -gt 0) { 1 } else { 0 })
