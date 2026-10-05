[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$Installer,
    [Parameter(Mandatory)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$UpgradeInstaller,
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$InitialVersion = '0.1.0',
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$UpgradeVersion = '0.1.1'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($elevated) { throw 'Run verification from a non-elevated per-user session.' }
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$UpgradeInstaller = (Resolve-Path -LiteralPath $UpgradeInstaller).Path
if ($InitialVersion -eq $UpgradeVersion) { throw 'Upgrade must change the version.' }
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$reportPath = Join-Path $repo 'target-windows\sp01-verification.json'
Start-Transcript -Path (Join-Path $repo 'target-windows\sp01-verify.log') -Force
$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
function Get-AppRegistration {
    @(Get-ChildItem $uninstallRoot | ForEach-Object { Get-ItemProperty $_.PSPath } |
        Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq 'AeroDirector' })
}
if (@(Get-AppRegistration).Count) { throw 'AeroDirector is already installed. Refusing to touch an existing installation.' }
$verificationRoot = Join-Path $env:LOCALAPPDATA ('AeroDirector-SP01-' + [Guid]::NewGuid().ToString('N'))
$dataRoot = Join-Path $env:LOCALAPPDATA 'studio.aerodirector.desktop'
$marker = Join-Path $dataRoot 'logs\startup.log'
$cleanPath = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\Wbem"
function Invoke-Installer {
    param([string]$Executable, [string]$Directory)
    # NSIS /D is deliberately the final, unquoted argument, even with spaces.
    # FileName is separate from argv; no command shell is involved.
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $Executable
    $info.Arguments = '/S /D=' + $Directory
    $info.UseShellExecute = $false
    $info.EnvironmentVariables['PATH'] = $cleanPath
    $process = [Diagnostics.Process]::Start($info)
    if (-not $process.WaitForExit(120000)) { throw 'Installer timed out.' }
    if ($process.ExitCode -ne 0) { throw "Installer exited $($process.ExitCode)." }
    $registration = @(Get-AppRegistration)
    if ($registration.Count -ne 1) { throw 'Expected one HKCU uninstall registration.' }
    if ($registration[0].InstallLocation.Trim('"').TrimEnd('\') -ne $Directory.TrimEnd('\')) { throw 'Installer ignored requested directory.' }
    $registration[0]
}
function Test-Launch {
    param([string]$Directory, [string]$ExpectedVersion)
    if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $Directory 'aerodirector.exe'
    $info.WorkingDirectory = $Directory
    $info.UseShellExecute = $false
    $info.EnvironmentVariables['PATH'] = $cleanPath
    foreach ($name in @('CARGO_HOME', 'RUSTUP_HOME', 'CARGO_TARGET_DIR', 'NODE_PATH', 'AERODIRECTOR_GENERATE_BINDINGS')) {
        $info.EnvironmentVariables.Remove($name)
    }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $process = [Diagnostics.Process]::Start($info)
    try {
        do {
            if ($process.HasExited) { throw "Application exited early: $($process.ExitCode)" }
            $process.Refresh()
            $ready = (Test-Path -LiteralPath $marker) -and
                ((Get-Content -LiteralPath $marker -Raw) -match "UI_READY version=$([regex]::Escape($ExpectedVersion)) core=aero-core linked")
            if ($ready -and $process.MainWindowHandle -ne 0 -and $process.MainWindowTitle -eq 'AeroDirector — AI Drone Video Studio') { break }
            if ($timer.Elapsed.TotalSeconds -gt 30) { throw 'UI readiness/window timeout.' }
            Start-Sleep -Milliseconds 50
        } while ($true)
        $timer.Stop()
        [pscustomobject]@{ version = $ExpectedVersion; launchMs = $timer.ElapsedMilliseconds;
            pid = $process.Id; windowTitle = $process.MainWindowTitle; marker = (Get-Content -LiteralPath $marker -Raw).Trim(); path = $cleanPath }
    } finally {
        if (-not $process.HasExited) {
            $null = $process.CloseMainWindow()
            if (-not $process.WaitForExit(10000)) { $process.Kill(); $process.WaitForExit() }
        }
    }
}
$results = @()
try {
    foreach ($name in @('plain', 'čšžá 日本')) {
        $directory = Join-Path $verificationRoot $name
        $registration = Invoke-Installer $Installer $directory
        if ($registration.DisplayVersion -ne $InitialVersion) { throw 'Initial registry version mismatch.' }
        $initial = Test-Launch $directory $InitialVersion
        $registration = Invoke-Installer $UpgradeInstaller $directory
        if ($registration.DisplayVersion -ne $UpgradeVersion) { throw 'Upgrade registry version mismatch.' }
        $upgraded = Test-Launch $directory $UpgradeVersion
        $uninstaller = Join-Path $directory 'uninstall.exe'
        $process = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait
        if ($process.ExitCode -ne 0) { throw "Uninstaller exited $($process.ExitCode)." }
        # NSIS may finish cleanup in its temporary child after the parent returns.
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        while ((Test-Path -LiteralPath $directory) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 100 }
        $remaining = @(if (Test-Path -LiteralPath $directory) { Get-ChildItem -LiteralPath $directory -Recurse -Force })
        if ($remaining.Count) { throw "Uninstall left files: $($remaining.FullName -join ', ')" }
        if (@(Get-AppRegistration).Count) { throw 'Uninstall left HKCU registration.' }
        foreach ($shortcut in @((Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AeroDirector.lnk'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AeroDirector\AeroDirector.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AeroDirector.lnk'))) {
            if (Test-Path -LiteralPath $shortcut) { throw "Uninstall left shortcut: $shortcut" }
        }
        $results += [pscustomobject]@{ installDirectory = $directory; initial = $initial; upgraded = $upgraded;
            uninstall = 'PASS: no installed files, HKCU registration or app shortcuts remain' }
    }
    $report = [pscustomobject]@{
        elevated = $elevated; checkedAt = [DateTime]::UtcNow.ToString('o'); os = [Environment]::OSVersion.VersionString;
        installer = $Installer; installerBytes = (Get-Item -LiteralPath $Installer).Length;
        installerSha256 = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash;
        upgradeInstaller = $UpgradeInstaller; upgradeBytes = (Get-Item -LiteralPath $UpgradeInstaller).Length;
        upgradeSha256 = (Get-FileHash -LiteralPath $UpgradeInstaller -Algorithm SHA256).Hash;
        results = $results; retainedUserData = $dataRoot;
        unverified = @('Clean Windows 11 VM', 'Missing WebView2', 'Old WebView2 update', 'Offline WebView2 installer', 'Public release signing', 'FFmpeg DLL loading: deferred to SP-02')
    }
    $report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $reportPath -Encoding UTF8
    $report | ConvertTo-Json -Depth 8
} catch {
    Write-Host $_
    throw
} finally {
    Stop-Transcript
    # Never recursively delete install paths: failed cleanup remains available for inspection.
    if ((Test-Path -LiteralPath $verificationRoot) -and @(Get-ChildItem -LiteralPath $verificationRoot -Force).Count -eq 0) {
        Remove-Item -LiteralPath $verificationRoot
    }
}
