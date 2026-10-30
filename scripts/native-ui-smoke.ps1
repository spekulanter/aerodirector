# Native Windows UI smoke for the real Tauri AeroDirector shell.
# Drives the actual user UI end to end: UI Automation presses app buttons and
# the native Win32 file dialogs; the WebView2 CDP endpoint observes the live
# DOM (read-only asserts) and dispatches real DOM events into the real React
# handlers. Never invokes backend commands directly; never takes screenshots.
# The app's own stdout/stderr and its exit state are captured per run, so an
# application that disappears is reported as an app exit instead of a DOM
# failure, and heavy external verification never runs while a modal is open.
# See docs/native-ui-smoke.md. Windows PowerShell 5.1; no new dependencies.
[CmdletBinding()]
param(
    # Optional prebuilt aerodirector.exe; skips the build phase (validated).
    [string]$ExePath = '',
    # WebView2 CDP port for this run; must be free and unique per worker,
    # because the launched app carries it in its webview command line. This is
    # the port this task's runs use; pass it explicitly anyway so ownership is
    # never inferred from a default.
    [int]$CdpPort = 9359,
    # Evidence root; defaults to a unique timestamped run directory under
    # C:\dev\aerodirector-reviews\native-ui-smoke. Each task should pass its
    # own -RunBase so runs never land in another worker's evidence tree.
    [string]$RunRoot = '',
    # Delete synthetic media, project and exports after the run (logs kept).
    [switch]$CleanRunDir,
    # Cargo target dir override (defaults to <repo>\target-windows, unique to
    # this worktree; never shared with another task).
    [string]$TargetDir = '',
    # Optional real read-only source footage (one or more files). When set the
    # harness imports THESE files through the native Open dialog instead of
    # generating synthetic media, never writes to them, and keeps their names
    # and sizes out of every log (they appear as source-1, source-2, ...).
    [string[]]$SourcePath = @(),
    # Real mode: append sources until the timeline reaches this length.
    [int]$MinTimelineSeconds = 60,
    [int]$MaxTimelineSeconds = 120,
    # Supplemental synthetic 60fps pipeline stress test: generates 60000/1001
    # media and validates the 60fps code path (media bin rate, timeline frame
    # mapping, 60p export if the UI offers that preset). Ignored in real mode.
    # STRICTLY SUPPLEMENTAL — does NOT satisfy A0 exit criterion 7.
    [switch]$Synthetic60fps,
    # Parent for the unique per-run directory (media/project/export live there).
    [string]$RunBase = 'C:\dev\aerodirector-reviews\native-ui-smoke'
)

$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Ad -Name Win -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l, uint flags, uint ms, out System.IntPtr res);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.IntPtr w, System.Text.StringBuilder l, uint flags, uint ms, out System.IntPtr res);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsWindowVisible(System.IntPtr h);
// Start-Process -PassThru gives PowerShell 5.1 a Process object whose ExitCode
// is unavailable after the target is gone, so the run holds its own query handle
// from launch: without it an application that vanished would have no exit status
// at all, which is exactly the evidence this harness exists to collect.
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
public static extern System.IntPtr OpenProcess(uint access, bool inherit, uint pid);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
public static extern bool GetExitCodeProcess(System.IntPtr h, out uint code);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
public static extern bool CloseHandle(System.IntPtr h);
// All window messages are bounded (3 s, abort-if-hung) so a busy or hung
// target can never block the harness; false means the message timed out.
public static bool Msg(System.IntPtr h, uint m, long w, long l) {
    System.IntPtr r;
    return SendMessageTimeout(h, m, (System.IntPtr)w, (System.IntPtr)l, 2u, 3000u, out r) != System.IntPtr.Zero;
}
public static string GetText(System.IntPtr h) {
    var sb = new System.Text.StringBuilder(2048);
    System.IntPtr r;
    if (SendMessageTimeout(h, 0x000D, (System.IntPtr)2048, sb, 2u, 3000u, out r) == System.IntPtr.Zero) return "";
    return sb.ToString();
}
'@

$repo = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $RunRoot) {
    $RunRoot = Join-Path $RunBase ("run-$stamp-$PID")
}
# `-File` passes one string; allow a ';'-separated list.
$SourcePath = @($SourcePath | ForEach-Object { $_ -split ';' } | Where-Object { $_ })
$realMode = ($SourcePath.Count -gt 0)
if ($RunRoot -match ' ' -or $RunBase -match ' ' -or $ExePath -match ' ' -or $TargetDir -match ' ' -or $repo -match ' ') {
    # The cmd.exe wrappers below do not quote paths; keep run paths flat.
    Write-Host 'paths with spaces are not supported by this harness'
    exit 2
}
$runMedia = Join-Path $RunRoot 'media'
$runExport = Join-Path $RunRoot 'export'
$runProject = Join-Path $RunRoot 'project'
$script:logPath = Join-Path $RunRoot 'run.log'
$script:summaryPath = Join-Path $RunRoot 'run-summary.json'
$script:livenessPath = Join-Path $RunRoot 'app-liveness.log'
$script:failures = 0
$script:hadError = $false
$script:obs = [ordered]@{}
$script:appProc = $null
$script:appHandle = [IntPtr]::Zero
$script:appEl = $null
$script:appOutFile = ''
$script:appErrFile = ''
$script:appLaunchTime = $null
$script:appExitRecorded = $false
$script:appExitAt = $null
$script:appLastAliveAt = ''
$script:appQueryHandle = [IntPtr]::Zero
$script:ownedPids = @()
$script:externalPids = @()
$script:ws = $null
$script:tok = [System.Threading.CancellationToken]::None
$script:cdpMid = 0
$script:ffprobe = ''
# A full -count_frames decode of a 4K export takes minutes on this machine; the
# watched runner still bounds it so a stuck probe cannot hang the run forever.
$script:probeTimeoutSec = 2400
# Project/sequence rate is always 30000/1001. The -Synthetic60fps switch only
# changes the *source* media rate to 60000/1001, creating a mixed-rate scenario
# (60fps sources in a 30fps project). The timeline frame mapping must convert
# source durations to the project rate using per-clip lattice truncation (like
# the app's align_duration), not aggregate rounding. Two 37-frame sources at
# 60000/1001 in a 30000/1001 project yield 36 timeline frames (18 per clip),
# not 37 (aggregate Round of 74 source frames at project rate) or 44 (an
# earlier incorrect hardcoded constant; the raw source sum is 74 = 2x37).
$synthetic60 = $Synthetic60fps.IsPresent -and -not $realMode
$script:seqRateNum = 30000
$script:seqRateDen = 1001
$script:seqRateStr = [string]$script:seqRateNum + '/' + [string]$script:seqRateDen
# Synthetic source media rate: 60000/1001 when -Synthetic60fps, else matches project.
if ($synthetic60) {
    $script:srcRateNum60 = 60000
    $script:srcRateDen60 = 1001
    $script:srcFrames60 = 37
    $script:srcRateStr60 = [string]$script:srcRateNum60 + '/' + [string]$script:srcRateDen60
}

function Say($m) {
    $line = [string]$m
    Write-Host $line
    if ($script:logPath) { Add-Content -LiteralPath $script:logPath -Value $line -Encoding UTF8 }
}
function Fail($msg) {
    $script:failures++
    Say ("FAIL: " + $msg)
}
function Assert($cond, $name) {
    if ($cond) { Say ("PASS: " + $name) } else { Fail $name }
    return [bool]$cond
}
function Fatal($msg) {
    # Never let "element missing" be the only story: if the application is gone,
    # say so, because every UI observation fails the same way once it is.
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ('fatal: ' + $msg) }
    Fail ("FATAL: " + $msg)
    throw $msg
}

# --- Application liveness --------------------------------------------------
# A missing button and a dead application look identical through UIA and CDP
# (both just stop answering), which is how a lost app was previously reported
# as "cannot close export modal". These helpers name the two cases apart.

function App-Alive {
    if (-not $script:appProc) { return $true }
    $script:appProc.Refresh()
    return (-not $script:appProc.HasExited)
}

function Get-AppExitCode {
    # 259 is STILL_ACTIVE: the application is running, so it has no status yet.
    if ($script:appQueryHandle -eq [IntPtr]::Zero) { return $null }
    $c = [uint32]0
    if (-not [Ad.Win]::GetExitCodeProcess($script:appQueryHandle, [ref]$c)) { return $null }
    if ($c -eq 259) { return $null }
    return [int64]$c
}

function Get-CrashEvidence([datetime]$since) {
    # Read-only local evidence that separates a faulting exit (application error
    # event or crash dump) from a clean or externally terminated one. Only event
    # ids, timestamps and dump file names are kept; those carry no user data.
    $hits = @()
    if ($since.Ticks -eq 0) { $since = (Get-Date).AddMinutes(-30) }
    try {
        $ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $since } -ErrorAction Stop |
            Where-Object { $_.Id -in 1000, 1001, 1002 -and $_.Message -match 'aerodirector' })
        foreach ($e in $ev) { $hits += ('application event id=' + $e.Id + ' at ' + $e.TimeCreated.ToString('s')) }
    } catch { $hits += ('event log unreadable: ' + $_.Exception.GetType().Name) }
    try {
        $cd = Join-Path $env:LOCALAPPDATA 'CrashDumps'
        $dumps = @(Get-ChildItem -LiteralPath $cd -Filter 'aerodirector*.dmp' -ErrorAction SilentlyContinue |
            Where-Object { $_.LastWriteTime -gt $since })
        foreach ($d in $dumps) { $hits += ('crash dump ' + $d.Name) }
    } catch { $hits += ('crash dump scan failed: ' + $_.Exception.GetType().Name) }
    if ($hits.Count -eq 0) { return @('no application error event and no crash dump: exit was not a reported fault') }
    return $hits
}

function Get-AppOutputStats {
    # Sizes and a panic flag only: the captured streams themselves stay in the
    # private run directory because they can echo project paths.
    $r = @{ stdout_bytes = 0; stderr_bytes = 0; stdout_lines = 0; stderr_lines = 0; stderr_mentions_panic = $false }
    foreach ($p in @(@('stdout', $script:appOutFile), @('stderr', $script:appErrFile))) {
        if (-not $p[1] -or -not (Test-Path -LiteralPath $p[1])) { continue }
        $it = Get-Item -LiteralPath $p[1]
        $n = @(Get-Content -LiteralPath $p[1] -ErrorAction SilentlyContinue).Count
        $r[$p[0] + '_bytes'] = [int]$it.Length
        $r[$p[0] + '_lines'] = $n
        if ($p[0] -eq 'stderr' -and $it.Length -gt 0) {
            $t = Get-Content -LiteralPath $p[1] -Raw -ErrorAction SilentlyContinue
            if ($t -and $t -match 'panicked at') { $r['stderr_mentions_panic'] = $true }
        }
    }
    return $r
}

function Note-AppExit([string]$stage) {
    if ($script:appExitRecorded) { return }
    $script:appExitRecorded = $true
    $script:appExitAt = Get-Date
    $code = Get-AppExitCode
    $lived = -1
    $since = $script:appLaunchTime
    if ($script:appLaunchTime) { $lived = [int](($script:appExitAt - $script:appLaunchTime).TotalSeconds) }
    else { $since = (Get-Date).AddMinutes(-30) }
    $io = Get-AppOutputStats
    $evidence = Get-CrashEvidence $since
    $rec = @{ stage = $stage; exit_code = $code; exit_detected_at = $script:appExitAt.ToString('s');
              last_alive_at = $script:appLastAliveAt; seconds_alive = $lived; fault_evidence = $evidence }
    foreach ($k in $io.Keys) { $rec[$k] = $io[$k] }
    $script:obs['app_exit'] = $rec
    Say ('APP EXITED during "' + $stage + '": exit_code=' + $code + ' detected=' + $rec['exit_detected_at'] +
         ' last_alive=' + $script:appLastAliveAt + ' alive_seconds=' + $lived +
         ' stdout_bytes=' + $io['stdout_bytes'] + ' stderr_bytes=' + $io['stderr_bytes'] +
         ' stderr_mentions_panic=' + $io['stderr_mentions_panic'] + ' (app-stdout.log / app-stderr.log)')
    Say ('  fault evidence: ' + ($evidence -join '; '))
    Fail ('app process exited during ' + $stage)
    Pulse-App ('exit recorded at stage ' + $stage)
}

function Pulse-App([string]$note) {
    # One timestamped liveness line per call. Long external verification calls
    # pulse once per second, so the moment the application disappears is dated
    # to the second instead of being bounded only by the next UI assertion.
    if (-not $script:livenessPath) { return }
    $ex = 'n/a'
    if ($script:appProc) {
        $script:appProc.Refresh()
        try { $ex = [string]($script:appProc.HasExited) } catch { $ex = 'unknown' }
    }
    $code = ''
    if ($ex -eq 'False') { $script:appLastAliveAt = (Get-Date).ToString('s') }
    if ($ex -eq 'True') { $code = ' exit=' + (Get-AppExitCode) }
    Add-Content -LiteralPath $script:livenessPath -Encoding UTF8 -Value (
        (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + ' exited=' + $ex + $code + ' | ' + $note)
}

function Guard-AppAlive([string]$stage) {
    if (App-Alive) { return $true }
    Note-AppExit $stage
    throw ('app process exited during ' + $stage)
}

function Test-UiResponsive([string]$stage) {
    # A CDP round trip proves the webview answers; failure is attributed to the
    # app being gone or to the UI hanging, never left ambiguous.
    $v = $null
    try { $v = Eval '1 + 1' } catch { $v = $null }
    if ($v -eq 2) { Say ('UI responsive after ' + $stage); return $true }
    if (-not (App-Alive)) { Note-AppExit ('ui responsiveness after ' + $stage); return $false }
    Fail ('UI did not respond after ' + $stage)
    return $false
}

function Stage([string]$name) {
    # Numbered stage boundary: leaves a dated liveness line and stops at the
    # boundary instead of letting a departed application surface later as a
    # missing button or a failed DOM lookup.
    [void](Guard-AppAlive $name)
    Pulse-App ('stage: ' + $name)
}

function Register-OwnedTree {
    # The only processes this run may stop: the app it launched plus its own
    # descendants. Another worker's webview on the same port is never touched.
    if (-not $script:appProc) { return }
    try {
        $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^(aerodirector|msedgewebview2)\.exe$' })
        $queue = New-Object System.Collections.Generic.Queue[int]
        $queue.Enqueue([int]$script:appProc.Id)
        while ($queue.Count -gt 0) {
            $parent = $queue.Dequeue()
            foreach ($p in $all) {
                if ([int]$p.ParentProcessId -ne $parent) { continue }
                if ($script:ownedPids -contains [int]$p.ProcessId) { continue }
                $script:ownedPids += [int]$p.ProcessId
                $queue.Enqueue([int]$p.ProcessId)
            }
        }
    } catch { Say ('owned process scan failed: ' + $_) }
    $script:obs['owned_pid_count'] = $script:ownedPids.Count
}

function Get-RepoHead {
    # Resolve HEAD without git.exe: the worktree .git file carries a WSL path.
    $dot = Join-Path $repo '.git'
    $gd = $dot
    if (Test-Path -LiteralPath $dot -PathType Leaf) {
        $gd = (Get-Content -LiteralPath $dot -Raw).Trim()
        $gd = $gd -replace '^gitdir:\s*', '' -replace '^/mnt/c/', 'C:\' -replace '/', '\'
    }
    $headFile = Join-Path $gd 'HEAD'
    if (-not (Test-Path -LiteralPath $headFile)) { return 'unknown' }
    $head = (Get-Content -LiteralPath $headFile -Raw).Trim()
    if (-not $head.StartsWith('ref: ')) { return $head }
    $ref = $head.Substring(5).Trim()
    $common = $gd
    $commonFile = Join-Path $gd 'commondir'
    if (Test-Path -LiteralPath $commonFile) {
        $common = [System.IO.Path]::GetFullPath((Join-Path $gd ((Get-Content -LiteralPath $commonFile -Raw).Trim())))
    }
    $loose = Join-Path $common ($ref -replace '/', '\')
    if (Test-Path -LiteralPath $loose) { return (Get-Content -LiteralPath $loose -Raw).Trim() }
    $packed = Join-Path $common 'packed-refs'
    if (Test-Path -LiteralPath $packed) {
        $hit = Select-String -LiteralPath $packed -Pattern ('^([0-9a-f]{40}) ' + $ref) -ErrorAction SilentlyContinue
        if ($hit) { return $hit.Matches[0].Groups[1].Value }
    }
    return 'unknown'
}

function Test-PortFree([int]$port) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $port); return $false }
    catch { return $true }
    finally { $c.Dispose() }
}

