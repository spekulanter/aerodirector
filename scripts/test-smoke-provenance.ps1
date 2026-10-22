# Deterministic tests for Get-ExeProvenance (smoke-provenance.ps1).
# Exercises the actual helper with three scenarios:
#   1. Supplied exe with explicit SourceRevision
#   2. Supplied exe without SourceRevision (PS 5.1 drops $null from JSON)
#   3. Built exe using repo head
# No UIA/CDP, no build, no GUI. Windows PowerShell 5.1.

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptRoot 'smoke-provenance.ps1')

$exePath = 'C:\dev\aerodirector-custom-protocol\target-windows\x86_64-pc-windows-msvc\debug\aerodirector.exe'
if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    Write-Host ('SKIP: test exe not found: ' + $exePath)
    exit 0
}

$expectedHash = (Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash.ToLowerInvariant()
$expectedSize = (Get-Item -LiteralPath $exePath).Length
$pass = 0
$fail = 0

function Check($name, $cond) {
    if ($cond) {
        Write-Host ('PASS: ' + $name)
        $script:pass++
    } else {
        Write-Host ('FAIL: ' + $name)
        $script:fail++
    }
}

# Test 1: supplied exe with explicit SourceRevision
$r1 = Get-ExeProvenance -ExePath $exePath -IsBuilt:$false -SourceRevision 'abc123def456'
Check 'T1 exe_sha256 matches' ($r1['exe_sha256'] -eq $expectedHash)
Check 'T1 exe_size_bytes matches' ($r1['exe_size_bytes'] -eq $expectedSize)
Check 'T1 exe_provenance is supplied' ($r1['exe_provenance'] -eq 'supplied')
Check 'T1 source_revision is explicit' ($r1['source_revision'] -eq 'abc123def456')

# Test 2: supplied exe without SourceRevision (PS 5.1 drops $null from JSON)
$r2 = Get-ExeProvenance -ExePath $exePath -IsBuilt:$false
Check 'T2 exe_sha256 matches' ($r2['exe_sha256'] -eq $expectedHash)
Check 'T2 exe_size_bytes matches' ($r2['exe_size_bytes'] -eq $expectedSize)
Check 'T2 exe_provenance is supplied' ($r2['exe_provenance'] -eq 'supplied')
Check 'T2 source_revision is null' ($null -eq $r2['source_revision'])
$j2 = $r2 | ConvertTo-Json -Compress
Check 'T2 JSON omits source_revision key' ($j2 -notmatch 'source_revision')

# Test 3: built exe using repo head
$repoHead = 'deadbeef0123456789abcdef0123456789abcdef'
$r3 = Get-ExeProvenance -ExePath $exePath -IsBuilt:$true -RepoHead $repoHead
Check 'T3 exe_sha256 matches' ($r3['exe_sha256'] -eq $expectedHash)
Check 'T3 exe_size_bytes matches' ($r3['exe_size_bytes'] -eq $expectedSize)
Check 'T3 exe_provenance is built-by-this-run' ($r3['exe_provenance'] -eq 'built-by-this-run')
Check 'T3 source_revision is repo head' ($r3['source_revision'] -eq $repoHead)

Write-Host ('')
Write-Host ('SUMMARY: pass=' + $pass + ' fail=' + $fail)
if ($fail -gt 0) { exit 1 }
exit 0
