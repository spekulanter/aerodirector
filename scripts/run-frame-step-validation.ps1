# Frame-step validation harness for PR #61
# Two-step process:
#   1. Run frozen native-ui-smoke.ps1 to create timeline
#   2. Run frame-step-validation.ps1 to test frame stepping
#
# Usage: powershell.exe -File scripts/run-frame-step-validation.ps1
#
# Evidence: /mnt/c/dev/aerodirector-reviews/frame-step-gui-20261009/

$ErrorActionPreference = 'Continue'

$repo = 'C:\dev\aerodirector-wt\frame-step-gui-20261009'
$exe = 'C:\dev\aerodirector-wt\native-product-pr61-build\target-windows\debug\aerodirector.exe'
$cdpPort = 9361
$evidenceBase = 'C:\dev\aerodirector-reviews\frame-step-gui-20261009'
$targetDir = 'C:\dev\aerodirector-wt\native-product-pr61-build\target-windows'

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$runRoot = Join-Path $evidenceBase "run-$stamp"

Write-Host "Frame-Step Validation Harness for PR #61"
Write-Host "Date: $stamp"
Write-Host "Exe: $exe"
Write-Host "CDP Port: $cdpPort"
Write-Host "Evidence: $runRoot"
Write-Host ""

# Step 1: Run frozen harness to create timeline
Write-Host "[Step 1/2] Running native-ui-smoke to create timeline..."
Write-Host ""

$smokeScript = Join-Path $repo 'scripts\native-ui-smoke.ps1'
$smokeArgs = "-ExePath '$exe' -CdpPort $cdpPort -TargetDir '$targetDir' -RunRoot '$runRoot'"

$smokeLog = Join-Path $runRoot 'smoke-harness.log'
$smokeCommand = "& '$smokeScript' $smokeArgs 2>&1 | Tee-Object -FilePath '$smokeLog'"

try {
    Invoke-Expression $smokeCommand
    if ($LASTEXITCODE -ne 0) {
        Write-Error "native-ui-smoke failed with exit code $LASTEXITCODE"
        exit 1
    }
} catch {
    Write-Error "native-ui-smoke failed: $_"
    exit 1
}

Write-Host ""
Write-Host "[OK] Timeline created"
Write-Host ""

# Step 2: Run frame-step validation
Write-Host "[Step 2/2] Running frame-step validation..."
Write-Host ""

$validationScript = Join-Path $repo 'scripts\frame-step-validation.ps1'
$validationLog = Join-Path $runRoot 'frame-step-validation-wrapper.log'

try {
    & $validationScript -CdpPort $cdpPort -EvidenceDir $runRoot 2>&1 | Tee-Object -FilePath $validationLog
    $validationExit = $LASTEXITCODE
} catch {
    Write-Error "frame-step-validation failed: $_"
    exit 1
}

Write-Host ""
Write-Host "=== Harness Complete ==="
Write-Host "Evidence: $runRoot"
Write-Host ""

if ($validationExit -eq 0) {
    Write-Host "[OK] ALL TESTS PASSED"
} else {
    Write-Host "[FAIL] SOME TESTS FAILED"
}

exit $validationExit