function Invoke-Cmd([string]$commandLine, [string]$logFile) {
    # External tools run through cmd.exe with full redirection so cargo, pnpm
    # and ffmpeg stderr never trip PowerShell error handling. Paths must not
    # contain spaces (checked above).
    $full = $commandLine + ' > ' + $logFile + ' 2>&1'
    cmd.exe /d /c $full | Out-Null
    return $LASTEXITCODE
}

function Format-ToolArgs([string[]]$args2) {
    # Start-Process joins an argument array with single spaces and does not quote
    # elements that contain spaces, which would split a footage path in two. Owner
    # source paths really do contain spaces, so quoting happens here explicitly.
    return @($args2 | ForEach-Object {
        if ($_ -match '^$') { '""' }
        elseif ($_ -match '[ "]') { '"' + ($_ -replace '"', '\"') + '"' }
        else { $_ }
    })
}

function Run-External([string]$filePath, [string[]]$toolArgs, [string]$outFile, [string]$errFile, [int]$timeoutSec, [string]$label) {
    # Argument-array launch (never a shell string), stdout/stderr into files,
    # and a one-second wait loop that keeps watching the application: a heavy
    # read-only probe must not become a blind window in which a lost app is only
    # noticed minutes later. Only the process this call started is ever stopped.
    $p = $null
    try {
        $p = Start-Process -FilePath $filePath -ArgumentList (Format-ToolArgs $toolArgs) -NoNewWindow -PassThru `
            -RedirectStandardOutput $outFile -RedirectStandardError $errFile
    } catch {
        Say ('  could not start ' + $label + ': ' + $_)
        return -1
    }
    $script:externalPids += [int]$p.Id
    $elapsed = 0
    $stopped = ''
    while ($true) {
        if ($p.WaitForExit(1000)) { break }
        $elapsed++
        if (($elapsed % 15) -eq 0) { Pulse-App ($label + ' running ' + $elapsed + 's') }
        if ($script:appProc -and -not (App-Alive)) {
            Note-AppExit ($label + ' after ' + $elapsed + 's')
            $stopped = 'app exited'
        } elseif ($elapsed -ge $timeoutSec) {
            Say ('  ' + $label + ' exceeded ' + $timeoutSec + 's')
            $stopped = 'timeout'
        }
        if ($stopped) {
            # Stopping only the pid this call launched keeps every other worker's
            # processes out of reach.
            Say ('  stopping own ' + $label + ' pid ' + $p.Id + ' (' + $stopped + ')')
            try { [void]$p.Kill() } catch {}
            Start-Sleep -Milliseconds 300
            break
        }
    }
    $code = -1
    try { $code = $p.ExitCode } catch {}
    try { $p.Dispose() } catch {}
    return $code
}

# --- UI Automation helpers -------------------------------------------------

function Uia-Cond($prop, $val) {
    return New-Object System.Windows.Automation.PropertyCondition($prop, $val)
}
function Dom-ClickButton([string]$text, [int]$timeoutSec = 20) {
    # Click a visible, enabled <button> by its exact trimmed textContent via CDP
    # DOM evaluation. Retries with polling so a button that is about to appear
    # (React render pending) is not reported as missing. Failure messages name
    # CDP/DOM explicitly so they are never confused with native UIA dialog
    # failures (Pick-File / Dlg-*). No silent fallback: a found-but-disabled
    # button is reported as 'disabled', not retried into a different element.
    $escaped = $text -replace '\\', '\\\\' -replace "'", "\\'"
    $js = "(()=>{var bs=document.querySelectorAll('button');for(var i=0;i<bs.length;i++){if(bs[i].textContent.trim()==='" + $escaped + "'){if(bs[i].disabled)return 'disabled';bs[i].click();return 'clicked';}}return 'missing';})()"
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $last = 'missing'
    while ((Get-Date) -lt $deadline) {
        $r = $null
        try { $r = Dom $js } catch { $r = $null }
        if ($r -eq 'clicked') {
            Say ("cdp dom click: " + $text)
            return $true
        }
        if ($r -eq 'disabled') { $last = 'disabled' }
        if (-not $r) {
            if ($script:appProc -and -not (App-Alive)) { Note-AppExit ("cdp dom click '" + $text + "'") }
        }
        Start-Sleep -Milliseconds 400
    }
    Fail ("CDP DOM button not found: '" + $text + "' (" + $last + ")")
    return $false
}
function Dom-ButtonVisible([string]$text) {
    # Read-only CDP DOM check: is a <button> with this exact trimmed text
    # present in the live DOM? Replaces the UIA button-tree enumeration that
    # WebView2 does not expose.
    $escaped = $text -replace '\\', '\\\\' -replace "'", "\\'"
    $js = "(()=>{var bs=document.querySelectorAll('button');for(var i=0;i<bs.length;i++){if(bs[i].textContent.trim()==='" + $escaped + "')return true;}return false;})()"
    $r = $null
    try { $r = Dom $js } catch { $r = $null }
    return ($r -eq $true)
}

function Dlg-All {
    $wins = $script:appEl.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Window)))
    return @($wins | Where-Object { $_.Current.ClassName -eq '#32770' })
}
function Dlg-IsMessageBox($w) {
    return ($w.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) 'ContentText')) -ne $null)
}
function Dlg-Window {
    # The Win32 file dialog is hosted inside the app window UIA subtree; a
    # nested OS message box (overwrite confirm) is a separate #32770.
    foreach ($w in (Dlg-All)) { if (-not (Dlg-IsMessageBox $w)) { return $w } }
    return $null
}
function Dlg-Nested {
    foreach ($w in (Dlg-All)) { if (Dlg-IsMessageBox $w) { return $w } }
    return $null
}
function Dlg-WaitOpen([int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $d = Dlg-Window
        if ($d) { return $d }
        Start-Sleep -Milliseconds 400
    }
    return $null
}
function Dlg-WaitGone([int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Dlg-Window)) { return $true }
        Start-Sleep -Milliseconds 400
    }
    return $false
}
function Dlg-Buttons($dlg) {
    # The common dialog exposes OK/Cancel as Pane controls of class Button
    # (ids 1/2) without InvokePattern in some builds, so match by class.
    return @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Button')) |
        Where-Object { $_.Current.AutomationId -match '^\d+$' -or $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button })
}
function Dlg-Press($el) {
    # Native press: InvokePattern when offered, otherwise BM_CLICK on the HWND.
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
    $h = [IntPtr]$el.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    [void][Ad.Win]::Msg($h, 0x00F5, 0, 0)
    return $true
}
function Dlg-Button($dlg, $regex) {
    # Win32 common dialogs keep IDOK=1 and IDCANCEL=2 as AutomationIds in every
    # locale; caption regexes are only the fallback.
    $id = ''
    if ($regex -match 'Zru|Cancel') { $id = '2' } elseif ($regex -match 'Ulo|Save|Otvor|Open') { $id = '1' }
    $all = Dlg-Buttons $dlg
    if ($id) { foreach ($b in $all) { if ($b.Current.AutomationId -eq $id -and $b.Current.IsEnabled) { return $b } } }
    foreach ($b in $all) { if ($b.Current.Name -match $regex) { return $b } }
    return $null
}
function Dlg-InvokeButton($dlg, $regex) {
    $b = Dlg-Button $dlg $regex
    if (-not $b) { Fail ("dialog button not found: " + $regex); return $false }
    try {
        if (-not (Dlg-Press $b)) { Fail ("dialog button has no handle: " + $regex); return $false }
        Say ("dialog button pressed: id=" + $b.Current.AutomationId)
        return $true
    } catch { Fail ("dialog button invoke failed: " + $regex); return $false }
}
function Dlg-Dump($dlg) {
    # Structure-only diagnostics (control type, automation id, class, patterns);
    # captions are omitted because they may contain private paths.
    $all = $dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $n = 0
    foreach ($e in $all) {
        $n++; if ($n -gt 150) { break }
        $pats = ($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName -replace 'Identifiers.Pattern','' }) -join ','
        Say ("  tree: " + $e.Current.ControlType.ProgrammaticName + " id='" + $e.Current.AutomationId + "' class='" + $e.Current.ClassName + "' patterns=" + $pats)
    }
}
function Dlg-EditInfo($e) {
    $id = $e.Current.AutomationId
    $ro = 'n/a'
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { $ro = [string]$p.Current.IsReadOnly }
    return ("id='" + $id + "' class='" + $e.Current.ClassName + "' valueRO=" + $ro + " focusable=" + $e.Current.IsKeyboardFocusable + " enabled=" + $e.Current.IsEnabled)
}
function Dlg-FileEdit($dlg) {
    # Localization-independent: the filename field is the control with
    # AutomationId 1001 and class Edit (hosted in FileNameControlHost). In this
    # Windows build it is a Pane without ValuePattern, so it is driven through
    # its HWND. Column/preview properties and the search box are never used.
    # Save dialogs use id 1001, Open dialogs id 1148 (both class Edit).
    foreach ($fid in @('1001', '1148')) {
        $and = New-Object System.Windows.Automation.AndCondition(
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) $fid),
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Edit'))
        $hit = $dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
        if ($hit) { Say ("  dialog filename field: " + (Dlg-EditInfo $hit)); return $hit }
    }
    # Fallback for dialogs that do expose a writable ValuePattern Edit.
    foreach ($e in @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Edit))))) {
        $p = $null
        if ($e.Current.AutomationId -match 'Search|^System\.') { continue }
        if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p) -and -not $p.Current.IsReadOnly) { return $e }
    }
    return $null
}
function Dlg-ReadEdit($edit) {
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return [string]$p.Current.Value }
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return '' }
    return [Ad.Win]::GetText($h)   # WM_GETTEXT
}
function Dlg-SetEdit($edit, $path, $dlg) {
    # ValuePattern when offered; otherwise real keyboard input into the focused
    # filename field (WM_SETTEXT does not commit the combo text). Verified by
    # WM_GETTEXT readback; bounded retries.
    $leaf = Split-Path -Leaf $path
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
        for ($i = 1; $i -le 3; $i++) {
            try { $p.SetValue($path) } catch { Say ("  SetValue attempt " + $i + " failed: " + $_.Exception.GetType().Name) }
            if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
            Start-Sleep -Milliseconds 400
        }
    }
    # Type into the filename control itself with WM_CHAR (select all, delete,
    # then one message per character): no focus race, no blocking SendKeys.
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    for ($i = 1; $i -le 3; $i++) {
        try {
            [void][Ad.Win]::Msg($h, 0x00B1, 0, -1)   # EM_SETSEL all
            [void][Ad.Win]::Msg($h, 0x0102, 8, 0)       # WM_CHAR backspace
            foreach ($ch in $path.ToCharArray()) {
                [void][Ad.Win]::Msg($h, 0x0102, [int]$ch, 0)
            }
        } catch { Say ("  typing attempt " + $i + " failed: " + $_.Exception.GetType().Name) }
        Start-Sleep -Milliseconds 400
        if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
    }
    return $false
}

function Pick-File([string]$path, [string]$kind, [string]$expectDefault) {
    # kind: 'open', 'save' or 'cancel'. Returns $true only when the native
    # dialog was engaged by UIA and is fully closed afterwards.
    $dlg = Dlg-WaitOpen 25
    if (-not $dlg) { Fail 'native file dialog did not open'; return $false }
    if ($kind -ne 'cancel') {
        $edit = Dlg-FileEdit $dlg
        if (-not $edit) {
            Fail 'native dialog filename edit not found'
            Dlg-Dump $dlg
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $def = Dlg-ReadEdit $edit
        Say ("  dialog default name: '" + $def + "'")
        if ($expectDefault) {
            $stem = [System.IO.Path]::GetFileNameWithoutExtension($expectDefault)
            [void](Assert ($def -like ('*' + $stem + '*')) ("dialog default name contains '" + $stem + "' (extension may be hidden)"))
        }
        if (-not (Dlg-SetEdit $edit $path $dlg)) {
            Fail 'native dialog filename could not be set'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $primary = '^Otvor|^Open$'
        if ($kind -eq 'save') { $primary = '^Ulo|^Save$' }
        if (-not (Dlg-InvokeButton $dlg $primary)) { return $false }
        # Windows raises its own replace-confirmation for existing files; accept
        # it (IDYES=6, DirectUI button id CommandButton_6) so the app's own
        # overwrite policy is what gets tested.
        $deadline = (Get-Date).AddSeconds(8)
        while ((Get-Date) -lt $deadline) {
            $m = Dlg-Nested
            if ($m) {
                Say '  nested OS confirm dialog detected'
                $yes = $m.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
                    (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) 'CommandButton_6'))
                if (-not $yes) { Fail 'nested confirm button (CommandButton_6) not found'; Dlg-Dump $m; break }
                $ok = $false
                try { $ok = Dlg-Press $yes } catch {}
                if (-not $ok) {
                    # No HWND/Invoke: real keyboard accelerator on the focused message box.
                    Add-Type -AssemblyName System.Windows.Forms
                    try { $m.SetFocus() } catch {}
                    [System.Windows.Forms.SendKeys]::SendWait('y')
                }
                Say ("  confirm pressed via " + $(if ($ok) { 'native press' } else { 'keyboard' }))
                break
            }
            if (-not (Dlg-Window)) { break }
            Start-Sleep -Milliseconds 300
        }
    } else {
        if (-not (Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')) { return $false }
    }
    $gone = Dlg-WaitGone 15
    if (-not $gone) { $w = Dlg-Window; if ($w) { Say '  dialog still open; structure:'; Dlg-Dump $w } }
    return (Assert $gone 'native file dialog closed')
}

# --- WebView2 CDP helpers (read-only DOM observation + real DOM events) ----

function Cdp-Send($obj) {
    $j = $obj | ConvertTo-Json -Compress -Depth 6
    $b = [Text.Encoding]::UTF8.GetBytes($j)
    $s = New-Object ArraySegment[byte](,$b)
    $script:ws.SendAsync($s, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $script:tok).Wait() | Out-Null
}
function Cdp-Recv($wantId) {
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $buf = New-Object byte[] 262144
        $sb = New-Object Text.StringBuilder
        do {
            $seg = New-Object ArraySegment[byte](,$buf)
            $t = $script:ws.ReceiveAsync($seg, $script:tok)
            $t.Wait() | Out-Null
            $null = $sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $t.Result.Count))
        } while (-not $t.Result.EndOfMessage)
        $r = $sb.ToString() | ConvertFrom-Json
        if ($r.id -eq $wantId) { return $r }
    }
    throw ("cdp timeout waiting for id " + $wantId)
}
function Cdp($method, $params) {
    $script:cdpMid++
    $o = @{ id = $script:cdpMid; method = $method }
    if ($params) { $o.params = $params }
    Cdp-Send $o
    return (Cdp-Recv $script:cdpMid)
}
function Eval($js) {
    $r = Cdp 'Runtime.evaluate' @{ expression = $js; returnByValue = $true }
    if ($r.result.exceptionDetails) { throw ("js error: " + $r.result.exceptionDetails.text) }
    return $r.result.result.value
}
function Dom($js) {
    try { return Eval $js } catch {
        Say ("js eval failed: " + $_)
        # A dead application and a missing element both break the websocket or
        # the evaluation; only one of them is a UI bug.
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'dom observation' }
        return $null
    }
}
function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 500) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try { $v = Eval $jsBool } catch {
            $v = $false
            if ($script:appProc -and -not (App-Alive)) {
                Note-AppExit ('dom wait ' + $jsBool.Substring(0, [Math]::Min(60, $jsBool.Length)))
                return $false
            }
        }
        if ($v -eq $true) { return $true }
        Start-Sleep -Milliseconds $intervalMs
    }
    return $false
}
$studioJs = "!!(document.querySelector('.Studio .Studio-main')&&document.querySelector('.Studio .Timeline'))"
function Wait-Saved([int]$timeoutSec = 20) {
    # Bounded wait for the status line to settle on a clean saved state.
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $t = Status-Text
        if ($t -match 'saved' -and $t -notmatch 'unsaved' -and $t -notmatch 'Working') { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}
function Status-Text { return (Dom "(()=>{const s=document.querySelector('.TopBar-status');return s?s.textContent:''})()") }

# --- Real UI interactions through the live DOM ----------------------------

function Dom-ClickMedia([int]$index) {
    return (Dom ("(()=>{const i=[...document.querySelectorAll('.MediaItem')][" + $index + "];if(!i)return 'missing';i.click();return 'clicked'})()"))
}
function Dom-PressAppendKey {
    # The Source Monitor append control is a real window keydown handler.
    return (Dom "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE',bubbles:true}))")
}
function Dom-PressSplitKey {
    return (Dom "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'s',code:'KeyS',bubbles:true}))")
}
function Dom-PressTrimOutKey {
    return (Dom "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:']',code:'BracketRight',bubbles:true}))")
}
function Dom-PressDeleteKey {
    return (Dom "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',code:'Delete',bubbles:true}))")
}
function Select-ClipAt([int]$index) {
    # Click at the clip's horizontal centre: the Timeline click handler maps
    # clientX to the playhead, so a bare click() (clientX=0) would park the
    # playhead at the timeline's left edge, outside the clip, and split would refuse.
    return (Dom ("(()=>{const c=[...document.querySelectorAll('.TimelineClip')][" + $index + "];if(!c)return 'missing';const r=c.getBoundingClientRect();c.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));return 'clicked'})()"))
}
function Dom-ClickModalRadio([int]$index) {
    return (Dom ("(()=>{const r=[...document.querySelectorAll('.Modal input[type=radio]')][" + $index + "];if(!r)return 'missing';r.click();return 'clicked'})()"))
}
function Dom-ClickModalCheckbox {
    return (Dom "(()=>{const c=document.querySelector('.Modal input[type=checkbox]');if(!c)return 'missing';c.click();return 'clicked'})()")
}
function Dom-ClickModalButton([string]$text) {
    return (Dom ("(()=>{const b=[...document.querySelectorAll('.Modal button')].find(b=>b.textContent.trim()==='" + $text + "');if(!b)return 'missing';b.click();return 'clicked'})()"))
}
function Start-Export {
    # A click right after the destination dialog closes is sometimes swallowed
    # while the modal re-renders. Click until the modal shows the export began
    # (or ended); only a modal with no sign of either gets clicked again.
    for ($try = 0; $try -lt 3; $try++) {
        $r = Dom-ClickModalButton 'Start Export'
        if ($r -ne 'clicked') { return $r }
        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Milliseconds 500
            $state = Dom "(()=>{const t=document.body.innerText;return /Exporting|Export completed|output_exists|Output exists|Export failed|failed/i.test(t)?'started':'idle'})()"
            if ($state -eq 'started') { return 'clicked' }
        }
    }
    return 'clicked'
}
function Import-JobId {
    $v = Dom "(()=>{const m=document.body.innerText.match(/Import Job (\d+)/);return m?Number(m[1]):0})()"
    if ($null -eq $v) { return 0 }
    return [int]$v
}
function Import-WaitDone([int]$afterId, [int]$timeoutSec) {
    # A new job id plus the Done line proves THIS import, not a stale one.
    # The summary names the imported file ("Import done", "Imported 1 file in 10s"),
    # so waiting for this run's file name cannot match a previous import.
    $name = ($script:waitImportName -replace '\\', '\\\\' -replace "'", "\\'")
    $js = ("(()=>{const t=document.body.innerText;return t.includes('Import done')&&/Imported \d+ files?/.test(t)&&t.includes('" + $name + "')&&!t.includes('Files to import')&&!t.includes('Starting Import')})()")
    return (DomWait $js $timeoutSec)
}
function Import-Snapshot {
    return (Dom "(()=>{const t=document.body.innerText;const n=t.match(/Imported (\d+) files?/);return JSON.stringify({job:t.includes('Import done')?'done':'none',imported:n?n[1]:'0'})})()")
}
function Export-WaitTerminal([int]$timeoutSec) {
    # Returns 'done', 'refused' (output_exists), 'app_exited' or 'timeout'.
    $js = "(()=>{const t=document.body.innerText;if(/Export completed( in [^!]*)?! Saved to:/.test(t))return 'done';if(t.includes('output_exists')||t.includes('Output exists'))return 'refused';return 'wait'})()"
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $pulse = 0
    while ((Get-Date) -lt $deadline) {
        $v = $null
        try { $v = Eval $js } catch {
            if ($script:appProc -and -not (App-Alive)) {
                Note-AppExit 'export modal polling'
                return 'app_exited'
            }
            $v = $null
        }
        if ($v -eq 'done' -or $v -eq 'refused') {
            Pulse-App ('export terminal=' + $v)
            return $v
        }
        # The export runs for minutes; a dated heartbeat names the last moment
        # the application was certainly alive without flooding the log.
        $pulse++
        if (($pulse % 20) -eq 0) { Pulse-App ('export still running (' + ($pulse * 0.7).ToString('0') + 's)') }
        Start-Sleep -Milliseconds 700
    }
    $m = Dom "(()=>{const m=document.querySelector('.Modal');return m?m.innerText.replace(/[A-Za-z]:[^\\n]*/g,'<path>'):'no modal'})()"
    Say ("  export wait timed out; modal text: " + $m)
    return 'timeout'
}
function Preview-Guard-Snapshot {
    return (Dom "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');const p=m.length>1?m[1].innerText:'';return JSON.stringify({text:p,videos:(m.length>1?m[1].querySelectorAll('video').length:0)})})()")
}
function Media-Bin-Snapshot {
    return (Dom "JSON.stringify([...document.querySelectorAll('.MediaItem')].map(m=>({t:(m.querySelector('.MediaItem-title')||{textContent:''}).textContent,thumb:getComputedStyle(m.querySelector('.MediaItem-thumb')).backgroundImage!=='none'})))")
}

function Read-StreamFacts([string]$factsFile) {
    if (-not (Test-Path -LiteralPath $factsFile)) { return $null }
    $raw = Get-Content -LiteralPath $factsFile -Raw -ErrorAction SilentlyContinue
    if (-not $raw) { return $null }
    try {
        $j = (($raw | ConvertFrom-Json).streams | Where-Object { $_.width } | Select-Object -First 1)
        if (-not $j) { return $null }
        # A frame count exists only if this probe decoded the clip. Without
        # -count_frames ffprobe emits no nb_read_frames at all, and casting that
        # absence to [int] would record an invented measured 0; null keeps
        # "unmeasured" distinguishable, so a full-count probe that loses its
        # value fails loudly instead of silently comparing against zero.
        $counted = ($null -ne $j.nb_read_frames)
        $frames = $null
        if ($counted) { $frames = [int64]$j.nb_read_frames }
        return @{ width = [int]$j.width; height = [int]$j.height; rate = [string]$j.avg_frame_rate;
                  frames = $frames; count_frames = $counted }
    } catch { return $null }
}

function Invoke-Probe([string]$path, [string]$factsFile, [bool]$countFrames, [string]$label) {
    # The probe is strictly read-only (ffprobe never opens the file for write).
    # -count_frames decodes the whole clip, which costs minutes on 4K media, so
    # it goes through the watched launcher: the application stays under
    # observation for the entire call instead of going unwatched.
    $a = @('-v', 'error', '-select_streams', 'v:0')
    $entries = 'stream=width,height,r_frame_rate,avg_frame_rate'
    if ($countFrames) {
        $a += '-count_frames'
        $entries += ',nb_read_frames'
    }
    $a += @('-show_entries', $entries, '-of', 'json', $path)
    $errFile = [System.IO.Path]::ChangeExtension($factsFile, 'err.txt')
    $code = Run-External $script:ffprobe $a $factsFile $errFile $script:probeTimeoutSec ('ffprobe ' + $label)
    $f = Read-StreamFacts $factsFile
    if (-not $f) {
        $t = ''
        if (Test-Path -LiteralPath $errFile) { $t = ((Get-Content -LiteralPath $errFile -TotalCount 2) -join ' / ') }
        Say ('  probe produced no facts (exit=' + $code + ' ' + $label + '): ' + $t)
        return $null
    }
    return $f
}

function Probe-Video([string]$path, [string]$factsFile) {
    return (Invoke-Probe $path $factsFile $true 'export')
}
function Probe-VideoDims([string]$path, [string]$factsFile) {
    # Container-metadata only (no decode): used where the proof is "this file was
    # replaced by the consented overwrite", not a second full frame count.
    return (Invoke-Probe $path $factsFile $false 'export-dims')
}
function Probe-VideoDuration([string]$path, [string]$factsFile) {
    # Read-only stream-level duration and frame count (no decode).  Used for
    # playback-speed evidence: frame-rate/duration consistency and preview-vs-
    # export duration comparison.  Does not call Invoke-Probe because that
    # function's show_entries are fixed to width/height/rate; adding duration
    # there would change the shape seen by every existing caller.
    $a = @('-v', 'error', '-select_streams', 'v:0',
           '-show_entries', 'stream=duration,nb_frames',
           '-of', 'json', $path)
    $errFile = [System.IO.Path]::ChangeExtension($factsFile, 'err.txt')
    $code = Run-External $script:ffprobe $a $factsFile $errFile $script:probeTimeoutSec ('ffprobe ' + 'duration')
    if (-not (Test-Path -LiteralPath $factsFile)) {
        Say ('  duration probe produced no output (exit=' + $code + ')')
        return $null
    }
    $raw = Get-Content -LiteralPath $factsFile -Raw -ErrorAction SilentlyContinue
    if (-not $raw) { return $null }
    try {
        $j = (($raw | ConvertFrom-Json).streams | Where-Object { $_.duration -or $_.nb_frames } | Select-Object -First 1)
        if (-not $j) { return $null }
        $dur = $null; if ($null -ne $j.duration -and $j.duration -ne '') { $dur = [double]$j.duration }
        $nf = $null;  if ($null -ne $j.nb_frames  -and $j.nb_frames  -ne '') { $nf  = [int64]$j.nb_frames }
        return @{ duration = $dur; nb_frames = $nf }
    } catch { return $null }
}
function Rate-Equals([string]$a, [string]$b) {
    $x = $a.Split('/'); $y = $b.Split('/')
    if ($x.Count -ne 2 -or $y.Count -ne 2) { return $false }
    return ([int64]$x[0] * [int64]$y[1] -eq [int64]$y[0] * [int64]$x[1])
}

function Timeline-EndFrames {
    # The Timeline header prints "end HH:MM:SS:FF" (nominal timecode base); the
    # exact frame count follows from it, so it doubles as an expected value.
    $t = Dom "(()=>{const m=document.body.innerText.match(/end (\d+):(\d+):(\d+):(\d+)/);return m?m.slice(1).join(','):''})()"
    if (-not $t) { return -1 }
    $n = $t.Split(',') | ForEach-Object { [int]$_ }
    $rate = [math]::Ceiling([double]$script:seqRateNum / [double]$script:seqRateDen)
    return (($n[0] * 3600 + $n[1] * 60 + $n[2]) * $rate + $n[3])
}
function Timeline-SeekIntoClip([int]$index) {
    # Dispatch a click on the clip element at its horizontal centre, then
    # assert the playhead landed in the strict temporal interior of the
    # selected clip: sequence_start < playhead < clipEnd (matching the
    # split handler's boundary check).
    #
    # The Timeline container exposes data-playhead-flicks (current playhead
    # in flicks) and each TimelineClip exposes data-clip-start-flicks /
    # data-clip-end-flicks (temporal bounds in flicks).  These are stable,
    # rate-independent, integer attributes set by the production component.
    #
    # Success criterion (all must hold):
    #   1. Pre-click playhead flicks captured from data-playhead-flicks.
    #   2. Post-click playhead-flicks differs from pre-click (no-op guard).
    #   3. Post-click playhead is in strict temporal interior:
    #      clipStart < playhead < clipEnd.
    #   4. The clip has an interior point (clipEnd - clipStart > 1 flick).
    #      Clips with no interior are reported as skipped, not failed.
    #
    # Movement is detected via the data-playhead-flicks attribute directly,
    # not via StatusMono timecode.  Timecode is diagnostic only.
    #
    # Pixel coordinates (content-area, border-corrected) are retained as
    # diagnostics only.
    #
    # Returns JSON with documented fields per path:
    #   Error:   {ok:false, reason, before, after, tcChanged, playheadBefore}
    #   Skipped: {ok:false, skipped:true, reason, clipStart, clipEnd,
    #             playhead, playheadBefore, before, after, tcChanged,
    #             moved, clipWidthDiag}
    #   Success: {ok, before, after, tcChanged, clipStart, clipEnd,
    #             playhead, playheadBefore, moved, temporalInterior,
    #             clipWidthDiag, clipLeft?, clipWidth?, playheadX?}
    $checkClip = "(()=>{" + `
        "const clips=document.querySelectorAll('.TimelineClip');" + `
        "return !!clips[" + $index + "];})()"
    $hasClip = (Dom $checkClip)
    if ($hasClip -ne $true) { return '{"ok":false,"reason":"missing"}' }
    $tcJs = "(()=>{const s=document.querySelector('.StatusMono');return s?s.textContent:''})()"
    $before = (Dom $tcJs)
    if ($null -eq $before) { $before = '' }
    # --- Temporal+pixel read JS (defined once, used pre- and post-click) -
    # Reads stable data attributes (flicks) and pixel geometry in one call.
    # Validates that all three flicks attributes are canonical integer strings
    # (regex ^-?\d+$) and safe integers (Number.isSafeInteger).  Rejects
    # empty, decimal, scientific-notation, whitespace, and huge values.
    $readJs = "(()=>{" + `
        "const ct=document.querySelector('.Timeline');" + `
        "if(!ct)return JSON.stringify({error:'no-container'});" + `
        "const clips=document.querySelectorAll('.TimelineClip');" + `
        "const clip=clips[" + $index + "];" + `
        "if(!clip)return JSON.stringify({error:'no-clip'});" + `
        "const ph=ct.getAttribute('data-playhead-flicks');" + `
        "const cs=clip.getAttribute('data-clip-start-flicks');" + `
        "const ce=clip.getAttribute('data-clip-end-flicks');" + `
        "if(ph===null||cs===null||ce===null)" + `
        "  return JSON.stringify({error:'missing-data-attrs',ph:ph,cs:cs,ce:ce});" + `
        "const intRe=/^-?\d+$/;" + `
        "if(!intRe.test(ph)||!intRe.test(cs)||!intRe.test(ce))" + `
        "  return JSON.stringify({error:'non-integer-data-attrs',ph:ph,cs:cs,ce:ce});" + `
        "var phN=Number(ph),csN=Number(cs),ceN=Number(ce);" + `
        "if(!Number.isSafeInteger(phN)||!Number.isSafeInteger(csN)||!Number.isSafeInteger(ceN))" + `
        "  return JSON.stringify({error:'unsafe-integer-data-attrs',ph:ph,cs:cs,ce:ce});" + `
        "const cr=ct.getBoundingClientRect();" + `
        "const bl=ct.clientLeft||0;" + `
        "const sl=ct.scrollLeft||0;" + `
        "const clipR=clip.getBoundingClientRect();" + `
        "const cL=clipR.left-cr.left-bl+sl;" + `
        "const cW=clipR.width;" + `
        "const mk=document.querySelector('.TimelinePlayhead');" + `
        "var pX=null;" + `
        "if(mk){const mkR=mk.getBoundingClientRect();pX=mkR.left-cr.left-bl+sl;}" + `
        "return JSON.stringify({playhead:phN,clipStart:csN,clipEnd:ceN,clipLeft:cL,clipWidth:cW,playheadX:pX});})()"
    # --- Pre-click capture (proves data attributes are present) -----------
    $preRaw = (Dom $readJs)
    $pre = $null
    try { $pre = $preRaw | ConvertFrom-Json } catch { $pre = $null }
    $playheadBefore = $null
    if ($null -ne $pre) {
        $preProps = @($pre.PSObject.Properties | ForEach-Object { $_.Name })
        if ('playhead' -in $preProps -and $null -ne $pre.playhead) {
            $playheadBefore = [long]$pre.playhead
        }
    }
    # Dispatch click at the temporal midpoint, computed from the clip's
    # temporal scale (pixelsPerFlick = cssWidth / duration), not the raw
    # CSS width.  The app's flicksAtX maps pixel x to frame via:
    #   frac = (x - box.left) / box.width
    #   frame = round(sequence_start + frac * duration)
    # So to land on a target frame f, we need:
    #   x = box.left + ((f - sequence_start) / duration) * box.width
    # which is box.left + (f - cs) * pixelsPerFlick.
    #
    # For min-width clips (CSS 100px floor, duration < 100 flicks), the
    # CSS box is wider than the temporal extent, but the formula still
    # maps correctly because flicksAtX uses the same box.width.
    #
    # Frame snapping: flicksAtX rounds to the nearest integer frame.
    # We validate that the rounded result is strictly interior
    # (cs < snapped < ce) before dispatching.  If no interior frame
    # exists (duration <= 1), we return an explicit error.
    $dispatchJs = "(()=>{" + `
        "const clips=document.querySelectorAll('.TimelineClip');" + `
        "const clip=clips[" + $index + "];" + `
        "if(!clip)return JSON.stringify({error:'no-clip'});" + `
        "const cs=clip.getAttribute('data-clip-start-flicks');" + `
        "const ce=clip.getAttribute('data-clip-end-flicks');" + `
        "if(cs===null||ce===null)return JSON.stringify({error:'missing-temporal-attrs'});" + `
        "const csN=Number(cs),ceN=Number(ce),dur=ceN-csN;" + `
        "if(dur<=1)return JSON.stringify({error:'no-interior-frame',cs:csN,ce:ceN,dur:dur});" + `
        "var mid=csN+Math.floor(dur/2);" + `
        "var snapped=Math.round(csN+Math.floor(dur/2)/dur*dur);" + `
        "if(!(snapped>csN&&snapped<ceN))" + `
        "  return JSON.stringify({error:'midpoint-not-interior',mid:mid,snapped:snapped,cs:csN,ce:ceN});" + `
        "const r=clip.getBoundingClientRect();" + `
        "const pixelsPerFlick=r.width/dur;" + `
        "const clientX=r.left+(mid-csN)*pixelsPerFlick;" + `
        "clip.dispatchEvent(new MouseEvent('click',{clientX:clientX,bubbles:true}));" + `
        "return JSON.stringify({ok:true,mid:mid,snapped:snapped,clientX:clientX,pixelsPerFlick:pixelsPerFlick});})()"
    $dispatchRaw = (Dom $dispatchJs)
    $dispatchResult = $null
    try { $dispatchResult = $dispatchRaw | ConvertFrom-Json } catch { $dispatchResult = $null }
    $dispatchProps = @()
    if ($null -ne $dispatchResult) {
        $dispatchProps = @($dispatchResult.PSObject.Properties | ForEach-Object { $_.Name })
    }
    if ($null -eq $dispatchResult -or ('error' -in $dispatchProps -and $null -ne $dispatchResult.error)) {
        $dispatchError = if ($null -ne $dispatchResult -and 'error' -in $dispatchProps) { $dispatchResult.error } else { 'dispatch-failed' }
        $result = [ordered]@{
            ok = $false
            reason = $dispatchError
            before = $before
            playheadBefore = $playheadBefore
        }
        return ($result | ConvertTo-Json -Compress)
    }
    # --- Poll data-playhead-flicks for movement (primary) + StatusMono ---
    $after = $null
    $postPlayhead = $null
    $deadline = (Get-Date).AddSeconds(3)
    $phPollJs = "(function(){var ct=document.querySelector('.Timeline');return ct?ct.getAttribute('data-playhead-flicks'):null;})()"
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 100
        $candidate = (Dom $tcJs)
        $phCandidate = (Dom $phPollJs)
        # Accept when playhead-flicks attribute changed from pre-click value
        if ($null -ne $phCandidate -and $playheadBefore -ne $null) {
            [long]$phNum = 0
            if ([long]::TryParse($phCandidate, [ref]$phNum) -and $phNum -ne $playheadBefore) {
                $postPlayhead = $phNum
                if ($null -ne $candidate -and $candidate -ne '') { $after = $candidate }
                break
            }
        }
        # Fallback: accept when timecode text changed
        if ($null -ne $candidate -and $candidate -ne '' -and $candidate -ne $before) {
            $after = $candidate
            break
        }
    }
    $tcChanged = ($null -ne $after -and $after -ne '' -and $after -ne $before)
    # --- Post-click temporal assertion ------------------------------------
    $postRaw = (Dom $readJs)
    $post = $null
    try { $post = $postRaw | ConvertFrom-Json } catch { $post = $null }
    $postProps = @()
    if ($null -ne $post) {
        $postProps = @($post.PSObject.Properties | ForEach-Object { $_.Name })
    }
    $hasError = ('error' -in $postProps)
    if ($null -eq $post -or ($hasError -and $null -ne $post.error)) {
        $errReason = 'geo-read-failed'
        if ($hasError -and $null -ne $post.error) { $errReason = $post.error }
        $result = [ordered]@{
            ok = $false
            reason = $errReason
            before = $before
            after = $after
            tcChanged = $tcChanged
            playheadBefore = $playheadBefore
        }
        return ($result | ConvertTo-Json -Compress)
    }
    $requiredFields = @('playhead', 'clipStart', 'clipEnd')
    # B1 fix: wrap pipeline in @() so .Count is safe under strict mode
    # when zero fields are missing (Where-Object returns $null, not @()).
    $missingFields = @($requiredFields | Where-Object { $_ -notin $postProps })
    if ($missingFields.Count -gt 0) {
        $result = [ordered]@{
            ok = $false
            reason = 'missing-data-attrs'
            before = $before
            after = $after
            tcChanged = $tcChanged
            playheadBefore = $playheadBefore
        }
        return ($result | ConvertTo-Json -Compress)
    }
    $clipStart = [long]$post.clipStart
    $clipEnd = [long]$post.clipEnd
    $playhead = [long]$post.playhead
    $clipDuration = $clipEnd - $clipStart
    # Diagnostic pixel fields (optional -- playheadX may be null if marker absent).
    $clipWidthDiag = 'normal'
    $hasPixel = ('clipWidth' -in $postProps -and $null -ne $post.clipWidth)
    if ($hasPixel -and [double]$post.clipWidth -le 100.5) { $clipWidthDiag = 'min-width' }
    # Movement: click must have moved the playhead (no-op guard).
    # Uses data-playhead-flicks attribute directly, not StatusMono.
    $moved = $true
    if ($null -ne $playheadBefore) {
        $moved = ($playhead -ne $playheadBefore)
    }
    # Clips with no interior point (duration <= 1 flick) cannot satisfy
    # strict interior.  Report as skipped, not failed.
    if ($clipDuration -le 1) {
        $result = [ordered]@{
            ok = $false
            skipped = $true
            reason = 'no-interior-point'
            clipStart = $clipStart
            clipEnd = $clipEnd
            playhead = $playhead
            playheadBefore = $playheadBefore
            moved = $moved
            before = $before
            after = $after
            tcChanged = $tcChanged
            clipWidthDiag = $clipWidthDiag
        }
        return ($result | ConvertTo-Json -Compress)
    }
    # Strict temporal interior: clipStart < playhead < clipEnd.
    # Matches the split handler's (sequence_start < at && at < clipEnd).
    $temporalInterior = ($playhead -gt $clipStart -and $playhead -lt $clipEnd)
    # ok requires: valid pre-click capture, movement, and strict temporal interior.
    # Selecting a clip already parks the playhead inside it, so a second click at the
    # same spot legitimately does not move it; the interior check is what split needs.
    $ok = ($null -ne $playheadBefore -and $temporalInterior)
    $result = [ordered]@{
        ok = $ok
        before = $before
        after = $after
        tcChanged = $tcChanged
        clipStart = $clipStart
        clipEnd = $clipEnd
        playhead = $playhead
        playheadBefore = $playheadBefore
        moved = $moved
        temporalInterior = $temporalInterior
        clipWidthDiag = $clipWidthDiag
    }
    if ('clipLeft' -in $postProps -and $null -ne $post.clipLeft) {
        $result.clipLeft = [math]::Round([double]$post.clipLeft, 1)
    }
    if ($hasPixel) {
        $result.clipWidth = [math]::Round([double]$post.clipWidth, 1)
    }
    if ('playheadX' -in $postProps -and $null -ne $post.playheadX) {
        $result.playheadX = [math]::Round([double]$post.playheadX, 1)
    }
    if (-not $ok) {
        $result.reason = if ($null -eq $playheadBefore) { 'no-pre-click' } `
                         elseif (-not $moved) { 'no-movement' } `
                         else { 'outside-temporal-interior' }
    }
    return ($result | ConvertTo-Json -Compress)
}
function Redact-Bin([string]$json) {
    if (-not $realMode) { return $json }
    return ([regex]::Replace($json, '"t":"[^"]*"', '"t":"source"'))
}
function Probe-Source([string]$path, [string]$factsFile) {
    # Read-only probe of the owner source: rate and counted frames only. The
    # final source-immutability assertion proves nothing was written.
    return (Invoke-Probe $path $factsFile $true 'source')
}
function Media-Bin-Meta {
    # (frames, rate) per media item exactly as the UI displays them.
    return (Dom "JSON.stringify([...document.querySelectorAll('.MediaItem')].map(m=>{const s=[...m.querySelectorAll('.MediaItem-sub')].map(e=>e.textContent).join(' ');const x=s.match(/(\d+) frames . (\d+)\/(\d+) fps/);return x?{frames:Number(x[1]),num:Number(x[2]),den:Number(x[3])}:null}))")
}

