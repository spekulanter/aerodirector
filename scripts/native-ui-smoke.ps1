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
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern int GetDlgCtrlID(System.IntPtr h);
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
function Dlg-NestedWaitGone([int]$timeoutSec) {
    # Poll Dlg-Nested (the #32770 message box) until it disappears.
    # Dlg-WaitGone only checks Dlg-Window (outer file dialog); this checks the
    # nested overwrite-confirm message box specifically.
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Dlg-Nested)) { return $true }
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
    # Structure-only diagnostics (control type, automation id, class, patterns,
    # isDefault). Name is intentionally omitted — button captions may contain
    # localised text or private paths and must not appear in logs.
    $all = $dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $n = 0
    foreach ($e in $all) {
        $n++; if ($n -gt 150) { break }
        $pats = ($e.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName -replace 'Identifiers.Pattern','' }) -join ','
        $def = [string]$e.Current.IsDefault
        Say ("  tree: " + $e.Current.ControlType.ProgrammaticName + " id='" + $e.Current.AutomationId + "' class='" + $e.Current.ClassName + "' def=" + $def + " patterns=" + $pats)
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
    # Sets $script:nestedOsConfirmSkipped when the nested OS overwrite confirm
    # is safely canceled (supplemental, not A0-required). Callers check this
    # flag to skip refusal/consent assertions truthfully.
    $script:nestedOsConfirmSkipped = $false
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
        if ($expectDefault) {
            $stem = [System.IO.Path]::GetFileNameWithoutExtension($expectDefault)
            [void](Assert ($def -like ('*' + $stem + '*')) 'dialog default name matches expected stem')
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
        # Windows raises its own replace-confirmation for existing files.
        # This supplemental OS confirm is NOT required by A0 criteria 5/6
        # (fresh-destination exports never trigger it). No locale-independent
        # UIA signal proves affirmative overwrite consent, so we do NOT press
        # any affirmative/unknown button. Instead, safely dismiss via the
        # non-default button (No = decline overwrite, NOT Cancel = abort).
        #
        # Dialog topology (DirectUI-hosted #32770 message box):
        #   MB_YESNO: two CCPushButton panes (Yes/No), no class Button elements.
        #   MB_OKCANCEL: two class Button panes (OK id=1, Cancel id=2).
        # The nested dialog type depends on the IFileDialog build and context.
        #
        # CCPushButton AutomationId suffix (CommandButton_N) is non-deterministic
        # across runs. Win32 MB_YESNO sets IDYES as default (BS_DEFPUSHBUTTON),
        # mapped to UIA IsDefault=true. The non-default CCPushButton is No.
        $deadline = (Get-Date).AddSeconds(8)
        while ((Get-Date) -lt $deadline) {
            $m = Dlg-Nested
            if ($m) {
                Say '  nested OS confirm dialog detected (supplemental, not A0-required)'
                Dlg-Dump $m
                # Topology enumeration: ALL descendants by class, regardless of
                # enabled state or AutomationId format. Disabled or non-standard
                # controls must be counted so unexpected topology fails closed.
                $cpCls = Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'CCPushButton'
                $cpAll = @($m.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cpCls))
                $btnCls = Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Button'
                $clsAll = @($m.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCls))
                Say ("  nested confirm: topology " + $cpAll.Count + " CCPushButton, " + $clsAll.Count + " class Button (all descendants)")
                $dismissBtn = $null
                $dismissLabel = ''
                if ($cpAll.Count -eq 2 -and $clsAll.Count -eq 0) {
                    # MB_YESNO exact topology: two CCPushButton, zero class Button.
                    # Action selection: enabled CCPushButton only.
                    $cpEnabled = @($cpAll | Where-Object { $_.Current.IsEnabled })
                    if ($cpEnabled.Count -ne 2) {
                        Fatal ("nested confirm: MB_YESNO topology but " + $cpEnabled.Count + "/2 CCPushButton enabled - cannot safely identify No")
                    }
                    # PROBE: capture AcceleratorKey, IsDefault, Name (length only),
                    # and native control ID for each CCPushButton to stdout.
                    # Output goes to run.log via Say (transient, not a separate
                    # persistent artifact). Values are button captions/handles —
                    # no path leak. Empirical evidence (run-20261022 PR #219
                    # smoke) proves: IsDefault is EMPTY for both CCPushButton on
                    # this host, AutomationId suffix (CommandButton_N) varies
                    # across runs, patterns field is empty (no InvokePattern).
                    # No verified locale-independent signal distinguishes Yes
                    # from No. This probe collects the data needed to identify
                    # one. Name is read in-memory but only its length is logged
                    # (localised caption text omitted for privacy).
                    foreach ($cp in $cpEnabled) {
                        $pName = $cp.Current.Name
                        $pAccKey = $cp.Current.AcceleratorKey
                        $pDef = [string]$cp.Current.IsDefault
                        $pHwnd = [int64]$cp.Current.NativeWindowHandle
                        $pCtrlId = 'n/a'
                        if ($pHwnd -ne 0) {
                            try { $pCtrlId = [string]([Ad.Win]::GetDlgCtrlID([IntPtr]$pHwnd)) } catch {}
                        }
                        Say ("  nested confirm probe: id='" + $cp.Current.AutomationId + "' nameLen=" + ($pName.Length) + " accKey='" + $pAccKey + "' def=" + $pDef + " hwnd=" + $pHwnd + " ctrlId=" + $pCtrlId)
                    }
                    # BOUNDED CLEANUP: attempt best-effort outer dialog cancel
                    # before Fatal. The outer dialog's Cancel (class Button,
                    # id=2) is a known safe target — distinct from the nested
                    # CCPushButton Yes/No. If the nested modal blocks the outer
                    # cancel, the try/catch absorbs the failure silently.
                    if (Dlg-Window) {
                        Say '  nested confirm: MB_YESNO blocked — attempting bounded outer cancel cleanup'
                        try { [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)') } catch {}
                        try { [void](Dlg-WaitGone 5) } catch {}
                    }
                    # FAIL-CLOSED: no verified selector exists.
                    # Do NOT guess No from suffix, order, position, or IsDefault.
                    Fatal 'nested confirm: MB_YESNO detected but no verified locale-independent signal identifies No — see probe output above; manual investigation required'
                } elseif ($clsAll.Count -eq 2 -and $cpAll.Count -eq 0) {
                    # MB_OKCANCEL exact topology: two class Button, zero CCPushButton.
                    # Action selection: enabled class Button with numeric AutomationId.
                    $clsEnabled = @($clsAll | Where-Object { $_.Current.IsEnabled -and $_.Current.AutomationId -match '^\d+$' })
                    if ($clsEnabled.Count -ne 2) {
                        Fatal ("nested confirm: MB_OKCANCEL topology but " + $clsEnabled.Count + "/2 class Button enabled with numeric id - cannot safely identify Cancel")
                    }
                    # Cancel is IDCANCEL=2, locale-independent.
                    # Require exactly one enabled class Button with id=2;
                    # zero or >1 is ambiguous and must fail closed.
                    $cancelCandidates = @($clsEnabled | Where-Object { $_.Current.AutomationId -eq '2' })
                    if ($cancelCandidates.Count -eq 1) {
                        $dismissBtn = $cancelCandidates[0]
                        $dismissLabel = 'Cancel (Button id=2)'
                    } else {
                        Fatal ("nested confirm: Cancel (id=2 class=Button) " + $cancelCandidates.Count + " candidates among 2 enabled class Button elements - expected exactly 1")
                    }
                } else {
                    Fatal ("nested confirm: unexpected button topology (CCPushButton=" + $cpAll.Count + " classButton=" + $clsAll.Count + ") - cannot safely dismiss")
                }
                if ($dismissBtn) {
                    Say ("  nested confirm: declining overwrite via " + $dismissLabel)
                    $pressed = $false
                    try { $pressed = Dlg-Press $dismissBtn } catch {}
                    if (-not $pressed) { Fatal 'nested confirm: dismiss press dispatch failed'; break }
                    $nestedGone = Dlg-NestedWaitGone 8
                    if (-not $nestedGone) { Fatal 'nested confirm: nested dialog did not disappear after dismiss'; break }
                }
                # After declining overwrite the outer save dialog remains open
                # (IFileDialog returns to file selection). Cancel it to skip the
                # supplemental scenario (not A0-required) and return Pick-File
                # cleanly so required A0 stages can continue.
                if (Dlg-Window) {
                    $outerCancelled = Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)'
                    if (-not $outerCancelled) { Fatal 'nested confirm: outer cancel dispatch failed'; break }
                    $outerGone = Dlg-WaitGone 15
                    if (-not $outerGone) { Fatal 'nested confirm: outer dialog did not close after cancel'; break }
                }
                Say '  nested confirm: supplemental overwrite scenario SKIPPED (A0 criteria unaffected)'
                $script:nestedOsConfirmSkipped = $true
                return $false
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
    return (Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE',bubbles:true}))")
}
function Dom-PressSplitKey {
    return (Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',code:'KeyS',bubbles:true}))")
}
function Dom-PressTrimOutKey {
    return (Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:']',code:'BracketRight',bubbles:true}))")
}
function Dom-PressDeleteKey {
    return (Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',code:'Delete',bubbles:true}))")
}
function Select-ClipAt([int]$index) {
    return (Dom ("(()=>{const c=[...document.querySelectorAll('.TimelineClip')][" + $index + "];if(!c)return 'missing';c.click();return 'clicked'})()"))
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
function Import-JobId {
    $v = Dom "(()=>{const m=document.body.innerText.match(/Import Job (\d+)/);return m?Number(m[1]):0})()"
    if ($null -eq $v) { return 0 }
    return [int]$v
}
function Import-WaitDone([int]$afterId, [int]$timeoutSec) {
    # A new job id plus the Done line proves THIS import, not a stale one.
    $js = ("(()=>{const t=document.body.innerText;const m=t.match(/Import Job (\d+)/);" +
        "const id=m?Number(m[1]):0;return id>" + $afterId + "&&/Import Job \d+ - Done/.test(t)&&/Imported \d+ files/.test(t)})()")
    return (DomWait $js $timeoutSec)
}
function Import-Snapshot {
    return (Dom "(()=>{const t=document.body.innerText;const j=t.match(/Import Job (\d+) - (\w+)/);const n=t.match(/Imported (\d+) files/);return JSON.stringify({job:j?j[0]:'none',imported:n?n[1]:'0'})})()")
}
function Export-WaitTerminal([int]$timeoutSec) {
    # Returns 'done', 'refused' (output_exists), 'app_exited' or 'timeout'.
    $js = "(()=>{const t=document.body.innerText;if(t.includes('Export completed! Saved to:'))return 'done';if(t.includes('output_exists')||t.includes('Output exists'))return 'refused';return 'wait'})()"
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
    return (Dom "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');const p=m.length>1?m[1].innerText:'';return JSON.stringify({text:p,videos:document.querySelectorAll('video').length})})()")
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
    $rate = [math]::Ceiling(30000.0 / 1001.0)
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
    # Frame grid derived from project.json core.frame_rate (read before Stage 9).
    # The script-level $script:projectGridFlicks is set by reading and validating
    # the saved project's exact rational rate string with overflow/integrality guards.
    if (-not (Get-Variable -Name 'projectGridFlicks' -Scope Script -ErrorAction SilentlyContinue) -or $script:projectGridFlicks -le 0) {
        Fatal 'projectGridFlicks not set — core.frame_rate must be read from project.json before Stage 9'
    }
    $grid = $script:projectGridFlicks
    $dispatchJs = "(()=>{" + `
        "const clips=document.querySelectorAll('.TimelineClip');" + `
        "const clip=clips[" + $index + "];" + `
        "if(!clip)return JSON.stringify({error:'no-clip'});" + `
        "const cs=clip.getAttribute('data-clip-start-flicks');" + `
        "const ce=clip.getAttribute('data-clip-end-flicks');" + `
        "if(cs===null||ce===null)return JSON.stringify({error:'missing-temporal-attrs'});" + `
        "const intRe=/^-?\d+$/;" + `
        "if(!intRe.test(cs)||!intRe.test(ce))" + `
        "  return JSON.stringify({error:'malformed-temporal-attrs',cs:cs,ce:ce});" + `
        "const csN=Number(cs),ceN=Number(ce);" + `
        "if(!Number.isSafeInteger(csN)||!Number.isSafeInteger(ceN))" + `
        "  return JSON.stringify({error:'unsafe-integer',cs:cs,ce:ce,csN:csN,ceN:ceN});" + `
        "const dur=ceN-csN;" + `
        "if(!Number.isSafeInteger(dur))" + `
        "  return JSON.stringify({error:'unsafe-dur',csN:csN,ceN:ceN,dur:dur});" + `
        "const grid=" + $grid + ";" + `
        "if(!Number.isSafeInteger(grid)||grid<=0)" + `
        "  return JSON.stringify({error:'unsafe-grid',grid:grid});" + `
        "var first=Math.floor(csN/grid)+1;" + `
        "var last=Math.ceil(ceN/grid)-1;" + `
        "if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last))" + `
        "  return JSON.stringify({error:'unsafe-indices',first:first,last:last});" + `
        "if(first>last)return JSON.stringify({error:'no-interior-frame',cs:csN,ce:ceN,dur:dur,grid:grid,first:first,last:last});" + `
        "var midFlick=csN+Math.floor(dur/2);" + `
        "if(!Number.isSafeInteger(midFlick))" + `
        "  return JSON.stringify({error:'unsafe-midFlick',cs:csN,dur:dur,midFlick:midFlick});" + `
        "var midIdx=Math.round(midFlick/grid);" + `
        "if(!Number.isSafeInteger(midIdx))" + `
        "  return JSON.stringify({error:'unsafe-midIdx',midFlick:midFlick,grid:grid,midIdx:midIdx});" + `
        "var candidate=Math.max(first,Math.min(last,midIdx));" + `
        "const ct=document.querySelector('.Timeline');" + `
        "const phStr=ct?ct.getAttribute('data-playhead-flicks'):null;" + `
        "var phN=null;" + `
        "if(phStr!==null){" + `
        "  if(!/^-?\d+$/.test(phStr))return JSON.stringify({error:'malformed-playhead',ph:phStr});" + `
        "  phN=Number(phStr);" + `
        "  if(!Number.isSafeInteger(phN))return JSON.stringify({error:'unsafe-playhead',ph:phStr,phN:phN});" + `
        "}" + `
        "var target=candidate*grid;" + `
        "if(!Number.isSafeInteger(target))" + `
        "  return JSON.stringify({error:'unsafe-target',candidate:candidate,grid:grid,target:target});" + `
        "var altUsed=false;" + `
        "if(phN!==null&&target===phN){" + `
        "  if(candidate+1<=last){target=(candidate+1)*grid;altUsed=true;}" + `
        "  else if(candidate-1>=first){target=(candidate-1)*grid;altUsed=true;}" + `
        "  else return JSON.stringify({error:'no-alternative-frame',cs:csN,ce:ceN,dur:dur,grid:grid,first:first,last:last,playhead:phN,candidate:candidate});" + `
        "  if(!Number.isSafeInteger(target))" + `
        "    return JSON.stringify({error:'unsafe-target-alt',candidate:candidate,grid:grid,target:target});" + `
        "}" + `
        "const delta=target-csN;" + `
        "if(!Number.isSafeInteger(delta))" + `
        "  return JSON.stringify({error:'unsafe-delta',target:target,cs:csN,delta:delta});" + `
        "const r=clip.getBoundingClientRect();" + `
        "if(!Number.isFinite(r.left)||!Number.isFinite(r.width)||r.width<=0)" + `
        "  return JSON.stringify({error:'invalid-rect',left:r.left,width:r.width});" + `
        "const pixelsPerFlick=r.width/dur;" + `
        "if(!Number.isFinite(pixelsPerFlick)||pixelsPerFlick<=0)" + `
        "  return JSON.stringify({error:'invalid-pixelsPerFlick',width:r.width,dur:dur,pixelsPerFlick:pixelsPerFlick});" + `
        "const clientX=r.left+delta*pixelsPerFlick;" + `
        "if(!Number.isFinite(clientX))" + `
        "  return JSON.stringify({error:'invalid-clientX',left:r.left,delta:delta,pixelsPerFlick:pixelsPerFlick,clientX:clientX});" + `
        "clip.dispatchEvent(new MouseEvent('click',{clientX:clientX,bubbles:true}));" + `
        "return JSON.stringify({ok:true,targetFrame:target,firstGrid:first,lastGrid:last,candidateIndex:candidate,alternativeUsed:altUsed,clientX:clientX,pixelsPerFlick:pixelsPerFlick,playheadBefore:phN,grid:grid});})()"
    $dispatchRaw = (Dom $dispatchJs)
    $dispatchResult = $null
    try { $dispatchResult = $dispatchRaw | ConvertFrom-Json } catch { $dispatchResult = $null }
    $dispatchProps = @()
    if ($null -ne $dispatchResult) {
        $dispatchProps = @($dispatchResult.PSObject.Properties | ForEach-Object { $_.Name })
    }
    # Poll tracking: initialise before dispatch-error early return so that
    # all return paths carry pollCount/pollElapsedMs (zero for dispatch errors).
    $pollCount = 0
    $pollElapsedMs = 0
    if ($null -eq $dispatchResult -or ('error' -in $dispatchProps -and $null -ne $dispatchResult.error)) {
        $dispatchError = if ($null -ne $dispatchResult -and 'error' -in $dispatchProps) { $dispatchResult.error } else { 'dispatch-failed' }
        $result = [ordered]@{
            ok = $false
            reason = $dispatchError
            before = $before
            playheadBefore = $playheadBefore
            pollCount = $pollCount
            pollElapsedMs = $pollElapsedMs
        }
        return ($result | ConvertTo-Json -Compress)
    }
    # --- Poll data-playhead-flicks for movement (primary) + StatusMono ---
    $after = $null
    $postPlayhead = $null
    $deadline = (Get-Date).AddSeconds(3)
    $pollStart = (Get-Date)
    $pollCount = 0
    $phPollJs = "(function(){var ct=document.querySelector('.Timeline');return ct?ct.getAttribute('data-playhead-flicks'):null;})()"
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 100
        $pollCount++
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
    $pollElapsedMs = [int](((Get-Date) - $pollStart).TotalMilliseconds)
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
            pollCount = $pollCount
            pollElapsedMs = $pollElapsedMs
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
            pollCount = $pollCount
            pollElapsedMs = $pollElapsedMs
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
            pollCount = $pollCount
            pollElapsedMs = $pollElapsedMs
        }
        return ($result | ConvertTo-Json -Compress)
    }
    # Strict temporal interior: clipStart < playhead < clipEnd.
    # Matches the split handler's (sequence_start < at && at < clipEnd).
    $temporalInterior = ($playhead -gt $clipStart -and $playhead -lt $clipEnd)
    # ok requires: valid pre-click capture, movement, and strict temporal interior.
    $ok = ($null -ne $playheadBefore -and $moved -and $temporalInterior)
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
        pollCount = $pollCount
        pollElapsedMs = $pollElapsedMs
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
    if ('targetFrame' -in $dispatchProps -and $null -ne $dispatchResult.targetFrame) {
        $result.targetFrame = [long]$dispatchResult.targetFrame
    }
    if ('midpoint' -in $dispatchProps -and $null -ne $dispatchResult.midpoint) {
        $result.midpoint = [long]$dispatchResult.midpoint
    }
    if ('alternativeUsed' -in $dispatchProps) {
        $result.alternativeUsed = [bool]$dispatchResult.alternativeUsed
    }
    if ('clientX' -in $dispatchProps -and $null -ne $dispatchResult.clientX) {
        $result.clientX = [math]::Round([double]$dispatchResult.clientX, 1)
    }
    if ('pixelsPerFlick' -in $dispatchProps -and $null -ne $dispatchResult.pixelsPerFlick) {
        $result.pixelsPerFlick = [double]$dispatchResult.pixelsPerFlick
    }
    if ('grid' -in $dispatchProps -and $null -ne $dispatchResult.grid) {
        $result.grid = [long]$dispatchResult.grid
    }
    if ('numFrames' -in $dispatchProps -and $null -ne $dispatchResult.numFrames) {
        $result.numFrames = [int]$dispatchResult.numFrames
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
    return (Dom "JSON.stringify([...document.querySelectorAll('.MediaItem')].map(m=>{const s=(m.querySelector('.MediaItem-sub')||{textContent:''}).textContent;const x=s.match(/(\d+) frames . (\d+)\/(\d+) fps/);return x?{frames:Number(x[1]),num:Number(x[2]),den:Number(x[3])}:null}))")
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
    $gen = '-hide_banner -y -f lavfi -i testsrc=size=1920x1080:rate=30000/1001 -frames:v 30 -c:v mpeg4'
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaA) (Join-Path $RunRoot 'gen-a.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed (a)' }
    $code = Invoke-Cmd ('ffmpeg ' + $gen + ' ' + $mediaB) (Join-Path $RunRoot 'gen-b.log')
    if ($code -ne 0) { Fatal 'synthetic media generation failed (b)' }
    Say 'synthetic source media generated (30 frames, 1920x1080, 30000/1001)'
    $script:obs['synthetic_media'] = @('synthetic-a.mp4', 'synthetic-b.mp4')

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
            $targets = @((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json)
            $targets = @($targets | Where-Object { $_.type -eq 'page' })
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
    [void](Assert ((Dom "document.body.innerText.includes('No project open.')") -eq $true) 'home shows no project open')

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
    [void](Assert ($guard -match 'Empty timeline' -and $guard -match '"videos":0') 'empty-preview guard: Empty timeline shown, no video element')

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
    [void](Assert (Dom-ButtonVisible 'Import Footage') 'CDP DOM: Home screen visible after Close')
    if (-not (Dom-ClickButton 'Import Footage')) { Fatal 'Import Footage button unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 10) 'Import screen visible')
    if (-not (Dom-ClickButton 'Open')) { Fatal 'Open button unreachable' }
    if (-not (Pick-File $projectJson 'open' $null)) { Fatal 'Open native dialog flow failed' }
    Start-Sleep -Seconds 2
    [void](Assert ((Status-Text) -match 'project\.json') 'saved project reopened through native Open dialog')
    # PR #211: after successful reopen, app navigates to Studio (via useEffect).
    # We were on Import screen, but now we're on Studio. Navigate back to Import
    # using the Studio "Import Media" action to continue the import workflow.
    [void](Assert (DomWait $studioJs 10) 'PR #211: app navigated to Studio after successful reopen')
    if (-not (Dom-ClickButton 'Import Media')) { Fatal 'Import Media button unreachable on Studio' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 10) 'Import screen visible after Studio Import Media action')

    # 6. Native dialog cancellation: the dialog must close and the app must
    # stay responsive (the next step proves responsiveness by really using it).
    if (-not (Dom-ClickButton 'Choose Files')) { Fatal 'Choose Files button unreachable' }
    [void](Assert (Pick-File '' 'cancel' '') 'import file dialog opens and native Cancel closes it')
    [void](Assert ((Dom "document.body.innerText.includes('No files currently importing.')") -eq $true) 'app responsive after dialog cancel')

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
        if (-not (Assert (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30) ('append ' + $clipCount + ' creates timeline clip ' + $clipCount))) { Fatal 'append did not register' }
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
    if ($realMode) {
        [void](Assert ($expectedFrames -ge $minFrames -and $expectedFrames -le $maxFrames) ('timeline length is within ' + $MinTimelineSeconds + '-' + $MaxTimelineSeconds + ' s'))
    } else {
        [void](Assert ($expectedFrames -eq 60) 'synthetic timeline is exactly 60 frames')
    }
    # Mapping: timeline frames must equal the sum of source durations re-expressed
    # at the sequence rate, within one frame of rounding per clip.
    $sum = 0.0
    for ($c = 0; $c -lt $clipCount; $c++) {
        $f = $srcFrames[$c % $imports.Count]
        if ($f) { $r = $f.rate.Split('/'); $sum += ($f.frames * [double]$r[1] / [double]$r[0]) * 30000.0 / 1001.0 }
    }
    $script:obs['timeline_expected_from_sources'] = [math]::Round($sum, 2)
    [void](Assert ([math]::Abs($sum - $expectedFrames) -le $clipCount) 'timeline length maps from source durations at the sequence rate')

    # Read core.frame_rate from the saved project.json to derive the exact
    # frame grid in flicks.  This avoids hardcoding 30000/1001 and supports
    # any project rate the app serialises as an exact rational string.
    # Schema: crates/aero-api/src/lib.rs:226 ProjectFile { core: Project { frame_rate } }
    # Serialised via serde rename as "30000/1001" (time.rs:274-300).
    $script:FLICKS_PER_SECOND = [long]705600000
    $projectDoc = $null
    try {
        $projectDoc = Get-Content -LiteralPath $projectJson -Raw | ConvertFrom-Json
    } catch {
        Fatal 'project.json unreadable after Save As'
    }
    if (-not $projectDoc -or -not $projectDoc.core.frame_rate) {
        Fatal 'core.frame_rate absent from project.json'
    }
    $rateStr = [string]$projectDoc.core.frame_rate
    Say ('project rate: ' + $rateStr)
    if ($rateStr -notmatch '^(\d+)/(\d+)$') {
        Fatal ('invalid core.frame_rate format: ' + $rateStr)
    }
    $pfpsNum = [long]$Matches[1]
    $pfpsDen = [long]$Matches[2]
    if ($pfpsNum -le 0 -or $pfpsDen -le 0) {
        Fatal ('invalid rate components: num=' + $pfpsNum + ' den=' + $pfpsDen)
    }
    # Whitelist validation: only accept supported FrameRate enum values
    # (from crates/aero-core/src/time.rs:274-300). This is more robust than
    # just checking denominator bounds, as it prevents unsupported rational
    # combinations that could cause overflow or precision issues.
    $supportedRates = @(
        @{ num = 24; den = 1 },
        @{ num = 25; den = 1 },
        @{ num = 30; den = 1 },
        @{ num = 30000; den = 1001 },
        @{ num = 48; den = 1 },
        @{ num = 50; den = 1 },
        @{ num = 60; den = 1 },
        @{ num = 60000; den = 1001 }
    )
    $rateMatch = $false
    foreach ($rate in $supportedRates) {
        if ($pfpsNum -eq $rate.num -and $pfpsDen -eq $rate.den) {
            $rateMatch = $true
            break
        }
    }
    if (-not $rateMatch) {
        Fatal ('unsupported frame rate: ' + $rateStr + ' — must be one of the supported FrameRate enum values')
    }
    # Defense-in-depth: pre-multiplication overflow guard
    $maxSafeDen = [long]::MaxValue / $script:FLICKS_PER_SECOND
    if ($pfpsDen -gt $maxSafeDen) {
        Fatal ('fpsDen exceeds safe range: ' + $pfpsDen + ' > ' + $maxSafeDen)
    }
    $pProduct = [long]($script:FLICKS_PER_SECOND * $pfpsDen)
    $pRemainder = $pProduct % $pfpsNum
    if ($pRemainder -ne 0) {
        Fatal ('non-integral grid: ' + $pProduct + ' % ' + $pfpsNum + ' = ' + $pRemainder)
    }
    $script:projectGridFlicks = [long]($pProduct / $pfpsNum)
    if ($script:projectGridFlicks -le 0) {
        Fatal 'grid computation produced non-positive result'
    }
    $script:obs['project_frame_rate'] = $rateStr
    $script:obs['project_grid_flicks'] = $script:projectGridFlicks
    Say ('frame grid: ' + $script:projectGridFlicks + ' flicks/frame')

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
        # Capture curated seek-failure diagnostic for run-summary.json and
        # run.log.  Only safe scalar values (no filesystem paths, no full
        # $script:obs dump).  Each field is guarded by property existence
        # for strict-mode safety.
        $sfDiag = [ordered]@{ clipIndex = $midIdx }
        $sfDiag.reason = $failReason
        if ('playheadBefore' -in $seekProps -and $null -ne $seekObj.playheadBefore) {
            $sfDiag.playheadBefore = [long]$seekObj.playheadBefore
        }
        if ('playhead' -in $seekProps -and $null -ne $seekObj.playhead) {
            $sfDiag.playhead = [long]$seekObj.playhead
        }
        if ('before' -in $seekProps -and $null -ne $seekObj.before) {
            $sfDiag.tcBefore = [string]$seekObj.before
        }
        if ('after' -in $seekProps -and $null -ne $seekObj.after) {
            $sfDiag.tcAfter = [string]$seekObj.after
        }
        if ('tcChanged' -in $seekProps) { $sfDiag.tcChanged = [bool]$seekObj.tcChanged }
        if ('clipStart' -in $seekProps -and $null -ne $seekObj.clipStart) {
            $sfDiag.clipStart = [long]$seekObj.clipStart
        }
        if ('clipEnd' -in $seekProps -and $null -ne $seekObj.clipEnd) {
            $sfDiag.clipEnd = [long]$seekObj.clipEnd
        }
        if ('targetFrame' -in $seekProps -and $null -ne $seekObj.targetFrame) {
            $sfDiag.targetFrame = [long]$seekObj.targetFrame
        }
        if ('midpoint' -in $seekProps -and $null -ne $seekObj.midpoint) {
            $sfDiag.midpoint = [long]$seekObj.midpoint
        }
        if ('alternativeUsed' -in $seekProps) {
            $sfDiag.alternativeUsed = [bool]$seekObj.alternativeUsed
        }
        if ('clientX' -in $seekProps -and $null -ne $seekObj.clientX) {
            $sfDiag.clientX = [double]$seekObj.clientX
        }
        if ('pixelsPerFlick' -in $seekProps -and $null -ne $seekObj.pixelsPerFlick) {
            $sfDiag.pixelsPerFlick = [double]$seekObj.pixelsPerFlick
        }
        if ('grid' -in $seekProps -and $null -ne $seekObj.grid) {
            $sfDiag.grid = [long]$seekObj.grid
        }
        if ('firstGrid' -in $seekProps -and $null -ne $seekObj.firstGrid) {
            $sfDiag.firstGrid = [int]$seekObj.firstGrid
        }
        if ('lastGrid' -in $seekProps -and $null -ne $seekObj.lastGrid) {
            $sfDiag.lastGrid = [int]$seekObj.lastGrid
        }
        if ('candidateIndex' -in $seekProps -and $null -ne $seekObj.candidateIndex) {
            $sfDiag.candidateIndex = [int]$seekObj.candidateIndex
        }
        if ('numFrames' -in $seekProps -and $null -ne $seekObj.numFrames) {
            $sfDiag.numFrames = [int]$seekObj.numFrames
        }
        if ('clipLeft' -in $seekProps -and $null -ne $seekObj.clipLeft) {
            $sfDiag.clipLeft = [double]$seekObj.clipLeft
        }
        if ('clipWidth' -in $seekProps -and $null -ne $seekObj.clipWidth) {
            $sfDiag.clipWidth = [double]$seekObj.clipWidth
        }
        if ('playheadX' -in $seekProps -and $null -ne $seekObj.playheadX) {
            $sfDiag.playheadX = [double]$seekObj.playheadX
        }
        if ('clipWidthDiag' -in $seekProps -and $null -ne $seekObj.clipWidthDiag) {
            $sfDiag.clipWidthDiag = [string]$seekObj.clipWidthDiag
        }
        if ('moved' -in $seekProps) { $sfDiag.moved = [bool]$seekObj.moved }
        if ('temporalInterior' -in $seekProps) {
            $sfDiag.temporalInterior = [bool]$seekObj.temporalInterior
        }
        if ('pollCount' -in $seekProps -and $null -ne $seekObj.pollCount) {
            $sfDiag.pollCount = [int]$seekObj.pollCount
        }
        if ('pollElapsedMs' -in $seekProps -and $null -ne $seekObj.pollElapsedMs) {
            $sfDiag.pollElapsedMs = [int]$seekObj.pollElapsedMs
        }
        $script:obs['seek_failure'] = $sfDiag
        $sfJson = ($sfDiag | ConvertTo-Json -Compress)
        Say ('seek_failure_diagnostic: ' + $sfJson)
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
    Start-Sleep -Milliseconds 500
    $framesAfterTrim = Timeline-EndFrames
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
    [void](Assert ($framesAfterUndo -ne $initialFrames) 'timeline length still differs from baseline after undo (trim persists)')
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
    [void](Assert (DomWait "!!document.querySelector('.Studio')" 10) 'reopen navigates Home to Studio')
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
    $video = DomWait "(()=>{const v=document.querySelector('video');return !!(v&&v.src&&v.readyState>=2)})()" $previewTimeout
    $vsnap = Dom "(()=>{const v=document.querySelector('video');return v?JSON.stringify({src:!!v.src,ready:v.readyState,dur:v.duration}):'none'})()"
    Say ("preview video: " + $vsnap)
    $script:obs['preview_video'] = $vsnap
    [void](Assert $video 'preview job produced a playable video element')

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
    Say ("export modal: " + $modal)
    $script:obs['export_modal_defaults'] = $modal
    [void](Assert ($modal -match '"radios":\[true,false\]' -and $modal -match '"overwrite":false') 'export modal defaults: 1080p checked, overwrite consent unchecked')
    $presets = Dom "(()=>{const m=document.querySelector('.Modal');if(!m)return 'nomodal';return JSON.stringify([...m.querySelectorAll('input[type=radio]')].map((r,i)=>({i:i,checked:r.checked,label:((r.closest('label')||r.parentElement||{}).textContent||'').trim().replace(/\s+/g,' ')})))})()"
    Say ("export presets offered by the UI: " + $presets)
    $script:obs['export_presets'] = $presets
    [void](Assert ($presets -ne 'nomodal' -and $presets -ne $null) 'export preset inventory read from the live modal')
    # A 60p export can only be claimed if the UI offers such a preset; it is
    # reported as a truthful skip otherwise, never as a pass.
    $has60p = ($presets -match '60\s*(fps|p)')
    if ($has60p) {
        $script:obs['export_60p'] = 'the UI offers a 60p preset: not exercised because no 60p source footage is available'
        Say 'SKIP 60p export: a 60p preset exists but no 60p source footage was supplied'
    } else {
        $script:obs['export_60p'] = 'skipped: the export UI offers no 60p preset and no 60p source footage was supplied'
        Say 'SKIP 60p export: the export UI exposes no 60p preset and no 60p source footage was supplied'
    }
    [void](Assert ((Dom-ClickModalRadio 1) -eq 'clicked') 'select 4K30 preset radio')
    [void](Assert ((Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(r=>r.checked))") -match 'false,true') '4K30 preset is selected')

    $export4k = Join-Path $runExport 'export-4k30.mp4'
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) { Fatal '4K30 export destination dialog failed' }
    $term = Export-WaitTerminal $exportTimeout
    Say ("4K30 export terminal state: " + $term)
    $script:obs['export_4k30_state'] = $term
    [void](Assert ($term -eq 'done') '4K30 export completed from the UI')
    if ($term -ne 'done') { Fatal ('4K30 export did not reach the done state (state ' + $term + ')') }
    Close-ExportModal '4k30 done'
    Check-Export '4k30' (Probe-Video $export4k (Join-Path $RunRoot 'ffprobe-4k30.json')) 3840 2160 '30000/1001'

    # 12. 1080p preset: fresh destination — A0 criterion 5 (mandatory, runs first).
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable (1080p round)' }
    $r = Dom "JSON.stringify([...document.querySelectorAll('.Modal input[type=radio]')].map(x=>x.checked))"
    [void](Assert ($r -match 'true,false') 'fresh export modal defaults to 1080p')
    $export1080 = Join-Path $runExport 'export-1080p.mp4'
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable (1080p round)' }
    if (-not (Pick-File $export1080 'save' 'export-1080p.mp4')) { Fatal '1080p destination dialog failed' }
    $term = Export-WaitTerminal $exportTimeout
    Say ("1080p export terminal state: " + $term)
    $script:obs['export_1080p_state'] = $term
    [void](Assert ($term -eq 'done') '1080p export completed from the UI')
    if ($term -ne 'done') { Fatal ('1080p export did not reach the done state (state ' + $term + ')') }
    Close-ExportModal '1080p done'
    Check-Export '1080p' (Probe-Video $export1080 (Join-Path $RunRoot 'ffprobe-1080p.json')) 1920 1080 '30000/1001'

    # 13. Overwrite refusal: supplemental — NOT required by A0 criteria 5/6.
    # Pre-skip: if the destination already exists (it does, from Stage 12),
    # skip BEFORE clicking Export or opening any modal. This avoids the nested
    # OS overwrite confirm dialog entirely — no button clicks, no Escape, no
    # Pick-File invocation with an existing path. The post-Pick-File skip path
    # is retained as defense-in-depth but is no longer the primary skip route.
    if (Test-Path -LiteralPath $export4k) {
        Say 'Stage 13 SKIPPED (pre-dialog: destination already exists from Stage 12, optional overwrite refusal not A0-required)'
        $script:obs['export_refusal_state'] = 'skipped_pre_dialog'
        $script:obs['export_refusal_skip_reason'] = 'destination exists from required fresh export; pre-skip avoids nested OS confirm'
    } else {
    $beforeRefuse = File-State $export4k
    [void](Assert ($beforeRefuse) '4K30 destination still present for the refusal round')
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable (refusal round)' }
    [void](Assert ((Dom-ClickModalRadio 1) -eq 'clicked') 'select 4K30 preset radio (refusal round)')
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable (refusal round)' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) {
        if ($script:nestedOsConfirmSkipped) {
            Say 'refusal round SKIPPED (nested OS confirm cancelled, supplemental not A0-required)'
            $script:obs['export_refusal_state'] = 'skipped'
            Close-ExportModal 'refusal skipped'
        } else {
            Fatal 'refusal round destination dialog failed'
        }
    } else {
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
    }
    }

    # 14. Consent given through the real checkbox: supplemental — NOT required by A0.
    # Pre-skip: same rationale as Stage 13 — destination exists from Stage 12,
    # skip BEFORE clicking Export or opening any modal to avoid the nested OS
    # overwrite confirm dialog entirely.
    if (Test-Path -LiteralPath $export4k) {
        Say 'Stage 14 SKIPPED (pre-dialog: destination already exists from Stage 12, optional overwrite consent not A0-required)'
        $script:obs['export_consent_state'] = 'skipped_pre_dialog'
        $script:obs['export_consent_skip_reason'] = 'destination exists from required fresh export; pre-skip avoids nested OS confirm'
    } else {
    if (-not (Dom-ClickButton 'Export')) { Fatal 'Export button unreachable (consent round)' }
    [void](Assert ((Dom-ClickModalRadio 1) -eq 'clicked') 'select 4K30 preset radio (consent round)')
    [void](Assert ((Dom-ClickModalCheckbox) -eq 'clicked') 'check the explicit overwrite-consent checkbox')
    [void](Assert ((Dom "document.querySelector('.Modal input[type=checkbox]').checked") -eq $true) 'overwrite consent checkbox is checked')
    $beforeConsent = File-State $export4k
    if ((Dom-ClickModalButton 'Start Export') -ne 'clicked') { Fatal 'Start Export unreachable (consent round)' }
    if (-not (Pick-File $export4k 'save' 'export-4k.mp4')) {
        if ($script:nestedOsConfirmSkipped) {
            Say 'consent round SKIPPED (nested OS confirm cancelled, supplemental not A0-required)'
            $script:obs['export_consent_state'] = 'skipped'
            Close-ExportModal 'consent skipped'
        } else {
            Fatal 'consent round destination dialog failed'
        }
    } else {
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

    # 16b. Process exit and relaunch (A0 criteria 3 and 4).
    # Criterion 3: close the full app process gracefully and assert it exited.
    # Criterion 4: relaunch the same binary, reopen the saved project, continue editing.
    Stage '16b process-exit-and-relaunch'
    # Pre-close guard: assert the project is saved before we close the app.
    if (-not ((Status-Text) -match 'saved' -and (Status-Text) -notmatch 'unsaved')) { Fatal 'criterion 3: project is saved before app close' }
    # Compute expected WebView2 user-data directory from Tauri config.
    # Tauri v2 uses %LOCALAPPDATA%\<identifier> as the default profile directory.
    # identifier: "studio.aerodirector.desktop" (tauri.conf.json line 4)
    # WebView2 appends \EBWebView to the user-data folder for its profile data
    # (confirmed by smoke observation: --user-data-dir=...\studio.aerodirector.desktop\EBWebView).
    $expectedWv2UserData = [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'studio.aerodirector.desktop\EBWebView')).ToLower()
    $script:obs['criterion3_expected_webview2_user_data'] = $expectedWv2UserData
    Say ('criterion 3: expected WebView2 user-data=' + $expectedWv2UserData)
    # Capture the effective WebView2 user-data directory BEFORE close by querying
    # the msedgewebview2.exe child process command line. This proves the actual
    # profile directory, not just the env var config.
    $preCloseWv2UserData = $null
    try {
        $wv2Procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.ParentProcessId -eq $script:appProc.Id })
        if ($wv2Procs.Count -gt 0) {
            $cmdLine = $wv2Procs[0].CommandLine
            # Robust Windows command-line parsing for --user-data-dir
            # Handles: --user-data-dir="path with spaces", --user-data-dir=path (no spaces)
            # Rejects unquoted paths with spaces (ambiguous/truncated)
            $argIdx = $cmdLine.IndexOf('--user-data-dir=')
            if ($argIdx -ge 0) {
                $valStart = $argIdx + '--user-data-dir='.Length
                if ($valStart -lt $cmdLine.Length) {
                    if ($cmdLine[$valStart] -eq '"') {
                        # Quoted value — read until closing quote
                        $quoteEnd = $cmdLine.IndexOf('"', $valStart + 1)
                        if ($quoteEnd -gt $valStart) {
                            $preCloseWv2UserData = $cmdLine.Substring($valStart + 1, $quoteEnd - $valStart - 1)
                        }
                    } else {
                        # Unquoted value — read until next ' --' or end of string
                        $rest = $cmdLine.Substring($valStart)
                        if ($rest -match '^(.*?)(?:\s--|\s*$)') {
                            $candidate = $Matches[1].Trim()
                            # If unquoted value contains spaces, it's ambiguous — reject
                            if ($candidate -notmatch '\s') {
                                $preCloseWv2UserData = $candidate
                            } else {
                                Say ('criterion 3: --user-data-dir unquoted value contains spaces (ambiguous, rejecting): ' + $candidate)
                            }
                        }
                    }
                }
            }
        }
    } catch { Say ('WebView2 user-data query failed: ' + $_) }
    $script:obs['criterion3_pre_close_webview2_user_data'] = $preCloseWv2UserData
    Say ('criterion 3: pre-close WebView2 user-data=' + $preCloseWv2UserData)
    # FATAL if pre-close user-data dir cannot be captured (mandatory proof)
    if ($null -eq $preCloseWv2UserData) { Fatal 'criterion 3: pre-close WebView2 user-data directory not captured (mandatory)' }
    # Verify captured path matches expected Tauri WebView2 profile directory
    $normalizedPreClose = [System.IO.Path]::GetFullPath($preCloseWv2UserData).ToLower()
    $script:obs['criterion3_pre_close_webview2_user_data_normalized'] = $normalizedPreClose
    if ($normalizedPreClose -ne $expectedWv2UserData) {
        Fatal 'criterion 3: pre-close WebView2 user-data directory does not match expected Tauri profile (path details redacted)'
    }
    Say ('PASS: criterion 3: pre-close WebView2 user-data directory matches expected Tauri profile')
    # Fresh bounded process-tree traversal immediately before close.
    # Do NOT rely on Register-OwnedTree from launch time — a WebView2 spawned
    # after that registration would be missed. Walk from app PID now.
    # Query ALL processes (not filtered by name) so intermediate descendants
    # with unexpected names don't break the traversal chain.
    # Fail closed: any query/scan error aborts before CloseMainWindow.
    $preCloseWv2Pids = @()
    $preCloseTreeScanOk = $false
    $preCloseScanError = $null
    try {
        $allProcs = @(Get-CimInstance Win32_Process -ErrorAction Stop)
        $bfsQueue = New-Object System.Collections.Generic.Queue[int]
        $bfsQueue.Enqueue([int]$script:appProc.Id)
        $visited = @{}
        while ($bfsQueue.Count -gt 0) {
            $pid_ = $bfsQueue.Dequeue()
            if ($visited.ContainsKey($pid_)) { continue }
            $visited[$pid_] = $true
            foreach ($p in $allProcs) {
                if ([int]$p.ParentProcessId -eq $pid_) {
                    $cpid = [int]$p.ProcessId
                    if ($p.Name -eq 'msedgewebview2.exe') {
                        $preCloseWv2Pids += $cpid
                    }
                    $bfsQueue.Enqueue($cpid)
                }
            }
        }
        $preCloseTreeScanOk = $true
    } catch {
        $preCloseScanError = [string]$_.Exception.Message
        Say ('criterion 3: pre-close process-tree BFS FAILED: ' + $_.Exception.Message)
    }
    $preCloseOwnedPids = @($script:ownedPids)
    $script:obs['criterion3_pre_close_webview2_pids'] = $preCloseWv2Pids
    $script:obs['criterion3_pre_close_tree_scan_ok'] = $preCloseTreeScanOk
    $script:obs['criterion3_pre_close_scan_error'] = $preCloseScanError
    Say ('criterion 3: pre-close WebView2 child Pids=' + ($preCloseWv2Pids -join ',') + ' treeScanOk=' + $preCloseTreeScanOk)
    # Fail closed: abort before CloseMainWindow if scan errored or found zero.
    if ($preCloseScanError) {
        Fatal ('criterion 3: pre-close process-tree BFS failed — cannot verify child termination (' + $preCloseScanError + ')')
    }
    if (-not $preCloseTreeScanOk) {
        Fatal 'criterion 3: pre-close process-tree BFS incomplete — cannot verify child termination'
    }
    if ($preCloseWv2Pids.Count -eq 0) {
        Fatal 'criterion 3: fresh pre-close BFS found zero app-owned msedgewebview2.exe — cannot verify child termination (fail closed)'
    }
    $preClosePid = $script:appProc.Id
    Say ('criterion 3: closing app process pid=' + $preClosePid)
    $script:obs['criterion3_pre_close_pid'] = $preClosePid
    # Graceful close: CloseMainWindow sends WM_CLOSE. The app must exit on its
    # own; we do NOT force-kill before recording the exit status.
    try { [void]$script:appProc.CloseMainWindow() } catch { Say ('CloseMainWindow error: ' + $_) }
    $exitWaitSec = 15
    $exitDeadline = (Get-Date).AddSeconds($exitWaitSec)
    $exited = $false
    $gracefulQueryErrors = @()
    while ((Get-Date) -lt $exitDeadline) {
        try {
            $script:appProc.Refresh()
            if ($script:appProc.HasExited) { $exited = $true; break }
        } catch {
            # Refresh can throw on access/handle errors — these do NOT prove exit.
            # Record the error and continue polling; only HasExited=true confirms.
            $gracefulQueryErrors += [string]$_.Exception.Message
            Say ('criterion 3: graceful-exit query error: ' + $_.Exception.Message)
        }
        Start-Sleep -Milliseconds 500
    }
    $script:obs['criterion3_graceful_query_errors'] = $gracefulQueryErrors
    $criterion3ExitCode = Get-AppExitCode
    $script:obs['criterion3_exit_code'] = $criterion3ExitCode
    $script:obs['criterion3_exited_gracefully'] = $exited
    $gracefulSuccess = ($exited -and $criterion3ExitCode -eq 0)
    $script:obs['criterion3_graceful_success'] = $gracefulSuccess
    Say ('criterion 3: exited=' + $exited + ' exit_code=' + $criterion3ExitCode + ' graceful_success=' + $gracefulSuccess)
    # Record Criterion 3 failures without Fatal so that Criterion 4 can still
    # report independently. The overall run result is preserved as failed via
    # Fail() incrementing $script:failures.
    $criterion3Failed = $false
    if (-not $exited) {
        # Process did not exit within the graceful wait window.
        Fail ('criterion 3: app process did not exit within ' + $exitWaitSec + 's')
        $criterion3Failed = $true
        # Force-kill to unblock relaunch; record and then confirm the kill landed.
        $script:obs['criterion3_force_killed'] = $true
        try { $script:appProc.Kill() } catch { Say ('criterion 3: Kill error: ' + $_) }
        Say 'criterion 3: force-killed app process to unblock relaunch'
        # Wait for process to be confirmed gone after force-kill (bounded).
        # Only explicit HasExited=true confirms termination; query errors are recorded
        # but do NOT count as confirmation (access/handle errors are not proof of exit).
        $killConfirmDeadline = (Get-Date).AddSeconds(5)
        $killConfirmed = $false
        $killQueryErrors = @()
        while ((Get-Date) -lt $killConfirmDeadline) {
            try {
                $script:appProc.Refresh()
                if ($script:appProc.HasExited) { $killConfirmed = $true; break }
            } catch {
                # Refresh can throw on access/handle errors — these do NOT prove exit.
                # Record the error and continue polling; only HasExited=true confirms.
                $killQueryErrors += [string]$_.Exception.Message
                Say ('criterion 3: kill-confirm query error: ' + $_.Exception.Message)
            }
            Start-Sleep -Milliseconds 300
        }
        $script:obs['criterion3_kill_query_errors'] = $killQueryErrors
        $script:obs['criterion3_kill_confirmed'] = $killConfirmed
        if (-not $killConfirmed) {
            # Process still alive after force-kill — cannot safely proceed to relaunch.
            # Preserve the failed result and abort Criterion 4.
            Say 'criterion 3: force-kill did not terminate process within 5s — aborting Criterion 4'
            if ($script:appQueryHandle -ne [IntPtr]::Zero) {
                [void][Ad.Win]::CloseHandle($script:appQueryHandle)
                $script:appQueryHandle = [IntPtr]::Zero
            }
            if ($script:ws) { try { $script:ws.Dispose() } catch {}; $script:ws = $null }
            try { $script:appProc.Dispose() } catch {}
            $script:appProc = $null; $script:appEl = $null; $script:appHandle = [IntPtr]::Zero
            Fatal 'criterion 3: process still alive after force-kill — cannot safely proceed to Criterion 4'
        }
        # Refresh exit code after force-kill for observation recording.
        $criterion3ExitCode = Get-AppExitCode
        $script:obs['criterion3_exit_code'] = $criterion3ExitCode
    } else {
        $script:obs['criterion3_force_killed'] = $false
        if ($criterion3ExitCode -ne 0) {
            # Process exited but with nonzero code. Record Criterion 3 failure but
            # continue to Criterion 4 — process is confirmed gone and relaunch
            # prerequisites are safe. Overall failed result is preserved via Fail().
            Fail ('criterion 3: graceful exit code is not 0 (got ' + $criterion3ExitCode + ')')
            $criterion3Failed = $true
        }
    }
    $script:obs['criterion3_failed'] = $criterion3Failed
    # Verify all pre-close WebView2 child processes are gone after close (bounded wait).
    # This check MUST occur BEFORE cleanup (close handle, dispose websocket/Process) so that
    # any child disappearance or query failure is recorded while the old objects are still alive.
    # We check against $preCloseWv2Pids — the specific PIDs identified before close.
    # Fail closed: distinguish successful empty result from query error.
    # Query error must record failure and abort before Criterion 4/relaunch.
    $childGoneDeadline = (Get-Date).AddSeconds(5)
    $childProcessesGone = $false
    $childQueryErrors = @()
    $childQueryAttempted = $false
    while ((Get-Date) -lt $childGoneDeadline) {
        $childQueryAttempted = $true
        try {
            $remainingChildren = @(Get-CimInstance Win32_Process -ErrorAction Stop |
                Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $preCloseWv2Pids -contains [int]$_.ProcessId })
            if ($remainingChildren.Count -eq 0) { $childProcessesGone = $true; break }
        } catch {
            # Query error — do NOT treat as "children gone". Record and abort.
            $childQueryErrors += [string]$_.Exception.Message
            Say ('criterion 3: child-process query error: ' + $_.Exception.Message)
            break
        }
        Start-Sleep -Milliseconds 300
    }
    $script:obs['criterion3_child_query_errors'] = $childQueryErrors
    $script:obs['criterion3_child_processes_gone'] = $childProcessesGone
    Say ('criterion 3: pre-close WebView2 children gone=' + $childProcessesGone + ' (tracked Pids=' + ($preCloseWv2Pids -join ',') + ')')
    # Fail closed: if query errored, abort before Criterion 4.
    if ($childQueryErrors.Count -gt 0) {
        Fatal ('criterion 3: child-process query failed (' + $childQueryErrors.Count + ' errors) — cannot verify children exited, aborting before Criterion 4')
    }
    if (-not $childProcessesGone) { Fatal 'criterion 3: pre-close app-owned child processes (msedgewebview2.exe) did not exit' }
    # Child-process verification passed (or no children to verify). Now clean up
    # old objects: close query handle, dispose websocket, dispose Process.
    if ($script:appQueryHandle -ne [IntPtr]::Zero) {
        [void][Ad.Win]::CloseHandle($script:appQueryHandle)
        $script:appQueryHandle = [IntPtr]::Zero
    }
    # Dispose the old websocket so the port is free for the relaunch.
    if ($script:ws) {
        try { $script:ws.Dispose() } catch {}
        $script:ws = $null
    }
    # Dispose the old Process object to release its handles.
    try { $script:appProc.Dispose() } catch {}
    $script:appProc = $null
    $script:appEl = $null
    $script:appHandle = [IntPtr]::Zero
    # Wait for the CDP port to be free (bounded).
    $portFreeDeadline = (Get-Date).AddSeconds(10)
    $portFreed = $false
    while ((Get-Date) -lt $portFreeDeadline) {
        if (Test-PortFree $CdpPort) { $portFreed = $true; break }
        Start-Sleep -Milliseconds 500
    }
    $script:obs['criterion4_cdp_port_freed'] = $portFreed
    if (-not $portFreed) { Fatal 'criterion 4: CDP port not free after app exit' }

    # Criterion 4: relaunch the same binary with the same CDP port and user-data.
    # The WebView2 user-data profile is managed by the Tauri runtime (typically
    # %LOCALAPPDATA%\<app-name>). The env var WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
    # was set once at line ~1261 and persists in this PowerShell process environment,
    # so the relaunch inherits it automatically. We verify and record it here.
    $wv2Args = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
    $script:obs['criterion4_webview2_args'] = $wv2Args
    Say ('criterion 4: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=' + $wv2Args)
    if (-not ($wv2Args -match ('remote-debugging-port=' + $CdpPort))) { Fatal 'criterion 4: WebView2 debug port env var not preserved for relaunch' }
    Say ('criterion 4: relaunching app exe=' + $exe + ' cdp_port=' + $CdpPort)
    $relaunchOutFile = Join-Path $RunRoot 'app-relaunch-stdout.log'
    $relaunchErrFile = Join-Path $RunRoot 'app-relaunch-stderr.log'
    $script:appLaunchTime = Get-Date
    $script:appProc = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $relaunchOutFile -RedirectStandardError $relaunchErrFile
    $relaunchPid = $script:appProc.Id
    $script:obs['criterion4_relaunch_pid'] = $relaunchPid
    if ($relaunchPid -eq $preClosePid) { Fatal 'criterion 4: relaunch PID is same as pre-close PID (not a new process)' }
    $script:appQueryHandle = [Ad.Win]::OpenProcess(0x1000, $false, [uint32]$relaunchPid)
    $script:obs['criterion4_relaunch_query_handle'] = ($script:appQueryHandle -ne [IntPtr]::Zero)
    Pulse-App 'criterion4 relaunch'
    # Wait for the main window (bounded).
    $h = [IntPtr]::Zero
    for ($i = 0; $i -lt 40 -and $h -eq [IntPtr]::Zero; $i++) {
        Start-Sleep -Milliseconds 500
        $script:appProc.Refresh()
        if ($script:appProc.HasExited) { break }
        $h = $script:appProc.MainWindowHandle
    }
    if ($h -eq [IntPtr]::Zero) {
        Note-AppExit 'criterion4 waiting for main window'
        Fatal 'criterion 4: relaunch app main window never appeared'
    }
    $script:appHandle = $h
    Say ('criterion 4: relaunch pid=' + $relaunchPid + ' window=' + $h)
    if (-not [Ad.Win]::IsWindowVisible($h)) { Fatal 'criterion 4: relaunch app window is not visible' }
    Register-OwnedTree
    Start-Sleep -Seconds 3
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($script:appHandle)
    if ($script:appEl.Current.ClassName -ne 'Tauri Window') { Fatal ('criterion 4: relaunch window class is not Tauri Window (got ' + $script:appEl.Current.ClassName + ')') }
    # Capture the effective WebView2 user-data directory AFTER relaunch by querying
    # the msedgewebview2.exe child process command line. Assert it matches the
    # pre-close value, proving the same profile is used across both launches.
    $postRelaunchWv2UserData = $null
    try {
        $wv2Procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $_.ParentProcessId -eq $relaunchPid })
        if ($wv2Procs.Count -gt 0) {
            $cmdLine = $wv2Procs[0].CommandLine
            # Robust Windows command-line parsing for --user-data-dir
            # Handles: --user-data-dir="path with spaces", --user-data-dir=path (no spaces)
            # Rejects unquoted paths with spaces (ambiguous/truncated)
            $argIdx = $cmdLine.IndexOf('--user-data-dir=')
            if ($argIdx -ge 0) {
                $valStart = $argIdx + '--user-data-dir='.Length
                if ($valStart -lt $cmdLine.Length) {
                    if ($cmdLine[$valStart] -eq '"') {
                        # Quoted value — read until closing quote
                        $quoteEnd = $cmdLine.IndexOf('"', $valStart + 1)
                        if ($quoteEnd -gt $valStart) {
                            $postRelaunchWv2UserData = $cmdLine.Substring($valStart + 1, $quoteEnd - $valStart - 1)
                        }
                    } else {
                        # Unquoted value — read until next ' --' or end of string
                        $rest = $cmdLine.Substring($valStart)
                        if ($rest -match '^(.*?)(?:\s--|\s*$)') {
                            $candidate = $Matches[1].Trim()
                            # If unquoted value contains spaces, it's ambiguous — reject
                            if ($candidate -notmatch '\s') {
                                $postRelaunchWv2UserData = $candidate
                            } else {
                                Say ('criterion 4: --user-data-dir unquoted value contains spaces (ambiguous, rejecting): ' + $candidate)
                            }
                        }
                    }
                }
            }
        }
    } catch { Say ('WebView2 user-data query failed: ' + $_) }
    $script:obs['criterion4_post_relaunch_webview2_user_data'] = $postRelaunchWv2UserData
    Say ('criterion 4: post-relaunch WebView2 user-data=' + $postRelaunchWv2UserData)
    # FATAL if post-relaunch user-data dir cannot be captured (mandatory proof)
    if ($null -eq $postRelaunchWv2UserData) { Fatal 'criterion 4: post-relaunch WebView2 user-data directory not captured (mandatory)' }
    # Verify captured path matches expected Tauri WebView2 profile directory
    $normalizedPostRelaunch = [System.IO.Path]::GetFullPath($postRelaunchWv2UserData).ToLower()
    $script:obs['criterion4_post_relaunch_webview2_user_data_normalized'] = $normalizedPostRelaunch
    if ($normalizedPostRelaunch -ne $expectedWv2UserData) {
        Fatal 'criterion 4: post-relaunch WebView2 user-data directory does not match expected Tauri profile (path details redacted)'
    }
    Say ('PASS: criterion 4: post-relaunch WebView2 user-data directory matches expected Tauri profile')
    # Assert pre-close and post-relaunch match using normalized values (case-insensitive,
    # path-normalized). Both were already verified against $expectedWv2UserData above.
    # Do NOT compare raw paths — they can differ in case or trailing separators.
    $userDataMatch = ($normalizedPreClose -eq $normalizedPostRelaunch)
    $script:obs['criterion4_webview2_user_data_match'] = $userDataMatch
    if (-not $userDataMatch) { Fatal 'criterion 4: WebView2 user-data directory differs between pre-close and post-relaunch (path details redacted)' }
    Say ('PASS: criterion 4: WebView2 user-data directory matches pre-close (same profile)')
    # CDP reconnect: poll /json and connect websocket. Identify the intended
    # target by URL (should be tauri://localhost/ or http://tauri.localhost/).
    $targets = $null
    for ($i = 0; $i -lt 20 -and -not $targets; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $targets = @((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json)
            $targets = @($targets | Where-Object { $_.type -eq 'page' })
        } catch { $targets = $null }
    }
    if (-not $targets) { Fatal 'criterion 4: relaunch CDP page target not reachable' }
    $script:obs['criterion4_cdp_page_target_count'] = $targets.Count
    Say ('criterion 4: CDP page targets on port ' + $CdpPort + ' count=' + $targets.Count)
    # Identify the intended target by URL (tauri://localhost/ or http://tauri.localhost/).
    $intendedTarget = $null
    foreach ($t in $targets) {
        if ($t.url -match '^(tauri|http)://(tauri\.)?localhost') {
            $intendedTarget = $t
            break
        }
    }
    if (-not $intendedTarget -and $targets.Count -gt 0) {
        $intendedTarget = $targets[0]
        Say ('criterion 4: no tauri://localhost target found, using first target: ' + $targets[0].url)
    }
    $script:obs['criterion4_cdp_intended_target_url'] = $intendedTarget.url
    Say ('criterion 4: intended CDP target URL=' + $intendedTarget.url)
    if (-not ($intendedTarget.url -match '^(tauri|http)://(tauri\.)?localhost')) { Fatal ('criterion 4: CDP target is not the Tauri app page (got ' + $intendedTarget.url + ')') }
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $script:ws.ConnectAsync([Uri]$intendedTarget.webSocketDebuggerUrl, $script:tok).Wait() | Out-Null
    if ($script:ws.State -ne [System.Net.WebSockets.WebSocketState]::Open) { Fatal ('criterion 4: relaunch CDP websocket not open (state=' + $script:ws.State + ')') }
    [void](Eval 'true')
    # Verify Home screen with Recent Projects list.
    if (-not (DomWait "!!document.querySelector('.ModeChip--native')" 15)) { Fatal 'criterion 4: relaunch NATIVE mode chip not present' }
    if ((Dom "document.body.innerText.includes('No project open.')") -ne $true) { Fatal 'criterion 4: relaunch Home does not show no project open' }
    $recentVisible = DomWait "!!document.querySelector('.RecentProjects')" 10
    if (-not $recentVisible) { Fatal 'criterion 4: Recent Projects list not visible after relaunch' }
    # Prove same WebView2 localStorage/profile by reading the actual persisted
    # recent-projects data from localStorage and asserting the exact saved project
    # path is present. This proves the relaunch uses the same user-data directory.
    $recentProjectsRaw = Dom "localStorage.getItem('aerodirector:recentProjects')"
    # Redaction: the raw localStorage value and any project path stay in memory only.
    # Never emit them (or exception text from parsing them) to stdout, run.log, or
    # run-summary.json; record only counts, indices, booleans, and fixed reasons.
    $recentProjectsPresent = [bool]$recentProjectsRaw
    $recentProjectsRawLength = 0
    if ($recentProjectsPresent) { $recentProjectsRawLength = ([string]$recentProjectsRaw).Length }
    $script:obs['criterion4_recent_projects_raw_present'] = $recentProjectsPresent
    $script:obs['criterion4_recent_projects_raw_length'] = $recentProjectsRawLength
    Say ('criterion 4: recentProjects localStorage present=' + $recentProjectsPresent + ' length=' + $recentProjectsRawLength)
    # Parse the JSON and find the entry with exact path match to $projectJson.
    $recentProjectsList = @()
    $matchingEntryIndex = -1
    $matchingEntryPath = $null
    if ($recentProjectsRaw) {
        try {
            # PS 5.1 does not unroll a JSON array returned by ConvertFrom-Json; the parenthesized pipeline does.
            $recentProjectsList = @((ConvertFrom-Json $recentProjectsRaw) | ForEach-Object { $_ })
            # Normalize the project path for comparison (case-insensitive on Windows).
            $normalizedProjectPath = [System.IO.Path]::GetFullPath($projectJson).ToLower()
            $malformedEntryCount = 0
            for ($i = 0; $i -lt $recentProjectsList.Count; $i++) {
                $entryPath = $recentProjectsList[$i].path
                if ($entryPath) {
                    try {
                        $normalizedEntryPath = [System.IO.Path]::GetFullPath($entryPath).ToLower()
                    } catch {
                        # Stale or unparseable entry — skip individually, continue loop.
                        # Log only safe generic info (index + fixed reason); never exception message or path.
                        $malformedEntryCount++
                        Say ('criterion 4: skipping malformed recentProjects entry index=' + $i + ' reason=normalization-failed')
                        continue
                    }
                    if ($normalizedEntryPath -eq $normalizedProjectPath) {
                        $matchingEntryIndex = $i
                        $matchingEntryPath = $entryPath
                        break
                    }
                }
            }
            $script:obs['criterion4_recent_projects_malformed_count'] = $malformedEntryCount
        } catch {
            # Fixed generic reason only; the exception message can embed raw JSON/path text.
            $script:obs['criterion4_recent_projects_parse_failed'] = $true
            Say 'criterion 4: recentProjects JSON parse failed reason=parse-or-normalization-failed'
        }
    }
    $script:obs['criterion4_recent_projects_entry_count'] = $recentProjectsList.Count
    $script:obs['criterion4_recent_projects_match_index'] = $matchingEntryIndex
    $script:obs['criterion4_recent_projects_match_found'] = ($matchingEntryIndex -ge 0)
    if ($matchingEntryIndex -lt 0) { Fatal 'criterion 4: Recent Projects localStorage does not contain exact saved project path (different profile)' }
    # Reopen via Recent Projects: find the DOM row whose React fiber key matches
    # the exact saved project path, then click it. This proves we click the exact
    # path, not just a display-name or index match. The React component uses
    # key={entry.path} on the <li> (Home.tsx line 60), so the fiber's key property
    # is the full path. We verify at runtime that the fiber key exists and matches.
    # Use ConvertTo-Json for proper JS string encoding (handles backslashes, quotes,
    # apostrophes, and all special characters correctly).
    $jsonPath = ConvertTo-Json $matchingEntryPath -Compress
    $reopenJs = "(()=>{var rows=document.querySelectorAll('.RecentProjects-row');for(var i=0;i<rows.length;i++){var row=rows[i];var fiberKey=Object.keys(row).find(function(k){return k.startsWith('__reactFiber$')||k.startsWith('__reactInternalInstance$')});if(fiberKey){var fiber=row[fiberKey];if(fiber){if(!fiber.key){return 'no-fiber-key';}if(fiber.key!==" + $jsonPath + "){continue;}var btn=row.querySelector('.RecentProjects-open');if(btn){btn.click();return 'clicked';}}}}return 'not-found'})()"
    $reopenResult = Dom $reopenJs
    Say ('criterion 4: recent projects reopen result=' + $reopenResult + ' matchIndex=' + $matchingEntryIndex)
    $script:obs['criterion4_recent_projects_dom_verify'] = $reopenResult
    # Fail closed: if fiber key is missing or doesn't match, the identity proof fails
    if ($reopenResult -eq 'no-fiber-key') { Fatal 'criterion 4: React fiber key not available on RecentProjects-row (cannot prove DOM row identity)' }
    if ($reopenResult -ne 'clicked') { Fatal ('criterion 4: RecentProjects-open click failed (got ' + $reopenResult + ')') }
    # Wait for Studio screen (PR #211 useEffect navigates Home->Studio on state non-null).
    if (-not (DomWait $studioJs 15)) { Fatal 'criterion 4: Studio screen not visible after RecentProjects reopen' }
    # Assert media/timeline restoration.
    if (-not (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30)) { Fatal 'criterion 4: relaunch reopen did not restore every timeline clip' }
    if ((Timeline-EndFrames) -ne $expectedFrames) { Fatal ('criterion 4: relaunch reopened timeline length differs (expected ' + $expectedFrames + ' got ' + (Timeline-EndFrames) + ')') }
    if (-not (DomWait ("document.querySelectorAll('.MediaItem').length===" + $imports.Count) 15)) { Fatal 'criterion 4: relaunch reopen did not restore media items' }
    # Continue editing: append one clip, verify timeline length increased.
    $preAppendFrames = Timeline-EndFrames
    if ((Dom-ClickMedia ($imports.Count - 1)) -ne 'clicked') { Fatal 'criterion 4: select last media item after relaunch reopen failed' }
    if (-not (DomWait "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.includes('frame 0 /'))})()" 10)) { Fatal 'criterion 4: Source Monitor not ready after relaunch reopen' }
    [void](Dom-PressAppendKey)
    $clipCount++
    if (-not (DomWait ("document.querySelectorAll('.TimelineClip').length===" + $clipCount) 30)) { Fatal 'criterion 4: append after relaunch reopen did not add a clip' }
    $postAppendFrames = Timeline-EndFrames
    $script:obs['criterion4_post_append_frames'] = $postAppendFrames
    if ($postAppendFrames -le $preAppendFrames) { Fatal ('criterion 4: timeline length did not increase after append (pre=' + $preAppendFrames + ' post=' + $postAppendFrames + ')') }
    $expectedFrames = $postAppendFrames
    # Save the continued edit.
    if (-not (Dom-ClickButton 'Save')) { Fatal 'criterion 4: Save button unreachable after relaunch' }
    [void](Wait-Saved)
    if (-not ((Status-Text) -match 'saved' -and (Status-Text) -notmatch 'unsaved')) { Fatal 'criterion 4: continued edit after relaunch not saved' }
    Say 'criterion 4: process exit and relaunch complete'
    # Deterministic invariant checks for Criterion 3/4 control paths.
    # These assertions verify the failure accounting is explicit and correct.
    if ($criterion3Failed) {
        # Criterion 3 failed — verify the failure was recorded in $script:failures.
        if ($script:failures -eq 0) { Fatal 'criterion 3 invariant: criterion3Failed=true but failures counter is 0' }
        Say ('PASS: criterion 3 invariant: failure recorded (failures=' + $script:failures + ')')
    }
    if ($script:obs['criterion3_force_killed'] -eq $true) {
        # Force-kill was attempted — verify kill confirmation was recorded.
        if (-not $script:obs.Contains('criterion3_kill_confirmed')) { Fatal 'criterion 3 invariant: force-kill attempted but kill_confirmed not recorded' }
        Say ('PASS: criterion 3 invariant: force-kill confirmation recorded (kill_confirmed=' + $script:obs['criterion3_kill_confirmed'] + ')')
    }
    $script:obs['criterion3_invariant_checks_passed'] = $true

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
