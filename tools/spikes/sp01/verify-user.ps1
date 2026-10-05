# Use a limited interactive token when WSL inherits an elevated Windows token.
# This launches only verify.ps1 with its typed installer inputs; no shell runner.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$Installer,
    [Parameter(Mandatory)][ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })][string]$UpgradeInstaller
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$script = Join-Path $PSScriptRoot 'verify.ps1'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    & $script -Installer $Installer -UpgradeInstaller $UpgradeInstaller
    exit
}
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$result = Join-Path $repo 'target-windows\sp01-verification.json'
if (Test-Path -LiteralPath $result) { Remove-Item -LiteralPath $result }
function Quote-Argument([string]$Value) {
    # All values are existing file paths (no embedded quote, no trailing slash).
    if ($Value.Contains('"') -or $Value.EndsWith('\')) { throw 'Invalid file argument.' }
    '"' + $Value + '"'
}
$argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Quote-Argument $script),
    '-Installer', (Quote-Argument (Resolve-Path -LiteralPath $Installer).Path),
    '-UpgradeInstaller', (Quote-Argument (Resolve-Path -LiteralPath $UpgradeInstaller).Path))
$taskName = 'AeroDirector-SP01-' + [Guid]::NewGuid().ToString('N')
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ($argv -join ' ') -WorkingDirectory $repo
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$limited = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
try {
    $null = Register-ScheduledTask -TaskName $taskName -Action $action -Principal $limited
    Start-ScheduledTask -TaskName $taskName
    $deadline = [DateTime]::UtcNow.AddMinutes(5)
    do {
        Start-Sleep -Seconds 1
        $taskInfo = Get-ScheduledTaskInfo -TaskName $taskName
        $state = (Get-ScheduledTask -TaskName $taskName).State
        if ($taskInfo.LastRunTime.Year -gt 2000 -and $state -ne 'Running' -and $taskInfo.LastTaskResult -ne 267009) { break }
        if ([DateTime]::UtcNow -gt $deadline) { throw 'Limited-token verification timed out.' }
    } while ($true)
    if ($taskInfo.LastTaskResult -ne 0) { throw "Limited-token verifier failed: $($taskInfo.LastTaskResult). See target-windows/sp01-verify.log." }
    if (-not (Test-Path -LiteralPath $result)) { throw 'Limited-token verifier produced no report.' }
    Get-Content -LiteralPath $result -Raw
} finally {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
}