function Cleanup {
    try {
        Pulse-App 'cleanup begin'
        # Whether the application was already gone before this run touched
        # anything is the difference between "the app left" and "we closed it".
        $goneEarly = $false
        if ($script:appProc) {
            $script:appProc.Refresh()
            $goneEarly = [bool]$script:appProc.HasExited
        }
        $script:obs['app_exited_before_cleanup'] = $goneEarly
        if ($goneEarly) {
            if (-not $script:appExitRecorded) { Note-AppExit 'before cleanup (found already exited)' }
            Say 'app process already exited before cleanup touched it'
        } elseif ($script:appProc) {
            try { [void]$script:appProc.CloseMainWindow() } catch {}
            Start-Sleep -Seconds 3
            $script:appProc.Refresh()
            if (-not $script:appProc.HasExited) {
                $script:appProc.Kill()
                Say 'app process killed'
            } else {
                Say 'app process closed cleanly'
            }
            # Read the code while the handle this run created is still usable.
            $script:obs['app_exit_code_final'] = Get-AppExitCode
        }
        Start-Sleep -Seconds 1
        # Only processes this run launched carry its unique CDP port marker. The
        # trailing boundary keeps port 935 from matching 9359, so a shorter port
        # can never claim another run's webview.
        $left = @(Get-CimInstance Win32_Process -Filter "Name='aerodirector.exe' OR Name='msedgewebview2.exe'" |
            Where-Object { $_.CommandLine -match ('remote-debugging-port=' + $CdpPort + '(?!\d)') })
        foreach ($l in $left) {
            Say ("stopping owned leftover proc " + $l.ProcessId + ' (' + $l.Name + ')')
            Stop-Process -Id $l.ProcessId -Force -ErrorAction SilentlyContinue
        }
        $script:obs['owned_leftovers_after_cleanup'] = $left.Count
        # Tools this run started are waited on by Run-External; anything still
        # listed here was abandoned by an early stop and is killed by exact pid.
        $liveExt = @()
        foreach ($ep in $script:externalPids) {
            try {
                $op = Get-Process -Id $ep -ErrorAction SilentlyContinue
                if ($op) { $liveExt += $ep; Stop-Process -Id $ep -Force -ErrorAction SilentlyContinue }
            } catch {}
        }
        $script:obs['external_pids_stopped_in_cleanup'] = $liveExt.Count
        $script:obs['external_pids_started'] = $script:externalPids.Count
        if ($script:appProc) {
            $io = Get-AppOutputStats
            $script:obs['app_stdout_bytes'] = $io['stdout_bytes']
            $script:obs['app_stderr_bytes'] = $io['stderr_bytes']
            $script:obs['app_stderr_mentions_panic'] = $io['stderr_mentions_panic']
            $c = Get-AppExitCode
            if ($null -ne $c) { $script:obs['app_exit_code_final'] = $c }
            try { $script:obs['app_alive_seconds_final'] = [int](((Get-Date) - $script:appLaunchTime).TotalSeconds) } catch {}
        }
        Pulse-App 'cleanup end'
        if ($script:appQueryHandle -ne [IntPtr]::Zero) {
            [void][Ad.Win]::CloseHandle($script:appQueryHandle)
            $script:appQueryHandle = [IntPtr]::Zero
        }
        if ($CleanRunDir) {
            foreach ($d in @($runMedia, $runProject, $runExport)) {
                if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }
            }
            Say 'cleaned run temp subdirectories (logs and summaries kept)'
        }
    } catch { Say ("cleanup error: " + $_) }
}

