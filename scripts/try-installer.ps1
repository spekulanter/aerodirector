# Install the program silently, start it, install over it as an update does, and
# remove it again. For a computer without AeroDirector, such as the one that
# builds a release: it refuses to run where a copy is installed already.
param([Parameter(Mandatory)][string]$Setup)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'AeroDirector'
$exe = Join-Path $dir 'aerodirector.exe'
$link = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AeroDirector.lnk'
$settings = Join-Path $env:APPDATA 'studio.aerodirector.desktop'
if (Test-Path $dir) { throw "AeroDirector is installed here already ($dir)" }

function Install([string[]]$How) {
    # Not -Wait: that also waits for the program the installer opens again.
    $run = Start-Process -FilePath $Setup -ArgumentList $How -PassThru
    $null = $run.Handle
    if (-not $run.WaitForExit(120000)) { throw 'The installer did not finish in two minutes' }
    if ($run.ExitCode -ne 0) { throw "The installer ended with $($run.ExitCode)" }
    foreach ($file in $exe, $link, "$dir\uninstall.exe", "$dir\LICENSE", "$dir\THIRD_PARTY_NOTICES.txt") {
        if (-not (Test-Path $file)) { throw "Missing after the installation: $file" }
    }
}
function Start-AndLook {
    $app = Start-Process -FilePath $exe -PassThru
    Start-Sleep -Seconds 12
    $app.Refresh()
    if ($app.HasExited) { throw "The program ended by itself with $($app.ExitCode)" }
    if ($app.MainWindowTitle -ne 'AeroDirector') { throw "The window is called '$($app.MainWindowTitle)'" }
    $second = Start-Process -FilePath $exe -PassThru
    if (-not $second.WaitForExit(15000)) { throw 'A second copy stays open' }
    $app
}

Install '/S'
$app = Start-AndLook
# Closed like a person closes it, the program ends and can be opened again.
if (-not $app.CloseMainWindow()) { throw 'The window cannot be closed' }
if (-not $app.WaitForExit(10000)) { throw 'The program stays behind after its window was closed' }
$app = Start-AndLook
$keep = Join-Path $settings 'kept-by-an-update.txt'
$null = New-Item -ItemType Directory -Force $settings
Set-Content $keep 'x'
# What the app does: the program still runs, the installer closes it, replaces it and opens it again.
Install '/P', '/R', '/UPDATE'
if (-not $app.WaitForExit(5000)) { throw 'The old program still runs after the update' }
Start-Sleep -Seconds 8
$again = @(Get-Process aerodirector -ErrorAction SilentlyContinue)
if ($again.Count -ne 1) { throw "After the update $($again.Count) copies run" }
if (-not (Test-Path $keep)) { throw 'The update removed the settings' }
$again | Stop-Process -Force
Start-Sleep -Seconds 2
$gone = Start-Process -FilePath "$dir\uninstall.exe" -ArgumentList '/S' -PassThru -Wait
if ($gone.ExitCode -ne 0) { throw "The uninstaller ended with $($gone.ExitCode)" }
for ($i = 0; $i -lt 20 -and (Test-Path $exe); $i++) { Start-Sleep -Seconds 1 }
if ((Test-Path $exe) -or (Test-Path $link)) { throw 'The uninstaller left the program behind' }
if (-not (Test-Path $keep)) { throw 'The uninstaller removed the settings without being asked' }
Remove-Item $keep
Write-Host 'Installed, started, closed, updated and removed.'
