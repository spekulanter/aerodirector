# Deterministic tests for Get-ExeProvenance (smoke-provenance.ps1).
# Exercises the actual helper with three scenarios using a self-contained
# temporary dummy file (never SKIPs, never depends on external binaries):
#   1. Supplied exe with explicit SourceRevision
#   2. Supplied exe without SourceRevision (PS 5.1 preserves $null as JSON null)
#   3. Built exe using repo head
# No UIA/CDP, no build, no GUI. Windows PowerShell 5.1.

$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $scriptRoot 'smoke-provenance.ps1')

# Create a self-contained dummy file so the test never depends on external
# binaries and never SKIPs silently. The file is deleted in a finally block.
$dummyDir = Join-Path $env:TEMP ('smoke-prov-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$dummyExe = Join-Path $dummyDir 'dummy.exe'
try {
    [void](New-Item -ItemType Directory -Path $dummyDir -Force)
    # Write a deterministic 256-byte payload so the hash and size are stable
    # within this run (Get-FileHash reads the actual bytes).
    $bytes = New-Object byte[] 256
    for ($i = 0; $i -lt 256; $i++) { $bytes[$i] = [byte]($i % 256) }
    [System.IO.File]::WriteAllBytes($dummyExe, $bytes)

    $expectedHash = (Get-FileHash -LiteralPath $dummyExe -Algorithm SHA256).Hash.ToLowerInvariant()
    $expectedSize = [long]256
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
    $r1 = Get-ExeProvenance -ExePath $dummyExe -IsBuilt:$false -SourceRevision 'abc123def456'
    Check 'T1 exe_sha256 matches' ($r1['exe_sha256'] -eq $expectedHash)
    Check 'T1 exe_size_bytes matches' ($r1['exe_size_bytes'] -eq $expectedSize)
    Check 'T1 exe_provenance is supplied' ($r1['exe_provenance'] -eq 'supplied')
    Check 'T1 source_revision is explicit' ($r1['source_revision'] -eq 'abc123def456')

    # Test 2: supplied exe without SourceRevision (PS 5.1 preserves $null as JSON null)
    $r2 = Get-ExeProvenance -ExePath $dummyExe -IsBuilt:$false
    Check 'T2 exe_sha256 matches' ($r2['exe_sha256'] -eq $expectedHash)
    Check 'T2 exe_size_bytes matches' ($r2['exe_size_bytes'] -eq $expectedSize)
    Check 'T2 exe_provenance is supplied' ($r2['exe_provenance'] -eq 'supplied')
    Check 'T2 source_revision is null' ($null -eq $r2['source_revision'])
    $j2 = $r2 | ConvertTo-Json -Compress
    Check 'T2 JSON contains source_revision as null' ($j2 -match '"source_revision":null')

    # Test 3: built exe using repo head
    $repoHead = 'deadbeef0123456789abcdef0123456789abcdef'
    $r3 = Get-ExeProvenance -ExePath $dummyExe -IsBuilt:$true -RepoHead $repoHead
    Check 'T3 exe_sha256 matches' ($r3['exe_sha256'] -eq $expectedHash)
    Check 'T3 exe_size_bytes matches' ($r3['exe_size_bytes'] -eq $expectedSize)
    Check 'T3 exe_provenance is built-by-this-run' ($r3['exe_provenance'] -eq 'built-by-this-run')
    Check 'T3 source_revision is repo head' ($r3['source_revision'] -eq $repoHead)

    # Test 4: built exe with empty RepoHead must throw (fail-safe)
    $threw4 = $false
    try {
        $r4 = Get-ExeProvenance -ExePath $dummyExe -IsBuilt:$true -RepoHead ''
    } catch {
        $threw4 = $true
    }
    Check 'T4 built exe with empty RepoHead throws' $threw4

    # Test 5: built exe with whitespace-only RepoHead must throw (fail-safe)
    $threw5 = $false
    try {
        $r5 = Get-ExeProvenance -ExePath $dummyExe -IsBuilt:$true -RepoHead '   '
    } catch {
        $threw5 = $true
    }
    Check 'T5 built exe with whitespace RepoHead throws' $threw5

    # Test 6: built exe with 'unknown' RepoHead must throw (fail-safe)
    $threw6 = $false
    try {
        $r6 = Get-ExeProvenance -ExePath $dummyExe -IsBuilt:$true -RepoHead 'unknown'
    } catch {
        $threw6 = $true
    }
    Check 'T6 built exe with unknown RepoHead throws' $threw6

    Write-Host ('')
    Write-Host ('SUMMARY: pass=' + $pass + ' fail=' + $fail)
    if ($fail -gt 0) { exit 1 }
    exit 0
} finally {
    if (Test-Path -LiteralPath $dummyDir) {
        Remove-Item -LiteralPath $dummyDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