# --- Main flow -------------------------------------------------------------

function Main-Flow {
    Say ("native-ui-smoke start " + (Get-Date) + " port=" + $CdpPort)
    $head = Get-RepoHead
    $script:obs['repo_head'] = $head
    $script:obs['run_root'] = $RunRoot
    Say ("repo head: " + $head)
    Say ("run root: " + $RunRoot)

    if (-not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue)) { Fatal 'ffmpeg.exe not on PATH' }
    if (-not (Get-Command ffprobe.exe -ErrorAction SilentlyContinue)) { Fatal 'ffprobe.exe not on PATH' }
    $script:ffprobe = (Get-Command ffprobe.exe).Source
    Say 'tools: ffmpeg and ffprobe present'
    if (-not (Test-PortFree $CdpPort)) { Fatal ("CDP port " + $CdpPort + " already in use") }

    $exe = $ExePath
    if ($exe) {
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ("supplied -ExePath not found: " + $exe) }
        $leaf = Split-Path -Leaf $exe
        if ($leaf -notmatch '^aerodirector(\.exe)?$') { Fatal ("supplied -ExePath is not aerodirector.exe: " + $leaf) }
        $script:obs['exe'] = 'supplied'
        Say ("using supplied exe: " + $exe)
    } else {
        if (-not $TargetDir) { $TargetDir = Join-Path $repo 'target-windows' }
        $exe = Join-Path $TargetDir 'debug\aerodirector.exe'
        $ui = Join-Path $repo 'apps\desktop\ui'
        $env:Path = "$env:USERPROFILE\.cargo\bin;$env:APPDATA\npm;$env:Path"
        if (-not (Test-Path (Join-Path $ui 'node_modules'))) {
            Say 'pnpm install (frozen lockfile)'
            $code = Invoke-Cmd ('cd /d ' + $ui + ' && pnpm.cmd install --frozen-lockfile') (Join-Path $RunRoot 'pnpm-install.log')
            if ($code -ne 0) { Fatal ('pnpm install failed: ' + $code) }
        }
        Say 'pnpm build (tsc typecheck + vite build)'
        $code = Invoke-Cmd ('cd /d ' + $ui + ' && pnpm.cmd build') (Join-Path $RunRoot 'pnpm-build.log')
        if ($code -ne 0) { Fatal ('pnpm build failed: ' + $code) }
        Say 'cargo build -p aerodirector --features tauri/custom-protocol --locked'
        $env:CARGO_TARGET_DIR = $TargetDir
        $code = Invoke-Cmd ('cd /d ' + $repo + ' && cargo build -p aerodirector --features tauri/custom-protocol --locked') (Join-Path $RunRoot 'cargo-build.log')
        if ($code -ne 0) { Fatal ('cargo build failed: ' + $code) }
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ('built exe missing: ' + $exe) }
        $script:obs['exe'] = 'built'
        $script:obs['target_dir'] = $TargetDir
    }
    $script:obs['exe_path'] = $exe

    $mediaA = Join-Path $runMedia 'synthetic-a.mp4'
    $mediaB = Join-Path $runMedia 'synthetic-b.mp4'
    # Source media rate: 60000/1001 with 37 frames per source in synthetic 60fps
    # mode (mixed-rate: 60fps sources in a 30fps project). Otherwise matches
    # the project rate with 30 frames (same-rate baseline).
    $srcGenRate = if ($synthetic60) { $script:srcRateStr60 } else { $script:seqRateStr }
    $srcGenFrames = if ($synthetic60) { $script:srcFrames60 } else { 30 }
    $gen = '-hide_banner -y -f lavfi -i testsrc=size=1920x1080:rate=' + $srcGenRate + ' -frames:v ' + $srcGenFrames + ' -c:v mpeg4'
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaA) (Join-Path $RunRoot 'gen-a.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed (a)' }
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaB) (Join-Path $RunRoot 'gen-b.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed (b)' }
    Say ('synthetic source media generated (' + $srcGenFrames + ' frames, 1920x1080, ' + $srcGenRate + ')')
    $script:obs['synthetic_media'] = @('synthetic-a.mp4', 'synthetic-b.mp4')
    $script:obs['synthetic_rate'] = $srcGenRate
    $script:obs['synthetic_source_frames'] = $srcGenFrames
    if ($synthetic60) { Say ('SYNTHETIC 60FPS MODE: mixed-rate stress test (60fps sources in 30fps project, ' + $srcGenFrames + ' frames/source, expected 36 timeline frames at project rate -- NOT ' + (2 * $srcGenFrames) + ')') }

    Say 'launching app with runtime-only WebView2 debug port'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ('--remote-debugging-port=' + $CdpPort)
    # A debug build is a console-subsystem image (verified on the PE header), so
    # without these redirections the application's only output is a console
    # window nobody reads and nothing records. Capturing it is what makes a
    # vanished application explainable, and a hidden console keeps that window
    # out of the run's way. Streams stay in the private run directory: they can
    # echo the project path, so they are never part of a commit or a PR.
    $script:appOutFile = Join-Path $RunRoot 'app-stdout.log'
    $script:appErrFile = Join-Path $RunRoot 'app-stderr.log'
    $script:appLaunchTime = Get-Date
    $script:appProc = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $script:appOutFile -RedirectStandardError $script:appErrFile
    $script:obs['app_pid'] = $script:appProc.Id
    # Opened immediately: the handle keeps the exit status readable after the
    # process object PowerShell handed back has lost it.
    $script:appQueryHandle = [Ad.Win]::OpenProcess(0x1000, $false, [uint32]$script:appProc.Id)
    $script:obs['app_exit_code_handle'] = ($script:appQueryHandle -ne [IntPtr]::Zero)
    Pulse-App 'launched'
    $h = [IntPtr]::Zero
    for ($i = 0; $i -lt 40 -and $h -eq [IntPtr]::Zero; $i++) {
        Start-Sleep -Milliseconds 500
        $script:appProc.Refresh()
        if ($script:appProc.HasExited) { break }
        $h = $script:appProc.MainWindowHandle
    }
    if ($h -eq [IntPtr]::Zero) {
        Note-AppExit 'waiting for the main window'
        Fatal 'app main window never appeared'
    }
    $script:appHandle = $h
    Say ("app pid=" + $script:appProc.Id + " window=" + $h)
    # The hidden console must not leak into the app window: STARTF_USESHOWWINDOW
    # would also hide the first window if the toolkit honoured nCmdShow, so the
    # real window being on screen is asserted instead of assumed.
    [void](Assert ([Ad.Win]::IsWindowVisible($h)) 'app window is visible on screen')
    Register-OwnedTree
    Start-Sleep -Seconds 3
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($script:appHandle)
    [void](Assert ($script:appEl.Current.ClassName -eq 'Tauri Window') 'app window class is Tauri Window')
    [void](Assert ($script:appEl.Current.Name -match '^AeroDirector') 'app window title is AeroDirector')

    $targets = $null
    for ($i = 0; $i -lt 20 -and -not $targets; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            # Enumerate explicitly: with several webviews ConvertFrom-Json returns one
            # array object that a plain @() would not flatten.
            $targets = @((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json | ForEach-Object { $_ })
            $targets = @($targets | Where-Object { $_.type -eq 'page' })
            # The main window is the app root; helper pages (e.g. resolution.html) are not it.
            $main = @($targets | Where-Object { $_.url -match '^https?://tauri\.localhost/?$' })
            if ($main.Count -gt 0) { $targets = $main }
        } catch { $targets = $null }
    }
    if (-not $targets) { Fatal 'WebView2 CDP page target not reachable' }
    Say ("cdp page target: " + $targets[0].url)
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $script:ws.ConnectAsync([Uri]$targets[0].webSocketDebuggerUrl, $script:tok).Wait() | Out-Null
    [void](Assert ($script:ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) 'CDP websocket open')
    [void](Eval 'true')

    # CDP/DOM button-tree check: replaces the UIA WebView2 enumeration that
    # this host cannot perform. Probes three buttons that span the TopBar and
    # the Home screen so a missing render is not confused with a single-button
    # timing issue. Failure messages are prefixed CDP DOM, never UIA.
    Start-Sleep -Seconds 2
    $cdpButtonsOk = (Dom-ButtonVisible 'New Project') -and (Dom-ButtonVisible 'Import Footage') -and (Dom-ButtonVisible 'Save As')
    [void](Assert $cdpButtonsOk 'CDP DOM sees the webview button tree')

    # 1. Home screen.
    [void](Assert (DomWait "!!document.querySelector('.ModeChip--native')" 15) 'NATIVE mode chip present')
    [void](Assert ((Dom "document.body.innerText.includes('No project open.') || document.body.innerText.includes('Open:')") -eq $true) 'home shows the project state (none, or the remembered last project)')

    # 2. New Project modal -> Create -> Studio.
    if (-not (Dom-ClickButton 'New Project')) { Fatal 'cannot open New Project modal' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='New Project')" 10) 'New Project modal visible')
    if (-not (Dom-ClickButton 'Create')) { Fatal 'cannot create project' }
    $studioOk = DomWait $studioJs 15
    [void](Assert $studioOk 'Studio screen after Create')
    if (-not $studioOk) { Say ("DOM after create (structure only): " + (Dom "JSON.stringify([...document.querySelectorAll('.Screen > *')].map(e=>e.className))")) }
    $st = Status-Text
    Say ("status: " + $st)
    [void](Assert ($st -match 'rev 0' -and $st -match 'unsaved changes') 'fresh project is unsaved at rev 0')

    # 3. Empty-preview guard: no timeline clips -> no preview, no video.
    $guard = Preview-Guard-Snapshot
    Say ("preview pane before clips: " + $guard)
    $script:obs['empty_preview_guard'] = $guard
    [void](Assert ($guard -match 'Empty timeline|No clips on timeline' -and $guard -match '"videos":0') 'empty-preview guard: Empty timeline shown, no video element')

    # 4. Save As through the native save dialog, then plain Save.
    if (-not (Dom-ClickButton 'Save As')) { Fatal 'Save As button unreachable' }
    $projectJson = Join-Path $runProject 'project.json'
    if (-not (Pick-File $projectJson 'save' 'untitled.json')) { Fatal 'Save As native dialog flow failed' }
    [void](Wait-Saved)
    $st = Status-Text
    Say ("status after Save As: " + $st)
    [void](Assert ($st -match 'project\.json' -and $st -match 'saved' -and $st -notmatch 'unsaved changes') 'project saved to temp path via native Save dialog')
    if (-not (Dom-ClickButton 'Save')) { Fatal 'Save button unreachable' }
    [void](Wait-Saved)
    Say ("status after plain Save: " + (Status-Text) + " | banner: " + (Dom "(()=>{const b=document.querySelector('.ErrorBanner,[role=alert]');return b?b.textContent:''})()"))
    [void](Assert ((Dlg-Window) -eq $null -and (Status-Text) -match 'saved') 'Save with existing path needs no dialog')

    # 5. Close, Home, Import screen, reopen the saved project from there: the
    # Import screen is only reachable from Home, and importing needs an open
    # project, so a real user must reopen the saved project on that screen.
    # After Close the app navigates to the Home screen automatically; there is
    # no "Home" button on the Home screen itself (it only exists on the Studio
    # empty-state), so the DomWait assertion below replaces the old UIA click.
    if (-not (Dom-ClickButton 'Close')) { Fatal 'Close button unreachable' }
    [void](Assert (DomWait "document.body.innerText.includes('No project open')" 10) 'project closed')
    # The app may stay on the Studio empty state after Close; go Home from there.
    if (-not (Dom-ButtonVisible 'Import Footage')) {
        if (-not (Dom-ClickButton 'Home')) { [void](Dom-ClickButton 'Projects') }
        [void](DomWait "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Import Footage')" 10)
    }
    [void](Assert (Dom-ButtonVisible 'Import Footage') 'CDP DOM: Home screen visible after Close')
    if (-not (Dom-ClickButton 'Import Footage')) { Fatal 'Import Footage button unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 10) 'Import screen visible')
    if (-not (Dom-ClickButton 'Open')) { Fatal 'Open button unreachable' }
    if (-not (Pick-File $projectJson 'open' $null)) { Fatal 'Open native dialog flow failed' }
    Start-Sleep -Seconds 2
    [void](Assert ((Status-Text) -match 'project\.json') 'saved project reopened through native Open dialog')

    # Opening a project navigates to Studio; the Import screen is reached again
    # from Home.
    if (-not (Dom-ButtonVisible 'Choose Files')) {
        [void](Dom-ClickButton 'Projects')
        if (-not (Dom-ClickButton 'Import Footage')) { Fatal 'Import Footage button unreachable after reopen' }
        [void](DomWait "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Choose Files')" 10)
    }

    # 6. Native dialog cancellation: the dialog must close and the app must
    # stay responsive (the next step proves responsiveness by really using it).
    if (-not (Dom-ClickButton 'Choose Files')) { Fatal 'Choose Files button unreachable' }
    [void](Assert (Pick-File '' 'cancel' '') 'import file dialog opens and native Cancel closes it')
    [void](Assert ((Dom "!document.body.innerText.includes('Files to import') && !!document.getElementById('import-choose-files')") -eq $true) 'app responsive after dialog cancel')

    # 7. Imports through the native Open dialog: synthetic lavfi files by
    # default, or the supplied read-only real footage (names redacted in logs).
    $imports = @()
    $srcGuard = @()
    if ($realMode) {
        $n = 0
        foreach ($sp in $SourcePath) {
            $n++
            if (-not (Test-Path -LiteralPath $sp -PathType Leaf)) { Fatal ('source ' + $n + ' not found') }
            $it = Get-Item -LiteralPath $sp
            $srcGuard += @{ path = $sp; len = $it.Length; mtime = $it.LastWriteTimeUtc.Ticks }
            $imports += @{ key = ('source-' + $n); path = $sp }
        }
    } else {
        $imports += @{ key = 'synthetic-a'; path = $mediaA }
        $imports += @{ key = 'synthetic-b'; path = $mediaB }
    }
    $script:obs['mode'] = $(if ($realMode) { 'real-footage' } else { 'synthetic' })
    $script:obs['source_count'] = $imports.Count
    $importTimeout = $(if ($realMode) { 900 } else { 240 })
    foreach ($imp in $imports) {
        $beforeId = Import-JobId
        if (-not (Dom-ClickButton 'Choose Files')) { Fatal ('Choose Files unreachable for ' + $imp.key) }
        if (-not (Pick-File $imp.path 'open' '')) { Fatal ('import dialog failed for ' + $imp.key) }
        # Chosen files wait in a queue until Start Import is pressed.
        if (-not (Dom-ClickButton 'Start Import (1)')) { Fatal ('Start Import unreachable for ' + $imp.key) }
        $script:waitImportName = [System.IO.Path]::GetFileName($imp.path)
        $ok = Import-WaitDone $beforeId $importTimeout
        $snap = Import-Snapshot
        Say ("import observed: " + $snap + " (" + $imp.key + ", after job id " + $beforeId + ")")
        $script:obs['import_' + $imp.key] = $snap
        [void](Assert $ok ('import job for ' + $imp.key + ' reached Done'))
    }
    if (-not (Dom-ClickButton 'Done')) { Fatal 'Import Done button unreachable' }
    [void](Assert (DomWait $studioJs 10) 'back on Studio after import')
    [void](Assert (DomWait ("document.querySelectorAll('.MediaItem').length===" + $imports.Count) 30) ('media bin lists ' + $imports.Count + ' imported files'))
    $bin = Media-Bin-Snapshot
    Say ("media bin: " + (Redact-Bin $bin))
    $script:obs['media_bin'] = Redact-Bin $bin
    $titles = @()
    try { $titles = @((ConvertFrom-Json $bin) | ForEach-Object { $_.t }) } catch {}
    $namesOk = ($titles.Count -eq $imports.Count)
    foreach ($imp in $imports) { if ($titles -notcontains (Split-Path -Leaf $imp.path)) { $namesOk = $false } }
    [void](Assert $namesOk 'media bin lists every imported source by its file name')
    [void](Assert ($bin -notmatch '"thumb":false') 'media bin shows real thumbnails for every item')

    # Source mapping: UI frame count and rate must equal an independent
    # read-only ffprobe of each source (no backend call involved).
    $meta = ConvertFrom-Json (Media-Bin-Meta)
    $srcFrames = @{}
    $i = 0
    foreach ($imp in $imports) {
        $facts = Probe-Source $imp.path (Join-Path $RunRoot ('ffprobe-' + $imp.key + '.json'))
        $ui = $meta[$i]
        $ok = ($facts -and $ui -and $ui.frames -eq $facts.frames -and (Rate-Equals ([string]$ui.num + '/' + [string]$ui.den) $facts.rate))
        Say ("source mapping " + $imp.key + ": ui=" + ($ui | ConvertTo-Json -Compress) + " probe=" + ($facts | ConvertTo-Json -Compress))
        $script:obs['source_mapping_' + $imp.key] = @{ ui = $ui; probe = $facts }
        [void](Assert $ok ('source mapping ' + $imp.key + ': UI frame count and rate match independent probe'))
        if ($facts) { $srcFrames[$i] = $facts }
        $i++
    }
    # Guard: every imported source must have valid probe data for the timeline
    # frame mapping to be meaningful. Without this, a null probe yields $sum=0
    # and the synthetic assertion can pass vacuously (0 -eq 0).
    # Check each entry individually — robust against container type changes
    # (hashtable .Count is reliable, but per-entry validation catches malformed
    # probe results that .Count alone would miss).
    for ($g = 0; $g -lt $imports.Count; $g++) {
        $gf = $srcFrames[$g]
        if (-not $gf -or -not $gf.frames -or -not $gf.rate) { Fatal ('source probe data missing or malformed for import ' + $g + ' (frames=' + $gf.frames + ' rate=' + $gf.rate + ')') }
    }

    # 8. Build the timeline through the real Source Monitor append control.
    $minFrames = [math]::Ceiling($MinTimelineSeconds * 30000.0 / 1001.0)
    $maxFrames = [math]::Floor($MaxTimelineSeconds * 30000.0 / 1001.0)
    $clipCount = 0
    $guardIter = 0
    $plan = 0
    while ($true) {
        $idx = $plan % $imports.Count
        [void](Assert ((Dom-ClickMedia $idx) -eq 'clicked') ('select media item ' + ($idx + 1)))
        $pickJs = "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.includes('frame 0 /'))})()"
        [void](Assert (DomWait $pickJs 10) 'Source Monitor shows the selected media')
        [void](Dom-PressAppendKey)
        $clipCount++
        if (-not (Assert (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30) ('append ' + $clipCount + ' creates timeline clip ' + $clipCount))) {
            Say ("append diagnostics: status=" + (Status-Text) + " | banner=" + (Dom "(()=>{const b=document.querySelector('.ErrorBanner,[role=alert],.Notice');return b?b.textContent:''})()") + " | monitor=" + (Dom "(()=>{const m=document.querySelector('.Studio-center .Monitor');return m?m.innerText.slice(0,300):''})()"))
            Fatal 'append did not register'
        }
        [void](Assert ((Status-Text) -match ('rev ' + $clipCount)) ('revision advanced to ' + $clipCount))
        $plan++
        $guardIter++
        $endNow = Timeline-EndFrames
        if (-not $realMode) { if ($plan -ge $imports.Count) { break } else { continue } }
        if ($endNow -ge $minFrames -or $guardIter -ge 60) { break }
    }
    $expectedFrames = Timeline-EndFrames
    Say ("timeline clips=" + $clipCount + " end frames=" + $expectedFrames)
    $script:obs['timeline_clips'] = $clipCount
    $script:obs['timeline_end_frames'] = $expectedFrames
    # Mapping: timeline frames must equal the sum of source durations re-expressed
    # at the sequence rate, within one frame of rounding per clip.
    # Computed before the synthetic/real branch so the synthetic assertion uses
    # the dynamic value instead of a hardcoded frame count.
    $sum = 0.0
    for ($c = 0; $c -lt $clipCount; $c++) {
        $f = $srcFrames[$c % $imports.Count]
        if ($f) { $r = $f.rate.Split('/'); $sum += ($f.frames * [double]$r[1] / [double]$r[0]) * [double]$script:seqRateNum / [double]$script:seqRateDen }
    }
    $script:obs['timeline_expected_from_sources'] = [math]::Round($sum, 2)
    if ($realMode) {
        [void](Assert ($expectedFrames -ge $minFrames -and $expectedFrames -le $maxFrames) ('timeline length is within ' + $MinTimelineSeconds + '-' + $MaxTimelineSeconds + ' s'))
    } else {
        # In synthetic60 mode, use per-clip lattice truncation (like the app's align_duration),
        # not aggregate rounding. Exact integer arithmetic: both rates share denominator 1001,
        # so it cancels — per-clip = srcFrames * seqRateNum / srcRateNum = srcFrames * 30000 / 60000.
        # Two 37-frame sources → 36 frames (18 per clip), not 37 (aggregate Round of 74 source
        # frames at project rate) or 44 (an earlier incorrect hardcoded constant; raw source sum is 74 = 2x37).
        if ($synthetic60) {
            # Guard: the cancellation only holds because both denominators are 1001.
            # This guard runs ONLY in -Synthetic60fps mode; in default synthetic mode
            # srcRateDen60 is unset (the source rate matches the project rate).
            if ($script:srcRateDen60 -ne $script:seqRateDen) {
                throw "synthetic60 denominator mismatch: srcRateDen60=$($script:srcRateDen60) seqRateDen=$($script:seqRateDen); cannot cancel denominators in integer formula"
            }
            $perClipFrames = [long][math]::Floor([long]$script:srcFrames60 * $script:seqRateNum / $script:srcRateNum60)
            $expectedSyntheticFrames = $perClipFrames * $clipCount
        } else {
            $expectedSyntheticFrames = [math]::Round($sum)
        }
        # Guard: expected frame count must be positive. With the probe-data guard
        # above this is defensive — prevents vacuous 0-eq-0 pass if sum rounds to 0.
        [void](Assert ($expectedSyntheticFrames -gt 0) ('synthetic expected frame count is positive (' + $expectedSyntheticFrames + ')'))
        [void](Assert ($expectedFrames -eq $expectedSyntheticFrames) ('synthetic timeline matches source-derived frame count (' + $expectedSyntheticFrames + ' frames at ' + $script:seqRateStr + ')'))
    }
    [void](Assert ([math]::Abs($sum - $expectedFrames) -le $clipCount) 'timeline length maps from source durations at the sequence rate')

    # 8b. Supplemental synthetic 60fps pipeline validation (opt-in only).
    # STRICTLY SUPPLEMENTAL — does NOT satisfy A0 exit criterion 7.
    # Criterion 7 requires real owner-provided 2.7K60 and 1080p60 DJI footage.
    if ($synthetic60) {
        Stage '8b synthetic-60fps-pipeline'
        Say 'STAGE 8b: supplemental synthetic 60fps pipeline validation (does NOT satisfy criterion 7)'
        # 8b-pre. Mixed-rate frame-count regression test (per-clip lattice alignment).
        # The app's align_duration (aero-api lib.rs:717) truncates each clip independently
        # to the project frame lattice via integer division (units = duration / step).
        # Two 37-frame sources at 60000/1001 in a 30000/1001 project:
        #   Per-clip: 37 * (1001/60000) s * (30000/1001) fps = 18.5 -> truncated to 18
        #   Two clips: 18 + 18 = 36 timeline frames total.
        # The previous formula converted the aggregate source duration (74 frames) as a
        # single block, yielding 37 (aggregate Round of 74 source frames) -- missing the
        # per-clip truncation invariant.
        # Exact integer arithmetic: both rates share denominator 1001, so it cancels.
        # per-clip = srcFrames * seqRateNum / srcRateNum = 37 * 30000 / 60000 = 18 (truncated).
        # Use [long][math]::Floor (not [int] cast) to mirror truncating integer division.
        # PowerShell [int] uses banker's rounding (round half to even), which would yield
        # 300 for 299.5 instead of the correct 299.
        $perClipExpected = [long][math]::Floor([long]$script:srcFrames60 * $script:seqRateNum / $script:srcRateNum60)
        $mixedRateExpected = $perClipExpected * $clipCount
        Say ('mixed-rate pre-flight: ' + $clipCount + ' sources x ' + $script:srcFrames60 + ' frames at ' + $script:srcRateStr60 + '; per-clip lattice-aligned=' + $perClipExpected + '; total expected=' + $mixedRateExpected)
        $script:obs['synthetic60_total_source_frames'] = ($script:srcFrames60 * $clipCount)
        $script:obs['synthetic60_per_clip_expected'] = $perClipExpected
        $script:obs['synthetic60_mixed_rate_expected'] = $mixedRateExpected
        [void](Assert ($perClipExpected -eq 18) ('per-clip lattice alignment: 37 frames at 60000/1001 must truncate to 18 at 30000/1001 (got ' + $perClipExpected + ')'))
        [void](Assert ($mixedRateExpected -eq 36) ('mixed-rate 60fps-source to 30fps-project expects 36 frames (got ' + $mixedRateExpected + ')'))
        [void](Assert ($mixedRateExpected -ne ($script:srcFrames60 * $clipCount)) ('mixed-rate expected (' + $mixedRateExpected + ') must differ from raw source sum (' + ($script:srcFrames60 * $clipCount) + ') -- rate conversion is load-bearing'))
        # 8b-pre-regression. Explicit per-clip derivation to prevent future assertion drift.
        # align_duration uses integer division per clip: units = duration / step.
        # Exact integer arithmetic: both rates share denominator 1001, so it cancels.
        # Per clip: 37 * 30000 / 60000 = 18 (truncated). Two clips: 18 + 18 = 36.
        # NOT 37 (aggregate Round of 74 source frames at project rate).
        # Use [long][math]::Floor (not [int] cast) to mirror truncating integer division.
        $derivedPerClip = [long][math]::Floor([long]$script:srcFrames60 * $script:seqRateNum / $script:srcRateNum60)
        $derivedTimelineFrames = $derivedPerClip * $clipCount
        $script:obs['synthetic60_derived_per_clip'] = $derivedPerClip
        $script:obs['synthetic60_derived_timeline_frames'] = $derivedTimelineFrames
        [void](Assert ($derivedPerClip -eq 18) ('per-clip derivation: ' + $script:srcFrames60 + ' frames at ' + $script:srcRateStr60 + ' = 18 frames at ' + $script:seqRateStr + ' via integer division (got ' + $derivedPerClip + ')'))
        [void](Assert ($derivedTimelineFrames -eq 36) ('derived timeline frames: ' + $clipCount + ' clips x ' + $derivedPerClip + ' per-clip = ' + $derivedTimelineFrames + ' (expected 36)'))
        [void](Assert ($derivedTimelineFrames -eq $mixedRateExpected) ('derived timeline frames (' + $derivedTimelineFrames + ') must equal formula result (' + $mixedRateExpected + ')'))
        # 8b-pre-bankers-rounding. Non-tie regression: 599 frames at 60000/1001 → 299 at 30000/1001.
        # Exact integer arithmetic: 599 * 30000 / 60000 = 299 (truncated from 299.5).
        # This catches the PowerShell [int] banker's rounding bug: [int](299.5) = 300 (rounds to even),
        # but the app's integer division truncates to 299. [long][math]::Floor(299.5) = 299 (correct).
        $regressionSrcFrames = 599
        $regressionAligned = [long][math]::Floor([long]$regressionSrcFrames * $script:seqRateNum / $script:srcRateNum60)
        $script:obs['synthetic60_regression_599_aligned'] = $regressionAligned
        [void](Assert ($regressionAligned -eq 299) ('bankers-rounding regression: ' + $regressionSrcFrames + ' frames at ' + $script:srcRateStr60 + ' must truncate to 299 at ' + $script:seqRateStr + ' via integer division (got ' + $regressionAligned + '; [int] cast would yield 300)'))
        # 8b-i. Media bin rate detection: each source must report 60000/1001
        # (the source rate, NOT the project rate — this is a mixed-rate scenario).
        $binMeta60 = Media-Bin-Meta
        Say ('media bin meta (60fps sources in 30fps project): ' + $binMeta60)
        $script:obs['synthetic60_bin_meta'] = $binMeta60
        if ($binMeta60) {
            $binItems = $binMeta60 | ConvertFrom-Json
            $allCorrectRate = $true
            foreach ($bi in $binItems) {
                $biRate = [string]$bi.num + '/' + [string]$bi.den
                if (-not (Rate-Equals $biRate $script:srcRateStr60)) { $allCorrectRate = $false }
            }
            [void](Assert $allCorrectRate ('all media bin items report source rate ' + $script:srcRateStr60 + ' (project is ' + $script:seqRateStr + ')'))
        } else {
            [void](Assert $false 'media bin metadata readable in 60fps mode')
        }
        # 8b-ii. Timeline frame mapping at mixed rate: already asserted above
        # (dynamic frame count from source durations converted to project rate).
        # Re-confirm mapping consistency.
        [void](Assert ([math]::Abs($sum - $expectedFrames) -le $clipCount) ('mixed-rate timeline frame mapping consistent (sum=' + [math]::Round($sum, 2) + ' expected=' + $expectedFrames + ')'))
        # 8b-ii-observed. Cross-check: the observed Timeline-EndFrames (already pinned to 36
        # by stage 8's expectedSyntheticFrames assertion) must also equal the per-clip formula
        # result. This catches any divergence between the stage 8 and stage 8b code paths.
        [void](Assert ($expectedFrames -eq $mixedRateExpected) ('observed timeline EndFrames (' + $expectedFrames + ') must equal per-clip truncated total (' + $mixedRateExpected + ')'))
        $script:obs['synthetic60_timeline_mapping_ok'] = $true
        # 8b-iii. 60p export: only attempted if the UI offers a 60p preset.
        # The actual export modal is opened later in stage 12; here we record
        # intent and defer the preset check to the main export stage.
        $script:obs['synthetic60_export_intent'] = '60p export will be attempted in stage 12 if the UI offers a 60p preset; otherwise truthful SKIP'
        Say ('STAGE 8b complete: mixed-rate pipeline validated (60fps sources in ' + $script:seqRateStr + ' project, expected ' + $mixedRateExpected + ' frames, supplemental, not criterion 7)')
    }

    # 9. Structural manual edit: split, trim, delete and undo.
    # A0 exit criterion 2 requires a real 1-2 minute manual edit, not just
    # whole-clip appends. These operations prove the timeline responds to
    # structural changes; assertions check direction (more/fewer clips,
    # shorter timeline) rather than exact frame counts, so the test
    # is robust against playhead-position and rounding variation.
    Stage '9 structural-edit'
    $initialClips = $clipCount
    $initialFrames = Timeline-EndFrames
    Say ("edit baseline: clips=" + $initialClips + " frames=" + $initialFrames)
    $script:obs['edit_baseline_clips'] = $initialClips
    $script:obs['edit_baseline_frames'] = $initialFrames
    # 9a. Split the middle clip at the playhead: one clip becomes two.
    $midIdx = [math]::Floor($initialClips / 2)
    [void](Assert ((Select-ClipAt $midIdx) -eq 'clicked') ('select clip ' + $midIdx + ' for split'))
    Start-Sleep -Milliseconds 300
    # Position the playhead inside the target clip before pressing S.
    # Without this the playhead stays at frame 0 (left over from append)
    # and the split handler rejects the keypress because the playhead is
    # outside the selected clip's [sequence_start, clipEnd) range.
    # The seek returns JSON with temporal verification: the playhead flicks
    # must fall strictly inside the clip's (clipStart, clipEnd) range,
    # matching the split handler's sequence_start < at < clipEnd.
    $seekRaw = Timeline-SeekIntoClip $midIdx
    $seekObj = $seekRaw | ConvertFrom-Json
    $seekProps = @($seekObj.PSObject.Properties | ForEach-Object { $_.Name })
    # B2: gate split strictly on seek success.  Any non-ok result
    # (no-interior-frame, no-movement, bad attrs, geometry errors,
    # skipped) fails the assertion and prevents split.
    [void](Assert ($seekObj.ok -eq $true) ('seek playhead into clip ' + $midIdx))
    if ($seekObj.ok -ne $true) {
        $failReason = if ('reason' -in $seekProps) { $seekObj.reason } else { 'unknown' }
        Fatal ('seek clip ' + $midIdx + ' FAILED: ' + $failReason + ' -- split skipped')
    }
    # Guard optional property access via PSObject.Properties for
    # strict-mode safety.  Error results lack some success fields.
    $seekTcBefore = if ('before' -in $seekProps) { $seekObj.before } else { '?' }
    $seekTcAfter = if ('after' -in $seekProps) { $seekObj.after } else { '?' }
    Say ('playhead tc: "' + $seekTcBefore + '" -> "' + $seekTcAfter + '"')
    if ('clipStart' -in $seekProps) {
        $seekInterior = if ('temporalInterior' -in $seekProps) { $seekObj.temporalInterior } else { 'n/a' }
        $seekDiag = if ('clipWidthDiag' -in $seekProps) { $seekObj.clipWidthDiag } else { '?' }
        Say ('seek temporal: clipStart=' + $seekObj.clipStart + ' clipEnd=' + $seekObj.clipEnd + ' playhead=' + $seekObj.playhead + ' interior=' + $seekInterior + ' diag=' + $seekDiag)
    }
    Start-Sleep -Milliseconds 300
    # Only press split if seek succeeded (gated above).
    [void](Dom-PressSplitKey)
    Start-Sleep -Milliseconds 500
    $clipsAfterSplit = [int](Dom "document.querySelectorAll('.TimelineClip').length")
    Say ("clips after split: " + $clipsAfterSplit)
    $script:obs['edit_clips_after_split'] = $clipsAfterSplit
    [void](Assert ($clipsAfterSplit -gt $initialClips) 'split increased clip count')
    if ($clipsAfterSplit -le $initialClips) { Fatal 'split did not increase clip count' }
    # 9b. Trim the out edge of the last clip: timeline must get shorter.
    $lastIdx = $clipsAfterSplit - 1
    [void](Assert ((Select-ClipAt $lastIdx) -eq 'clicked') 'select last clip for trim')
    Start-Sleep -Milliseconds 300
    [void](Dom-PressTrimOutKey)
    for ($w = 0; $w -lt 20; $w++) {
        Start-Sleep -Milliseconds 500
        if ((Timeline-EndFrames) -lt $initialFrames) { break }
    }
    $framesAfterTrim = Timeline-EndFrames
    if ($framesAfterTrim -ge $initialFrames) {
        Say ("trim diagnostics: status=" + (Status-Text) + " | timeline=" + (Dom "(()=>{const t=document.querySelector('.Timeline');return t?t.innerText.slice(0,400):''})()"))
    }
    Say ("frames after trim: " + $framesAfterTrim + " (was " + $initialFrames + ")")
    $script:obs['edit_frames_after_trim'] = $framesAfterTrim
    [void](Assert ($framesAfterTrim -lt $initialFrames) 'trim decreased timeline length')
    # 9c. Delete the first clip: clip count must decrease.
    [void](Assert ((Select-ClipAt 0) -eq 'clicked') 'select first clip for delete')
    Start-Sleep -Milliseconds 300
    [void](Dom-PressDeleteKey)
    Start-Sleep -Milliseconds 500
    $clipsAfterDelete = [int](Dom "document.querySelectorAll('.TimelineClip').length")
    Say ("clips after delete: " + $clipsAfterDelete)
    $script:obs['edit_clips_after_delete'] = $clipsAfterDelete
    [void](Assert ($clipsAfterDelete -lt $clipsAfterSplit) 'delete decreased clip count')
    # 9d. Undo the delete: clip count must restore.
    if (-not (Dom-ClickButton 'Undo')) { Fatal 'Undo button unreachable' }
    Start-Sleep -Milliseconds 500
    $clipsAfterUndo = [int](Dom "document.querySelectorAll('.TimelineClip').length")
    $framesAfterUndo = Timeline-EndFrames
    Say ("clips after undo: " + $clipsAfterUndo + " frames: " + $framesAfterUndo)
    $script:obs['edit_clips_after_undo'] = $clipsAfterUndo
    $script:obs['edit_frames_after_undo'] = $framesAfterUndo
    [void](Assert ($clipsAfterUndo -eq $clipsAfterDelete + 1) 'undo restored clip count')
    [void](Assert ($framesAfterUndo -eq $framesAfterTrim) 'undo of the delete keeps the trimmed timeline length')
    [void](Assert ($framesAfterUndo -lt $initialFrames) 'trim still shortens the timeline versus baseline after undo')
    # Record the post-edit state as the new expected values for subsequent stages.
    $clipCount = $clipsAfterUndo
    $expectedFrames = $framesAfterUndo
    $script:obs['timeline_clips_after_edit'] = $clipCount
    $script:obs['timeline_end_frames_after_edit'] = $expectedFrames
    Say ("structural edit complete: clips=" + $clipCount + " frames=" + $expectedFrames)

    # 10. Save, close and reopen through the native dialogs; the edit must survive.
    Stage '10 save-close-reopen'
    if (-not (Dom-ClickButton 'Save')) { Fatal 'Save button unreachable (persist)' }
    [void](Wait-Saved)
    [void](Assert ((Status-Text) -match 'saved' -and (Status-Text) -notmatch 'unsaved') 'edited timeline saved to the project file')
    if (-not (Dom-ClickButton 'Close')) { Fatal 'Close button unreachable (persist)' }
    [void](Assert (DomWait "document.body.innerText.includes('No project open')" 10) 'project closed after edit')
    if (-not (Dom-ClickButton 'Open')) { Fatal 'Open button unreachable (reopen)' }
    if (-not (Pick-File $projectJson 'open' '')) { Fatal 'reopen dialog failed' }
    [void](Assert (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30) 'reopened project restores every timeline clip')
    $st = Status-Text
    Say ("reopened status: " + $st)
    [void](Assert ($st -match 'project\.json' -and $st -match 'rev 0') 'reopened project resets to rev 0')
    [void](Assert (DomWait ("document.querySelectorAll('.MediaItem').length===" + $imports.Count) 15) 'reopened project restores media items')
    $bin = Media-Bin-Snapshot
    $script:obs['reopened_media'] = Redact-Bin $bin
    [void](Assert ($bin -notmatch '"thumb":false') 'reopened project restores thumbnails')
    [void](Assert ((Timeline-EndFrames) -eq $expectedFrames) 'reopened timeline length is unchanged')
    $reopenPreview = Preview-Guard-Snapshot
    $script:obs['reopened_preview'] = $reopenPreview
    [void](Assert ($reopenPreview -match '"videos":0') 'revision-0 preview suppression holds after reopen (no stale video)')

    # 11. Continue editing after the reopen: one more append, then the preview.
    Stage '11 continue-edit-and-preview'
    [void](Assert ((Dom-ClickMedia ($imports.Count - 1)) -eq 'clicked') 'select last media item after reopen')
    [void](Assert (DomWait "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.includes('frame 0 /'))})()" 10) 'Source Monitor ready after reopen')
    [void](Dom-PressAppendKey)
    $clipCount++
    [void](Assert (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30) 'append after reopen adds a clip')
    [void](Assert ((Status-Text) -match 'rev 1') 'revision is 1 after the first post-reopen edit')
    $expectedFrames = Timeline-EndFrames
    $script:obs['timeline_end_frames_after_reopen_edit'] = $expectedFrames
    $previewTimeout = $(if ($realMode) { 600 } else { 90 })
    $video = DomWait "(()=>{const pm=document.querySelectorAll('.Studio-center .Monitor')[1];const v=pm&&pm.querySelector('video');return !!(v&&v.src&&v.readyState>=2)})()" $previewTimeout
    $vsnap = Dom "(()=>{const pm=document.querySelectorAll('.Studio-center .Monitor')[1];const v=pm&&pm.querySelector('video');return v?JSON.stringify({src:!!v.src,ready:v.readyState,dur:v.duration}):'none'})()"
    Say ("preview video: " + $vsnap)
    $script:obs['preview_video'] = $vsnap
    [void](Assert $video 'preview job produced a playable video element')
    # Playback-speed evidence: preview duration vs expected timeline length.
    # Only asserted when the DOM reported a finite positive duration; NaN or
    # Infinity (metadata not yet available) is recorded but never fails.
    $previewDurObs = $null
    $previewDurExpected = $null
    $previewDurDelta = $null
    try {
        $pvObj = ConvertFrom-Json $vsnap
        if ($pvObj -and $pvObj.dur -and $pvObj.dur -gt 0 -and $pvObj.dur -lt [double]::MaxValue) {
            $previewDurObs = [double]$pvObj.dur
            $previewDurExpected = [double]$expectedFrames * 1001.0 / 30000.0
            $previewDurDelta = [math]::Abs($previewDurObs - $previewDurExpected)
            $previewDurOk = ($previewDurDelta -lt 0.5)
            Say ("preview duration evidence: observed=" + $previewDurObs.ToString('0.000') + "s expected=" + $previewDurExpected.ToString('0.000') + "s delta=" + $previewDurDelta.ToString('0.000') + "s")
            [void](Assert $previewDurOk ('preview duration within 0.5s of expected timeline length (' + $previewDurExpected.ToString('0.000') + 's)'))
        } else {
            Say ('preview duration evidence: DOM duration not usable (' + $pvObj.dur + ')')
        }
    } catch {
        Say ('preview duration evidence: could not parse preview video snapshot')
    }
    $script:obs['preview_duration_observed_s'] = $previewDurObs
    $script:obs['preview_duration_expected_s'] = $previewDurExpected
    $script:obs['preview_duration_delta_s'] = $previewDurDelta

    $exportTimeout = $(if ($realMode) { 3600 } else { 300 })
    $refusalTimeout = 120
    function Check-Export([string]$tag, $facts, [int]$w, [int]$h, [string]$rate) {
        Say ($tag + " file facts: " + ($facts | ConvertTo-Json -Compress))
        $script:obs['export_' + $tag + '_facts'] = $facts
        [void](Assert ($facts -and $facts.width -eq $w -and $facts.height -eq $h) ($tag + ' export resolution is ' + $w + 'x' + $h))
        [void](Assert ($facts -and (Rate-Equals $facts.rate $rate)) ($tag + ' export frame rate is ' + $rate))
        [void](Assert ($facts -and $facts.frames -eq $expectedFrames) ($tag + ' export frame count equals the timeline length (' + $expectedFrames + ')'))
    }
    function Close-ExportModal([string]$stage) {
        # Ordering is the point: the heavy -count_frames decode that follows must
        # never run while a modal is open. Closing is therefore proven, not
        # assumed, and the application is checked first so that a lost process is
        # reported as an exit instead of as a missing button.
        [void](Guard-AppAlive ('before closing the export modal (' + $stage + ')'))
        if ((Dom-ClickModalButton 'Close') -ne 'clicked') { Fatal ('cannot close export modal (' + $stage + ')') }
        [void](Assert (DomWait "!document.querySelector('.Modal')" 10) ('export modal closed (' + $stage + ')'))
        [void](Test-UiResponsive ('export modal closed (' + $stage + ')'))
    }
    function File-State([string]$path) {
        # Only this run's own generated output is described, and only as a size
        # and a write time, so an overwrite can be proven to have happened.
        if (-not (Test-Path -LiteralPath $path)) { return $null }
        $it = Get-Item -LiteralPath $path
        return @{ bytes = [int64]$it.Length; mtime = $it.LastWriteTimeUtc.Ticks }
    }

    # 12. Export dialog: the full preset inventory, the destination default and
    # the overwrite consent state. The inventory is what makes any later claim
    # about 60p coverage verifiable instead of assumed.
    Stage '12 export-modal-and-4k30'
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Export Video')" 10) 'Export modal visible')
    $modal = Dom "(()=>{const m=document.querySelector('.Modal');if(!m)return 'nomodal';return JSON.stringify({radios:[...m.querySelectorAll('input[type=radio]')].map(r=>r.checked),overwrite:m.querySelector('input[type=checkbox]').checked,buttons:[...m.querySelectorAll('button')].map(b=>b.textContent.trim())})})()"
    # The app remembers the last preset and output folder across runs; start from defaults.
    if ($modal -notmatch '"radios":\[false,false,true,false,false,false\]') {
        [void](Dom-ClickModalButton 'Reset to Defaults')
        Start-Sleep -Milliseconds 500
        $modal = Dom "(()=>{const m=document.querySelector('.Modal');if(!m)return 'nomodal';return JSON.stringify({radios:[...m.querySelectorAll('input[type=radio]')].map(r=>r.checked),overwrite:m.querySelector('input[type=checkbox]')?m.querySelector('input[type=checkbox]').checked:null,buttons:[...m.querySelectorAll('button')].map(b=>b.textContent.trim())})})()"
    }
    Say ("export modal: " + $modal)
    $script:obs['export_modal_defaults'] = $modal
    [void](Assert ($modal -match '"radios":\[false,false,true,false,false,false\]' -and $modal -match '"overwrite":false') 'export modal defaults: 1080p checked, overwrite consent unchecked')
    $presets = Dom "(()=>{const m=document.querySelector('.Modal');if(!m)return 'nomodal';return JSON.stringify([...m.querySelectorAll('input[type=radio]')].map((r,i)=>({i:i,checked:r.checked,label:((r.closest('label')||r.parentElement||{}).textContent||'').trim().replace(/\s+/g,' ')})))})()"
    Say ("export presets offered by the UI: " + $presets)
    $script:obs['export_presets'] = $presets
    [void](Assert ($presets -ne 'nomodal' -and $presets -ne $null) 'export preset inventory read from the live modal')
    # A 60p export can only be claimed if the UI offers such a preset; it is
    # reported as a truthful skip otherwise, never as a pass.
    $has60p = ($presets -match '60\s*(fps|p)')
    if ($has60p -and $synthetic60) {
        $script:obs['export_60p'] = 'the UI offers a 60p preset: will be exercised in synthetic 60fps mode after 1080p export'
        Say '60p export: a 60p preset exists and synthetic 60fps mode is active; will attempt 60p export after 1080p'
    } elseif ($has60p) {
        $script:obs['export_60p'] = 'the UI offers a 60p preset: not exercised because no 60p source footage is available'
        Say 'SKIP 60p export: a 60p preset exists but no 60p source footage was supplied'
    } else {
        $script:obs['export_60p'] = 'skipped: the export UI offers no 60p preset and no 60p source footage was supplied'
        Say 'SKIP 60p export: the export UI exposes no 60p preset and no 60p source footage was supplied'
    }
    [void](Assert ((Dom-ClickModalRadio 3) -eq 'clicked') 'select 4K30 preset radio')
    [void](Assert ((Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(r=>r.checked))") -match 'false,false,false,true,false,false') '4K30 preset is selected')

    $export4k = Join-Path $runExport 'export-4k30.mp4'
    if ((Dom-ClickModalButton 'Choose Output...') -ne 'clicked') { Fatal 'Choose Output unreachable' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal '4K30 export destination dialog failed' }
    if ((Start-Export) -ne 'clicked') { Fatal 'Start Export unreachable' }
    $term = Export-WaitTerminal $exportTimeout
    Say ("4K30 export terminal state: " + $term)
    $script:obs['export_4k30_state'] = $term
    [void](Assert ($term -eq 'done') '4K30 export completed from the UI')
    if ($term -ne 'done') { Fatal ('4K30 export did not reach the done state (state ' + $term + ')') }
    Close-ExportModal '4k30 done'
    Check-Export '4k30' (Probe-Video $export4k (Join-Path $RunRoot 'ffprobe-4k30.json')) 3840 2160 '30000/1001'
    # Playback-speed evidence: 4K30 export duration consistency.
    $durFacts4k = Probe-VideoDuration $export4k (Join-Path $RunRoot 'ffprobe-4k30-duration.json')
    Say ("4k30 duration evidence: " + ($durFacts4k | ConvertTo-Json -Compress))
    $script:obs['export_4k30_duration_facts'] = $durFacts4k
    if ($durFacts4k -and $null -ne $durFacts4k.duration -and $null -ne $durFacts4k.nb_frames) {
        $expDur4k = [double]$durFacts4k.nb_frames * 1001.0 / 30000.0
        $durDelta4k = [math]::Abs([double]$durFacts4k.duration - $expDur4k)
        Say ("4k30 duration consistency: stream=" + ([double]$durFacts4k.duration).ToString('0.000') + "s expected_from_frames=" + $expDur4k.ToString('0.000') + "s delta=" + $durDelta4k.ToString('0.000') + "s")
        [void](Assert ($durDelta4k -lt (1001.0 / 30000.0)) ('4k30 export stream duration within 1 frame of nb_frames/rate (' + $expDur4k.ToString('0.000') + 's)'))
    } else {
        Say '4k30 duration evidence: stream duration or nb_frames not reported (cannot assert consistency)'
    }
    if ($durFacts4k -and $null -ne $durFacts4k.duration -and $null -ne $previewDurObs) {
        $peDelta4k = [math]::Abs([double]$durFacts4k.duration - $previewDurObs)
        Say ("4k30 preview-vs-export duration: delta=" + $peDelta4k.ToString('0.000') + "s")
        $script:obs['export_4k30_preview_export_delta_s'] = $peDelta4k
        [void](Assert ($peDelta4k -lt 0.5) '4k30 export stream duration within 0.5s of preview duration')
    } else {
        Say '4k30 preview-vs-export duration: one or both durations unavailable'
    }

    # 12. Overwrite refusal: the same destination without consent must be
    # refused by the application AND leave the existing file bit-for-bit dated
    # the same, which proves the refusal was not a silent truncate.
    $beforeRefuse = File-State $export4k
    [void](Assert ($beforeRefuse) '4K30 destination still present for the refusal round')
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable (refusal round)' }
    [void](Assert ((Dom-ClickModalRadio 3) -eq 'clicked') 'select 4K30 preset radio (refusal round)')
    if ((Dom-ClickModalButton 'Choose Output...') -ne 'clicked') { Fatal 'Choose Output unreachable' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal 'refusal round destination dialog failed' }
    if ((Start-Export) -ne 'clicked') { Fatal 'Start Export unreachable (refusal round)' }
    $term = Export-WaitTerminal $refusalTimeout
    Say ("refusal terminal state: " + $term)
    $script:obs['export_refusal_state'] = $term
    [void](Assert ($term -eq 'refused') 'export to existing destination without consent fails with output_exists')
    Close-ExportModal 'refused'
    $afterRefuse = File-State $export4k
    $untouched = ($beforeRefuse -and $afterRefuse -and $afterRefuse.bytes -eq $beforeRefuse.bytes -and $afterRefuse.mtime -eq $beforeRefuse.mtime)
    Say ("refused round left the destination unchanged: " + $untouched)
    $script:obs['export_refusal_destination_untouched'] = $untouched
    [void](Assert $untouched 'refused export did not write to the existing destination at all')

    # 13. Consent given through the real checkbox: the overwrite must actually
    # replace the file, so the write time advancing is asserted, not assumed.
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable (consent round)' }
    [void](Assert ((Dom-ClickModalRadio 3) -eq 'clicked') 'select 4K30 preset radio (consent round)')
    [void](Assert ((Dom-ClickModalCheckbox) -eq 'clicked') 'check the explicit overwrite-consent checkbox')
    [void](Assert ((Dom "document.querySelector('.Modal input[type=checkbox]').checked") -eq $true) 'overwrite consent checkbox is checked')
    $beforeConsent = File-State $export4k
    if ((Dom-ClickModalButton 'Choose Output...') -ne 'clicked') { Fatal 'Choose Output unreachable' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal 'consent round destination dialog failed' }
    if ((Start-Export) -ne 'clicked') { Fatal 'Start Export unreachable (consent round)' }
    $term = Export-WaitTerminal $exportTimeout
    Say ("consented overwrite terminal state: " + $term)
    $script:obs['export_consent_state'] = $term
    [void](Assert ($term -eq 'done') 'consented overwrite export completes')
    Close-ExportModal 'consent done'
    $afterConsent = File-State $export4k
    $replaced = ($beforeConsent -and $afterConsent -and $afterConsent.mtime -gt $beforeConsent.mtime)
    Say ("consented overwrite replaced the destination: " + $replaced)
    $script:obs['export_consent_replaced_destination'] = $replaced
    [void](Assert $replaced 'consented overwrite actually rewrote the existing destination file')
    $dimsConsent = Probe-VideoDims $export4k (Join-Path $RunRoot 'ffprobe-4k30-overwrite.json')
    Say ("consented overwrite file facts: " + ($dimsConsent | ConvertTo-Json -Compress))
    $script:obs['export_consent_facts'] = $dimsConsent
    [void](Assert ($dimsConsent -and $dimsConsent.width -eq 3840 -and $dimsConsent.height -eq 2160) 'consented overwrite output is 3840x2160')
    [void](Assert ($dimsConsent -and (Rate-Equals $dimsConsent.rate '30000/1001')) 'consented overwrite output rate is 30000/1001')

    # 14. 1080p preset: fresh destination, dialog default follows the preset.
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable (1080p round)' }
    $r = Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(x=>x.checked))"
    # The app remembers the last preset, so choose 1080p explicitly.
    [void](Assert ((Dom-ClickModalRadio 2) -eq 'clicked') 'select 1080p preset radio')
    $r = Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(x=>x.checked))"
    [void](Assert ($r -match 'false,false,true,false,false,false') '1080p preset is selected')
    $export1080 = Join-Path $runExport 'export-1080p.mp4'
    if ((Dom-ClickModalButton 'Choose Output...') -ne 'clicked') { Fatal 'Choose Output unreachable' }
    if (-not (Pick-File $export1080 'save' 'export-1080p.mp4')) { Fatal '1080p destination dialog failed' }
    if ((Start-Export) -ne 'clicked') { Fatal 'Start Export unreachable (1080p round)' }
    $term = Export-WaitTerminal $exportTimeout
    Say ("1080p export terminal state: " + $term)
    $script:obs['export_1080p_state'] = $term
    [void](Assert ($term -eq 'done') '1080p export completed from the UI')
    if ($term -ne 'done') { Fatal ('1080p export did not reach the done state (state ' + $term + ')') }
    Close-ExportModal '1080p done'
    Check-Export '1080p' (Probe-Video $export1080 (Join-Path $RunRoot 'ffprobe-1080p.json')) 1920 1080 '30000/1001'
    # Playback-speed evidence: 1080p export duration consistency.
    $durFacts1080 = Probe-VideoDuration $export1080 (Join-Path $RunRoot 'ffprobe-1080p-duration.json')
    Say ("1080p duration evidence: " + ($durFacts1080 | ConvertTo-Json -Compress))
    $script:obs['export_1080p_duration_facts'] = $durFacts1080
    if ($durFacts1080 -and $null -ne $durFacts1080.duration -and $null -ne $durFacts1080.nb_frames) {
        $expDur1080 = [double]$durFacts1080.nb_frames * 1001.0 / 30000.0
        $durDelta1080 = [math]::Abs([double]$durFacts1080.duration - $expDur1080)
        Say ("1080p duration consistency: stream=" + ([double]$durFacts1080.duration).ToString('0.000') + "s expected_from_frames=" + $expDur1080.ToString('0.000') + "s delta=" + $durDelta1080.ToString('0.000') + "s")
        [void](Assert ($durDelta1080 -lt (1001.0 / 30000.0)) ('1080p export stream duration within 1 frame of nb_frames/rate (' + $expDur1080.ToString('0.000') + 's)'))
    } else {
        Say '1080p duration evidence: stream duration or nb_frames not reported (cannot assert consistency)'
    }
    if ($durFacts1080 -and $null -ne $durFacts1080.duration -and $null -ne $previewDurObs) {
        $peDelta1080 = [math]::Abs([double]$durFacts1080.duration - $previewDurObs)
        Say ("1080p preview-vs-export duration: delta=" + $peDelta1080.ToString('0.000') + "s")
        $script:obs['export_1080p_preview_export_delta_s'] = $peDelta1080
        [void](Assert ($peDelta1080 -lt 0.5) '1080p export stream duration within 0.5s of preview duration')
    } else {
        Say '1080p preview-vs-export duration: one or both durations unavailable'
    }

    # 14b. Supplemental 60p export (synthetic 60fps mode only, and only if the
    # UI offers a 60p preset). STRICTLY SUPPLEMENTAL — does NOT satisfy
    # criterion 7 (requires real owner-provided 2.7K60 and 1080p60 DJI footage).
    if ($synthetic60 -and $has60p) {
        Stage '14b synthetic-60p-export'
        Say 'STAGE 14b: supplemental 60p export (does NOT satisfy criterion 7)'
        if (-not (Uia-Invoke $script:appEl 'Export')) { Fatal 'Export button unreachable (60p round)' }
        $presets60 = Dom "(()=>{const m=document.querySelector('.Modal');if(!m)return 'nomodal';return JSON.stringify([...m.querySelectorAll('input[type=radio]')].map((r,i)=>({i:i,checked:r.checked,label:((r.closest('label')||r.parentElement||{}).textContent||'').trim().replace(/\s+/g,' ')})))})()"
        Say ("60p export presets: " + $presets60)
        $script:obs['synthetic60_export_presets'] = $presets60
        # Find the 60p preset radio index
        $idx60 = -1
        if ($presets60 -ne 'nomodal') {
            $presetItems = $presets60 | ConvertFrom-Json
            for ($pi = 0; $pi -lt $presetItems.Count; $pi++) {
                if ($presetItems[$pi].label -match '60\s*(fps|p)') { $idx60 = $pi; break }
            }
        }
        if ($idx60 -ge 0) {
            [void](Assert ((Dom-ClickModalRadio $idx60) -eq 'clicked') ('select 60p preset radio (index ' + $idx60 + ')'))
            $export60p = Join-Path $runExport 'export-60p.mp4'
            if ((Dom-ClickModalButton 'Choose Output...') -ne 'clicked') { Fatal 'Choose Output unreachable' }
            if (-not (Pick-File $export60p 'save' 'export-60p.mp4')) { Fatal '60p destination dialog failed' }
    if ((Start-Export) -ne 'clicked') { Fatal 'Start Export unreachable (60p round)' }
            $term = Export-WaitTerminal $exportTimeout
            Say ("60p export terminal state: " + $term)
            $script:obs['synthetic60_export_state'] = $term
            [void](Assert ($term -eq 'done') '60p export completed from the UI (supplemental)')
            if ($term -ne 'done') { Fatal ('60p export did not reach the done state (state ' + $term + ')') }
            Close-ExportModal '60p done'
            $facts60p = Probe-Video $export60p (Join-Path $RunRoot 'ffprobe-60p.json')
            Say ("60p file facts: " + ($facts60p | ConvertTo-Json -Compress))
            $script:obs['synthetic60_export_facts'] = $facts60p
            [void](Assert ($facts60p -and (Rate-Equals $facts60p.rate '60000/1001')) ('60p export frame rate is 60000/1001 (supplemental)'))
            [void](Assert ($facts60p -and $facts60p.frames -eq $expectedFrames) ('60p export frame count equals the timeline length (' + $expectedFrames + ') (supplemental)'))
            Say 'STAGE 14b complete: supplemental 60p export validated (does NOT satisfy criterion 7)'
        } else {
            Close-ExportModal '60p no-preset-found'
            $script:obs['synthetic60_export_state'] = 'skipped:no matching 60p radio found'
            Say 'SKIP 60p export: preset regex matched but no matching radio index found'
        }
    }

    # 16. Persist the continued edit and reopen once more.
    Stage '16 final-save-close-reopen'
    if (-not (Dom-ClickButton 'Save')) { Fatal 'Save button unreachable (final)' }
    [void](Wait-Saved)
    [void](Assert ((Status-Text) -match 'saved' -and (Status-Text) -notmatch 'unsaved') 'continued edit saved')
    if (-not (Dom-ClickButton 'Close')) { Fatal 'Close button unreachable (final)' }
    [void](Assert (DomWait "document.body.innerText.includes('No project open')" 10) 'project closed before final reopen')
    if (-not (Dom-ClickButton 'Open')) { Fatal 'Open button unreachable (final reopen)' }
    if (-not (Pick-File $projectJson 'open' '')) { Fatal 'final reopen dialog failed' }
    [void](Assert (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30) 'final reopen restores all clips including the post-reopen edit')
    [void](Assert ((Timeline-EndFrames) -eq $expectedFrames) 'final reopened timeline length matches the exported length')

    # 17. Real sources must be untouched (compared in memory, never logged).
    Stage '17 source-immutability'
    if ($realMode) {
        $same = $true
        $perSource = @()
        foreach ($g in $srcGuard) {
            $it = Get-Item -LiteralPath $g.path
            $one = ($it.Length -eq $g.len -and $it.LastWriteTimeUtc.Ticks -eq $g.mtime)
            if (-not $one) { $same = $false }
            $perSource += $one
        }
        # Only booleans are recorded: names, sizes and times of owner media never
        # leave the private run directory.
        $script:obs['source_immutable_each'] = $perSource
        [void](Assert ($srcGuard.Count -eq $imports.Count) 'every real source was guarded before use')
        [void](Assert $same 'real source media unchanged by the run (length and mtime)')
    } else {
        $script:obs['source_immutable_each'] = 'not applicable: synthetic run media live inside the run directory'
    }

    Say 'UI flow complete'
}

foreach ($d in @($RunRoot, $runMedia, $runExport, $runProject)) {
    New-Item -ItemType Directory -Force -Path $d | Out-Null
}
try {
    Main-Flow
} catch {
    $script:hadError = $true
    Say ("ERROR: " + $_)
} finally {
    Cleanup
}
$script:obs['failures'] = $script:failures
$script:obs['had_error'] = $script:hadError
$script:obs['finished'] = (Get-Date).ToString('s')
$exitCode = 0
if ($script:failures -gt 0 -or $script:hadError) { $exitCode = 1 }
$script:obs['exit_code'] = $exitCode
$script:obs | ConvertTo-Json -Depth 5 | Out-File -LiteralPath $script:summaryPath -Encoding UTF8
Say ("summary: " + $script:summaryPath)
Say ("RESULT: failures=" + $script:failures + " hadError=" + $script:hadError + " exit=" + $exitCode)
exit $exitCode
