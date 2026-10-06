# Native Windows entry point. WSL translates only this script path using wslpath.
[CmdletBinding(DefaultParameterSetName = 'Run')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Run')]
    [ValidateSet('build', 'test', 'dev', 'bundle', 'capabilities')][string]$Task,
    [Parameter(ParameterSetName = 'Run')]
    [ValidateSet('debug', 'release')][string]$Profile = 'debug',
    [Parameter(ParameterSetName = 'Run')][switch]$Offline,
    [Parameter(ParameterSetName = 'Run')]
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$BundleVersion,
    # capabilities only: optional barcode-fixture check through an external oracle.
    [Parameter(ParameterSetName = 'Run')][string]$FixturesDir,
    [Parameter(ParameterSetName = 'Run')][string]$Verifier,
    [Parameter(ParameterSetName = 'Run')][string]$VerifierInterpreter,
    [Parameter(Mandatory, ParameterSetName = 'Bindings')][switch]$GenerateBindings
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
if ($env:OS -ne 'Windows_NT') { throw 'Use Windows PowerShell, including from WSL interop.' }
$repo = Split-Path -Parent $PSScriptRoot
$ui = Join-Path $repo 'apps\desktop\ui'
# The checkout is on NTFS. node_modules is installed by Windows pnpm only;
# Linux checks use an ext4 target and exclude this Windows host crate.
$env:CARGO_TARGET_DIR = Join-Path $repo 'target-windows'
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:APPDATA\npm;$env:ProgramFiles\nodejs;$env:Path"
function Invoke-Native {
    param([string]$Executable, [string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE" }
}
$timer = [Diagnostics.Stopwatch]::StartNew()
Push-Location $repo
try {
    Invoke-Native cargo @('--version')
    Invoke-Native rustc @('--version')
    if ($GenerateBindings) {
        $env:AERODIRECTOR_GENERATE_BINDINGS = '1'
        try { Invoke-Native cargo @('test', '-p', 'aerodirector', 'generated_bindings_match') }
        finally { Remove-Item Env:AERODIRECTOR_GENERATE_BINDINGS -ErrorAction SilentlyContinue }
        return
    }
    if ($BundleVersion -and $Task -ne 'bundle') { throw '-BundleVersion is only valid for bundle.' }
    if ($Offline -and $Task -ne 'bundle') { throw '-Offline is only valid for bundle.' }
    if (($FixturesDir -or $Verifier -or $VerifierInterpreter) -and $Task -ne 'capabilities') { throw '-FixturesDir/-Verifier/-VerifierInterpreter are only valid for capabilities.' }
    if ([bool]$FixturesDir -ne [bool]$Verifier) { throw '-FixturesDir and -Verifier must be given together.' }
    if ($Task -eq 'capabilities') {
        # SP-02: validate codec routes with the FFmpeg on PATH; report and log
        # are created new under the Windows target directory.
        $outDir = Join-Path $env:CARGO_TARGET_DIR 'capabilities'
        $null = New-Item -ItemType Directory -Force $outDir
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $capArgs = @('run', '-p', 'aero-media', '--bin', 'aero-capabilities', '--locked')
        if ($Profile -eq 'release') { $capArgs += '--release' }
        $capArgs += @('--', '--out', (Join-Path $outDir "SP-02-capabilities-$stamp.json"), '--log', (Join-Path $outDir "SP-02-capabilities-$stamp.log"))
        if ($FixturesDir) { $capArgs += @('--verify-fixtures', $FixturesDir, '--verifier', $Verifier) }
        if ($VerifierInterpreter) { $capArgs += @('--verifier-interpreter', $VerifierInterpreter) }
        Invoke-Native cargo $capArgs
        Write-Host "Capability report and log: $outDir (stamp $stamp)"
        return
    }
    Push-Location $ui
    try {
        Invoke-Native pnpm @('install', '--frozen-lockfile')
        Invoke-Native pnpm @('typecheck')
        Invoke-Native pnpm @('lint')
    } finally { Pop-Location }
    if ($Task -eq 'test') {
        # Debug host tests embed the frontend too; build it before cargo test.
        Push-Location $ui
        try { Invoke-Native pnpm @('build') } finally { Pop-Location }
        $cargoArgs = @('test', '--workspace', '--all-targets', '--locked')
        if ($Profile -eq 'release') { $cargoArgs += '--release' }
        Invoke-Native cargo $cargoArgs
        Invoke-Native cargo @('clippy', '--workspace', '--all-targets', '--locked', '--', '-D', 'warnings')
    } else {
        Push-Location (Join-Path $repo 'apps\desktop')
        try {
            $cli = Join-Path $ui 'node_modules\.bin\tauri.cmd'
            $cliArgs = @()
            if ($Task -eq 'dev') {
                $cliArgs += 'dev'
                if ($Profile -eq 'release') { $cliArgs += '--release' }
            } else {
                $cliArgs += 'build'
                if ($Profile -eq 'debug') { $cliArgs += '--debug' }
                if ($Task -eq 'build') { $cliArgs += '--no-bundle' }
                else { $cliArgs += @('--bundles', 'nsis') }
                if ($Offline) { $cliArgs += @('--config', 'tauri.offline.conf.json') }
                if ($BundleVersion) {
                    $overlay = Join-Path $env:CARGO_TARGET_DIR 'sp01-version.json'
                    $null = New-Item -ItemType Directory -Force $env:CARGO_TARGET_DIR
                    [IO.File]::WriteAllText($overlay, (@{version = $BundleVersion} | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
                    $cliArgs += @('--config', $overlay)
                }
                $cliArgs += @('--', '--locked')
            }
            Invoke-Native $cli $cliArgs
        } finally {
            if ($BundleVersion -and (Test-Path -LiteralPath $overlay)) { Remove-Item -LiteralPath $overlay }
            Pop-Location
        }
    }
} finally {
    Pop-Location
    $timer.Stop()
    Write-Host ("Windows task elapsed: {0:N2} s" -f $timer.Elapsed.TotalSeconds)
}
