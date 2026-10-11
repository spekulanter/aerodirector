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
    # 1b. duplicate keys in block: last-wins (Dictionary assignment overwrites).
    $dup = [OwnedEnv]::Select([OwnedEnv]::Build(@('WEBVIEW2_USER_DATA_FOLDER=C:\first', 'WEBVIEW2_USER_DATA_FOLDER=C:\second')), $ALLOWED)
    Chk ($dup.Count -eq 1) 'parser-dup-key-single-entry' ("count=" + $dup.Count)
    Chk ($dup['WEBVIEW2_USER_DATA_FOLDER'] -eq 'C:\second') 'parser-dup-key-last-wins'
    # 1c. malformed entries (no usable '=') are silently skipped.
    $mal = [OwnedEnv]::Select([OwnedEnv]::Build(@('NOEQUALS', '=JUSTEQ', 'WEBVIEW2_USER_DATA_FOLDER=C:\ok')), $ALLOWED)
    Chk ($mal.Count -eq 1) 'parser-malformed-skipped' ("count=" + $mal.Count)
    Chk ($mal['WEBVIEW2_USER_DATA_FOLDER'] -eq 'C:\ok') 'parser-malformed-value-ok'
    # 1d. block without terminating empty entry — parser reaches end of buffer safely.
    $raw_no_term = [System.Text.Encoding]::Unicode.GetBytes("WEBVIEW2_USER_DATA_FOLDER=C:\unterminated")
    $nt = [OwnedEnv]::Select($raw_no_term, $ALLOWED)
    Chk ($nt.Count -eq 1) 'parser-no-terminator-entry-found' ("count=" + $nt.Count)
    Chk ($nt['WEBVIEW2_USER_DATA_FOLDER'] -eq 'C:\unterminated') 'parser-no-terminator-value-ok'
    # 1e. unrequested values are never returned — key-level proof across a wider set.
    $broad = [OwnedEnv]::Select([OwnedEnv]::Build(@('=C:=C:\x', 'PATH=C:\bin', 'SECRET_TOKEN=hunter2', 'COMPUTERNAME=DESKTOP', 'OS=Windows_NT', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--foo')), $ALLOWED)
    $leaked = @($broad.Keys | Where-Object { $_ -notin $ALLOWED })
    Chk ($leaked.Count -eq 0) 'parser-unrequested-keys-never-in-dict' ("leaked=" + ($leaked -join ','))
    Chk ($broad.Count -eq 1) 'parser-unrequested-count-is-one' ("count=" + $broad.Count)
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
