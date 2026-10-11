# Diagnostic control pair (not product code): launch the ORIGINAL aerodirector.exe twice,
# each with a fresh unique WebView2 profile and a harness-owned process tree:
#   run1 'control-unset' : WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS removed from the child env
#   run2 'cdp-explicit'  : ProcessStartInfo (UseShellExecute=$false) env sets
#                          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<free port>
# Per run it records: owner PID env block (ONLY the two WEBVIEW2 variables), owned
# process tree with command lines, Windows TCP listeners of the owned tree, CDP
# /json/version + /json/list, then cleans up ONLY processes it owns.
# Windows PowerShell 5.1; no installs, no registry/global changes.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ExePath,
    [Parameter(Mandatory)][string]$OutDir,
    [string]$ExpectedSha256 = '75ee9d42369d1c208f2177aeae216550dafb0e672f2bcb54d780a68752ae882d',
    [int]$SettleSec = 25
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'OwnedEnv.cs'))) -Language CSharp
$KEY_ARGS = 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'; $KEY_PROF = 'WEBVIEW2_USER_DATA_FOLDER'
$PROTECTED = @(35196, 44548)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
function J($o, $f) { ConvertTo-Json -InputObject @($o) -Depth 6 | Set-Content -LiteralPath (Join-Path $OutDir $f) -Encoding UTF8 }
function Log($m) { $l = ((Get-Date).ToString('o') + ' ' + $m); Write-Host $l; Add-Content -LiteralPath (Join-Path $OutDir 'harness.log') -Value $l }

function Snapshot { Get-CimInstance Win32_Process | ForEach-Object {
    [pscustomobject]@{ pid = [int]$_.ProcessId; parent_pid = [int]$_.ParentProcessId; name = $_.Name
        created = $_.CreationDate; command_line = $_.CommandLine } } }
# Descendants of root by parent links, guarding PID reuse (child must be newer than parent).
function Get-Tree($snap, [int]$rootPid) {
    $by = @{}; foreach ($s in $snap) { $by[$s.pid] = $s }
    if (-not $by.ContainsKey($rootPid)) { return @() }
    $out = @($by[$rootPid]); $q = New-Object System.Collections.Queue; $q.Enqueue($by[$rootPid])
    while ($q.Count) { $p = $q.Dequeue()
        foreach ($c in ($snap | Where-Object { $_.parent_pid -eq $p.pid -and $_.created -ge $p.created })) {
            if ($out.pid -notcontains $c.pid) { $out += $c; $q.Enqueue($c) } } }
    return $out
}
function Free-Port { $l = New-Object System.Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 0); $l.Start(); $p = $l.LocalEndpoint.Port; $l.Stop(); return $p }
function Http-Get([string]$url, [int]$ms = 3000) {
    try { $r = [Net.WebRequest]::Create($url); $r.Timeout = $ms; $resp = $r.GetResponse()
        $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $b = $sr.ReadToEnd(); $sr.Close(); $resp.Close()
        return @{ ok = $true; status = 200; body = $b } }
    catch { return @{ ok = $false; status = 0; body = ('ERROR: ' + $_.Exception.Message) } }
}
# Convert CIM datetime (Win32_Process.CreationDate) to .NET DateTime.
# Pass-through for already-converted values.
function Convert-ToDotNetDateTime($cimOrDt) {
    if ($cimOrDt -is [DateTime]) { return $cimOrDt }
    if ($cimOrDt -is [string]) { return [System.Management.ManagementDateTimeConverter]::ToDateTime($cimOrDt) }
    return $cimOrDt
}
# Resolve owned PIDs to safe kill list using process handles for TOCTOU-safe identity.
# GetProcessById opens a handle bound to the specific process instance; the handle
# cannot act on a PID-reused successor. StartTime is verified through the handle
# before the process is returned for termination. Never overwrites $owned.
function Resolve-SafeKillList($owned, $protected) {
    $toKill = @(); $skipped = @()
    foreach ($pidk in @($owned.Keys)) {
        if ($protected -contains $pidk) { $skipped += [pscustomobject]@{ pid = $pidk; reason = 'protected' }; continue }
        $p = $null
        try {
            $p = [System.Diagnostics.Process]::GetProcessById($pidk)
            $recordedDt = Convert-ToDotNetDateTime $owned[$pidk]
            if ($p.StartTime -ne $recordedDt) {
                $skipped += [pscustomobject]@{ pid = $pidk; reason = 'identity-mismatch' }
                $p.Dispose(); $p = $null; continue
            }
            $toKill += [pscustomobject]@{ pid = $pidk; name = $p.ProcessName; handle = $p }
            $p = $null
        } catch {
            $skipped += [pscustomobject]@{ pid = $pidk; reason = 'exited' }
            if ($null -ne $p) { try { $p.Dispose() } catch {} ; $p = $null }
        }
    }
    return @{ to_kill = $toKill; skipped = $skipped }
}

