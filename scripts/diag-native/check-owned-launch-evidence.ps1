# Parser/check helper for the owned-launch control pair (diagnostic only).
#   -SelfTest              : parser unit checks + reader check against a harmless
#                            process this script spawns itself (ping.exe). No app.
#   -EvidenceDir <dir>     : re-derives every gate from the RAW evidence files the
#                            harness wrote; the harness's own verdict is not trusted.
# Windows PowerShell 5.1. Prints only the two allowed variables, never others.
[CmdletBinding()]
param([switch]$SelfTest, [string]$EvidenceDir = '')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'OwnedEnv.cs'))) -Language CSharp
$ALLOWED = @('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'WEBVIEW2_USER_DATA_FOLDER')
$script:fail = 0
# PS 5.1 ConvertFrom-Json returns a JSON array as ONE object; enumerate it so [] -> 0 items, [x] -> 1.
function LJ([string]$f) { @(Get-Content -Raw -LiteralPath $f | ConvertFrom-Json | ForEach-Object { $_ }) }
function Chk($ok, $name, $detail = '') {
    if ($ok) { Write-Host ("CHECK PASS " + $name) } else { Write-Host ("CHECK FAIL " + $name + " " + $detail); $script:fail++ }
}

if ($SelfTest) {
    # 1. parser: returns only requested names, drops everything else.
    $blk = [OwnedEnv]::Build(@('=C:=C:\x', 'PATH=C:\bin', 'SECRET_TOKEN=hunter2', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=1', 'webview2_user_data_folder=C:\p'))
    $sel = [OwnedEnv]::Select($blk, $ALLOWED)
    Chk ($sel.Count -eq 2) 'parser-returns-only-2-keys' ("count=" + $sel.Count)
    Chk ($sel['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] -eq '--remote-debugging-port=1') 'parser-value-ok'
    Chk ($sel['WEBVIEW2_USER_DATA_FOLDER'] -eq 'C:\p') 'parser-case-insensitive'
    Chk (-not ($sel.Values -join '|').Contains('hunter2')) 'parser-drops-unrequested'
    $empty = [OwnedEnv]::Select([OwnedEnv]::Build(@('A=b')), $ALLOWED)
    Chk ($empty.Count -eq 0) 'parser-absent-key-yields-nothing'
    # 2. reader against a process we spawn ourselves (ping, ~5 s, harmless).
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "$env:SystemRoot\System32\PING.EXE"; $psi.Arguments = '-n 8 127.0.0.1'
    $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true; $psi.RedirectStandardOutput = $true
    $psi.EnvironmentVariables['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = '--remote-debugging-port=65000'
    $psi.EnvironmentVariables['WEBVIEW2_USER_DATA_FOLDER'] = 'C:\selftest-profile'
    $p = [System.Diagnostics.Process]::Start($psi)
    try {
        Start-Sleep -Milliseconds 400
        $err = $null
        $b = [OwnedEnv]::ReadBlock([uint32]$p.Id, [ref]$err)
        Chk ([bool]($null -ne $b)) 'reader-reads-own-spawned-pid' $err
        if ($b) {
            $s = [OwnedEnv]::Select($b, $ALLOWED)
            Chk ($s['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] -eq '--remote-debugging-port=65000') 'reader-value-matches-spawn-env'
            Chk ($s['WEBVIEW2_USER_DATA_FOLDER'] -eq 'C:\selftest-profile') 'reader-profile-matches-spawn-env'
            Write-Host ("selftest read: " + (($ALLOWED | ForEach-Object { $_ + '=' + $s[$_] }) -join ' ; '))
        }
    } finally { if (-not $p.HasExited) { $p.Kill() } }
    # 3. cleanup identity preservation: Filter-OwnedPids never overwrites recorded identities.
    #    Define inline (same body as in owned-launch-pair.ps1) to avoid sourcing the full harness.
    function Filter-OwnedPids($owned, $snap, $protected) {
        $toKill = @(); $skipped = @()
        foreach ($pidk in @($owned.Keys)) {
            if ($protected -contains $pidk) { $skipped += [pscustomobject]@{ pid = $pidk; reason = 'protected' }; continue }
            $cur = $snap | Where-Object { $_.pid -eq $pidk } | Select-Object -First 1
            if (-not $cur) { $skipped += [pscustomobject]@{ pid = $pidk; reason = 'exited' }; continue }
            if ($cur.created -ne $owned[$pidk]) { $skipped += [pscustomobject]@{ pid = $pidk; reason = 'identity-mismatch' }; continue }
            $toKill += $cur
        }
        return @{ to_kill = $toKill; skipped = $skipped }
    }
    # 3a. PID reuse: different creation time → skipped, never killed.
    $ownedReuse = @{ [int]999999 = '20261011000000.000000+000' }
    $snapReuse = @([pscustomobject]@{ pid = [int]999999; parent_pid = 1; name = 'unrelated.exe'; created = '20261011999999.000000+000'; command_line = 'unrelated' })
    $resReuse = Filter-OwnedPids $ownedReuse $snapReuse @()
    Chk ($resReuse.to_kill.Count -eq 0) 'cleanup-skips-pid-with-different-creation-time' ("to_kill=" + $resReuse.to_kill.Count)
    Chk ($resReuse.skipped.Count -eq 1 -and $resReuse.skipped[0].reason -eq 'identity-mismatch') 'cleanup-records-identity-mismatch-skip'
    # 3b. Matching creation time → process is identified and killed.
    $ownedMatch = @{ [int]888888 = '20261011000000.000000+000' }
    $snapMatch = @([pscustomobject]@{ pid = [int]888888; parent_pid = 1; name = 'owned.exe'; created = '20261011000000.000000+000'; command_line = 'owned' })
    $resMatch = Filter-OwnedPids $ownedMatch $snapMatch @()
    Chk ($resMatch.to_kill.Count -eq 1) 'cleanup-kills-pid-with-matching-creation-time'
    # 3c. Protected PID with matching creation time → still skipped.
    $ownedProt = @{ [int]35196 = '20261011000000.000000+000' }
    $snapProt = @([pscustomobject]@{ pid = [int]35196; parent_pid = 1; name = 'protected.exe'; created = '20261011000000.000000+000'; command_line = 'protected' })
    $resProt = Filter-OwnedPids $ownedProt $snapProt @(35196)
    Chk ($resProt.to_kill.Count -eq 0 -and $resProt.skipped[0].reason -eq 'protected') 'cleanup-protected-pid-never-killed'
    # 3d. Original identity is never overwritten: recorded creation time stays intact after filter.
    $ownedPreserve = @{ [int]777777 = 'ORIGINAL_TIME' }
    $snapPreserve = @([pscustomobject]@{ pid = [int]777777; parent_pid = 1; name = 'reuse.exe'; created = 'NEW_TIME'; command_line = 'reuse' })
    $null = Filter-OwnedPids $ownedPreserve $snapPreserve @()
    Chk ($ownedPreserve[[int]777777] -eq 'ORIGINAL_TIME') 'cleanup-never-overwrites-recorded-identity'
    Write-Host ("SELFTEST " + $(if ($script:fail -eq 0) { 'PASS' } else { 'FAIL' }))
    exit $script:fail
}

if (-not $EvidenceDir) { throw 'give -SelfTest or -EvidenceDir' }
$sumFile = Join-Path $EvidenceDir 'summary.json'
Chk (Test-Path -LiteralPath $sumFile) 'summary.json exists'
$sum = (LJ $sumFile)[0]
foreach ($r in $sum.runs) {
    $n = $r.name
    $envf = Join-Path $EvidenceDir ($n + '-env.json')
    $e = (LJ $envf)[0]
    $keys = @($e.PSObject.Properties.Name | Where-Object { $_ -notin @('read_ok', 'read_error', 'pid') })
    Chk (@($keys | Where-Object { $_ -notin $ALLOWED }).Count -eq 0) "$n env file has only allowed keys" ($keys -join ',')
    $procs = LJ (Join-Path $EvidenceDir ($n + '-processes.json'))
    $owner = @($procs | Where-Object { $_.pid -eq $r.owner_pid })[0]
    Chk ($owner -ne $null -and $owner.parent_pid -eq $sum.harness_pid) "$n owner PID is a direct child of the harness" 
    $browser = @($procs | Where-Object { $_.name -eq 'msedgewebview2.exe' -and $_.parent_pid -eq $r.owner_pid -and $_.command_line -notmatch '--type=' })
    $port = [int]$r.cdp_port
    $hasPortArg = (@($procs | Where-Object { $_.command_line -match ('--remote-debugging-port=' + $port + '(\s|$|")') }).Count -gt 0)
    if ($r.kind -eq 'cdp') {
        Chk ($e.read_ok -and $e.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -eq ('--remote-debugging-port=' + $port)) "$n owner env block holds explicit CDP arg"
        $ver = Join-Path $EvidenceDir ($n + '-http-version.txt')
        $okv = (Test-Path $ver) -and ((Get-Content -Raw $ver) -match '"webSocketDebuggerUrl"')
        Chk $okv "$n /json/version answered"
        $lst = Join-Path $EvidenceDir ($n + '-http-list.txt')
        Chk ((Test-Path $lst) -and ((Get-Content -Raw $lst) -match '"type"\s*:\s*"page"')) "$n /json/list has page target"
        $ls = LJ (Join-Path $EvidenceDir ($n + '-port-listeners.json'))
        Chk (@($ls | Where-Object { $_.local_port -eq $port -and $_.owner_in_tree }).Count -gt 0) "$n port listener owned by owned tree"
    } else {
        Chk ($e.read_ok -and -not $e.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS) "$n owner env block has NO CDP arg"
    }
    Chk ($e.read_ok -and $e.WEBVIEW2_USER_DATA_FOLDER -eq $r.profile) "$n owner env block holds the fresh profile"
    Chk ($browser.Count -ge 1) "$n owned browser child (msedgewebview2, parent=owner, no --type)" ("found=" + $browser.Count)
    $cl = (LJ (Join-Path $EvidenceDir ($n + '-cleanup.json')))[0]
    Chk (@($cl.remaining_after_cleanup).Count -eq 0 -and -not $cl.profile_exists_after) "$n cleanup complete (owned PIDs gone, profile removed)"
    Chk (@($cl.killed | Where-Object { $_.pid -in @(35196, 44548) }).Count -eq 0) "$n protected PIDs 35196/44548 untouched"
}
Write-Host ("EVIDENCE CHECK " + $(if ($script:fail -eq 0) { 'ALL_CHECKS_PASS' } else { "FAILED($($script:fail))" }))
exit $script:fail