function Invoke-Run([string]$name, [string]$kind) {
    Log "=== run $name ($kind) ==="
    $profile = Join-Path $OutDir ("profile-" + $name + "-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Force -Path $profile | Out-Null
    $port = Free-Port
    $expectArg = '--remote-debugging-port=' + $port
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $ExePath; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
    $psi.WorkingDirectory = $OutDir
    $psi.EnvironmentVariables[$KEY_PROF] = $profile
    if ($kind -eq 'cdp') { $psi.EnvironmentVariables[$KEY_ARGS] = $expectArg }
    else { if ($psi.EnvironmentVariables.ContainsKey($KEY_ARGS)) { $psi.EnvironmentVariables.Remove($KEY_ARGS) } }
    $t0 = Get-Date
    $proc = New-Object System.Diagnostics.Process; $proc.StartInfo = $psi
    $cap = New-Object OutCap
    $null = $proc.Start(); $cap.Attach($proc)
    $ownerPid = $proc.Id
    Log "spawned owner pid=$ownerPid port=$port profile=$profile"
    $owned = @{}   # pid -> creation (for kill-time identity check)
    $res = [ordered]@{ name = $name; kind = $kind; owner_pid = $ownerPid; cdp_port = $port; profile = $profile; launched_at = $t0.ToString('o') }
    try {
        # 1. settle: wait for the owned browser child, then sample the tree.
        $deadline = (Get-Date).AddSeconds($SettleSec); $tree = @()
        do { Start-Sleep -Milliseconds 1000; $snap = Snapshot; $tree = @(Get-Tree $snap $ownerPid)
             $hasBrowser = @($tree | Where-Object { $_.name -eq 'msedgewebview2.exe' }).Count -gt 0
        } while (-not $hasBrowser -and (Get-Date) -lt $deadline -and -not $proc.HasExited)
        Start-Sleep -Seconds 3; $snap = Snapshot; $tree = @(Get-Tree $snap $ownerPid)
        foreach ($t in $tree) { $owned[$t.pid] = Convert-ToDotNetDateTime $t.created }
        # also processes started after launch whose command line carries OUR unique profile dir
        foreach ($s in $snap) { if ($s.command_line -and $s.command_line.Contains($profile) -and $s.created -ge $t0.AddSeconds(-2)) { $owned[$s.pid] = Convert-ToDotNetDateTime $s.created } }
        $res.owner_exited_early = $proc.HasExited
        if ($proc.HasExited) { $res.owner_exit_code = $proc.ExitCode }
        J @($snap | Where-Object { $owned.ContainsKey($_.pid) } | Sort-Object pid) ($name + '-processes.json')
        # 2. owner env block (ONLY the two allowed variables)
        $err = $null; $b = [OwnedEnv]::ReadBlock([uint32]$ownerPid, [ref]$err)
        $e = [ordered]@{ pid = $ownerPid; read_ok = [bool]($null -ne $b); read_error = $err }
        if ($b) { $sel = [OwnedEnv]::Select($b, @($KEY_ARGS, $KEY_PROF))
                  if ($sel.ContainsKey($KEY_ARGS)) { $e[$KEY_ARGS] = $sel[$KEY_ARGS] }
                  if ($sel.ContainsKey($KEY_PROF)) { $e[$KEY_PROF] = $sel[$KEY_PROF] } }
        J $e ($name + '-env.json'); Log ("env: ok=" + $e.read_ok + " err=" + $err + " args=" + $e[$KEY_ARGS] + " profile=" + $e[$KEY_PROF])
        # 3. Windows TCP listeners owned by the tree
        $ls = @(); try { $ls = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $owned.ContainsKey([int]$_.OwningProcess) } |
            ForEach-Object { [pscustomobject]@{ local_address = $_.LocalAddress; local_port = [int]$_.LocalPort; owning_pid = [int]$_.OwningProcess; owner_in_tree = $true } }) }
        catch { $ls = @([pscustomobject]@{ error = $_.Exception.Message }) }
        J $ls ($name + '-listeners.json')
        $portListeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ local_port = [int]$_.LocalPort; owning_pid = [int]$_.OwningProcess; owner_in_tree = $owned.ContainsKey([int]$_.OwningProcess) } })
        J $portListeners ($name + '-port-listeners.json'); $res.port_listener_count = $portListeners.Count
        # 4. CDP HTTP (retry briefly; only meaningful when a debug port exists)
        $verDone = $false; $end = (Get-Date).AddSeconds(15)
        do { $v = Http-Get ("http://127.0.0.1:$port/json/version"); if ($v.ok) { $verDone = $true } else { Start-Sleep -Milliseconds 1500 } } while (-not $verDone -and (Get-Date) -lt $end)
        Set-Content -LiteralPath (Join-Path $OutDir ($name + '-http-version.txt')) -Value $v.body -Encoding UTF8
        $l = Http-Get ("http://127.0.0.1:$port/json/list")
        Set-Content -LiteralPath (Join-Path $OutDir ($name + '-http-list.txt')) -Value $l.body -Encoding UTF8
        $res.json_version_ok = $v.ok; $res.json_list_ok = $l.ok
        $res.alive_at_end = -not $proc.HasExited
    } catch { $res.harness_error = $_.Exception.Message; Log ("ERROR " + $_.Exception.Message) }
    finally {
        # 5. cleanup: TOCTOU-safe termination via process handles.
        #    GetProcessById opens a handle bound to the specific process instance.
        #    StartTime is verified through the handle; .Kill() acts on the handle,
        #    not the PID number, so a PID-reused successor cannot be killed.
        #    ALL handles are tracked and disposed in a finally block to prevent leaks.
        $killed = @(); $allHandles = @()
        try {
            $resolved = Resolve-SafeKillList $owned $PROTECTED
            foreach ($s in $resolved.skipped) { if ($s.reason -eq 'identity-mismatch') { Log "SKIP pid=$($s.pid) StartTime mismatch (PID reuse)" } }
            foreach ($proc in $resolved.to_kill) {
                try { $proc.handle.Kill(); $killed += [pscustomobject]@{ pid = $proc.pid; name = $proc.name }; $allHandles += $proc.handle }
                catch { Log "kill $($proc.pid) failed: $($_.Exception.Message)"; $proc.handle.Dispose() }
            }
            Start-Sleep -Seconds 4
            $retryResolved = Resolve-SafeKillList $owned $PROTECTED
            $remaining = @($retryResolved.to_kill | ForEach-Object { $_.pid })
            if ($remaining.Count) {
                foreach ($proc in $retryResolved.to_kill) {
                    try { $proc.handle.Kill(); $allHandles += $proc.handle } catch { $proc.handle.Dispose() }
                }
                Start-Sleep -Seconds 3
                $retryResolved2 = Resolve-SafeKillList $owned $PROTECTED
                $remaining = @($retryResolved2.to_kill | ForEach-Object { $_.pid })
                foreach ($proc in $retryResolved2.to_kill) { $allHandles += $proc.handle }
            }
        } finally {
            foreach ($h in $allHandles) { try { $h.Dispose() } catch {} }
        }
        Set-Content -LiteralPath (Join-Path $OutDir ($name + '-app-stdout.log')) -Value $cap.OutText() -Encoding UTF8
        Set-Content -LiteralPath (Join-Path $OutDir ($name + '-app-stderr.log')) -Value $cap.ErrText() -Encoding UTF8
        $removed = $false; try { Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction Stop; $removed = $true } catch { Log "profile removal: $($_.Exception.Message)" }
        $cl = [ordered]@{ owned_pids = @($owned.Keys | Sort-Object); killed = $killed; remaining_after_cleanup = $remaining; profile_exists_after = (Test-Path -LiteralPath $profile) }
        J $cl ($name + '-cleanup.json'); Log ("cleanup: killed=" + $killed.Count + " remaining=" + $remaining.Count + " profile_exists=" + $cl.profile_exists_after)
        $res.app_stdout_bytes = $cap.OutText().Length; $res.app_stderr_bytes = $cap.ErrText().Length
    }
    return [pscustomobject]$res
}

$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $ExePath).Hash.ToLower()
Set-Content -LiteralPath (Join-Path $OutDir 'exe.sha256') -Value ($sha + '  ' + $ExePath)
Log ("exe sha256=" + $sha + " expected_match=" + ($sha -eq $ExpectedSha256))
if ($sha -ne $ExpectedSha256) { Log 'ABORT: exe hash mismatch'; exit 3 }
$runs = @()
$runs += Invoke-Run 'run1-unset' 'unset'
$runs += Invoke-Run 'run2-cdp' 'cdp'
J ([ordered]@{ harness_pid = $PID; exe_sha256 = $sha; finished = (Get-Date).ToString('o'); runs = $runs }) 'summary.json'
Log 'done'
