# Native Windows B acceptance for the real Tauri AeroDirector shell: groups 1-5.
# Real-footage One Tap creates an editable timeline; submission gates; clip
# protection with its visible lock; whole-clip pins and per-row unpin; and the
# authoritative pin frame grid after reopen.
# It drives the actual user UI: UI Automation presses app buttons and the native
# Win32 file dialogs; the WebView2 CDP endpoint reads the live DOM and dispatches
# the events the app itself listens for. It never calls backend commands, never
# mutates state outside a user action, and never takes screenshots.
# Plumbing is a trimmed copy of the reviewed scripts/native-ui-smoke.ps1 (A0)
# because that file is frozen accepted evidence and must not be edited or
# re-executed; see docs/native-ui-b-acceptance.md. Windows PowerShell 5.1, ASCII.
[CmdletBinding()]
param(
    # Real read-only source footage (one or more files). REQUIRED: group 1 is a
    # real candidate success, so a no-candidate run must not be able to produce a
    # pass ledger at all. Names stay out of every log (source-1, source-2, ...).
    [string[]]$SourcePath = @(),
    # Optional prebuilt aerodirector.exe; skips the build phase (validated).
    [string]$ExePath = '',
    # WebView2 CDP port for this run; unique per worker, because Cleanup stops
    # only processes carrying this port. This task's own port (9331/9347/9359
    # belong to the A0 history and 9360 to the predecessor session): re-verify
    # it free with Test-PortFree immediately before any launch.
    [int]$CdpPort = 9365,
    # Cargo target dir override (defaults to <repo>\target-windows, unique to
    # this worktree; never shared with another task).
    [string]$TargetDir = '',
    # Parent for the unique per-run directory (projects and fixtures live there).
    # REQUIRED, with no default on purpose: a baked-in default silently points a
    # new worker at some earlier task's evidence tree, which is how this
    # harness's own default came to name a different task's directory.
    [string]$RunBase = '',
    # Explicit run directory (overrides -RunBase). Must not already hold files.
    [string]$RunRoot = '',
    # One Tap target in whole seconds. 0 = derive from the imported footage so
    # the plan stays well inside what the media can actually supply.
    [int]$TargetSeconds = 0,
    # Sequence rate of the real-footage project. 'auto' adopts the rate the UI
    # reports for the imported footage, because a mismatched pair can leave the
    # planner with zero candidates (the lattice step exceeds the 8 s ceiling).
    [string]$ProjectRate = 'auto',
    # Sequence rate of the disposable grid project (group 5). Must differ from
    # the hardcoded manual fallback, or the grid claim cannot be falsified.
    [string]$GridRate = '48/1',
    # Fixture for the grid project: synthetic source frames and their rate. A
    # native 48/1 lavfi clip has one source frame per sequence frame, so any
    # frame count lands exactly on the 48/1 grid with zero planner dependency
    # (source multiples per the 2026-10-09 validation corrections: 48->1,
    # 30->5, 25->25, 50->25, 29.97->625, 59.94->1250). The clip length is
    # deliberately not a whole multiple of the 23543520-flick fallback either,
    # so the pin label frames/flicks form can distinguish true grid from the
    # fallback and from the single-clip gcd.
    [int]$GridFrames = 240,
    [string]$GridSourceRate = '48/1',
    [int]$ImportTimeoutSec = 900,
    # Bound on waiting for the media bin to report a non-zero frame count before
    # the harness derives a target duration from it. Reading too early is what
    # can make available_source_seconds 0 while the same screen already showed
    # a real frame count.
    [int]$MediaMetaWaitSec = 120,
    # Attempts to read a parsable timeline snapshot before the read is reported
    # as its own failure. An empty CDP read must never silently become clips=0.
    [int]$TimelineReadAttempts = 3,
    # Hard ceiling for one generation wait. It is a ceiling, not the expected
    # duration: the two fail-fast bounds below normally end the wait long
    # before it, so a job that never started can no longer burn 30 min of an
    # exclusive GUI lease the way run 3 did.
    [int]$GenerationTimeoutSec = 1800,
    # Fail fast when the job never goes in flight (no Submitting/Queued/Running
    # ever observed). 0 disables this bound.
    [int]$NoJobFailFastSec = 120,
    # Fail fast when an in-flight job stops changing state or progress AND the
    # app process burns no cpu for this long. 0 disables this bound.
    [int]$StallFailFastSec = 300,
    # Expected sha256 of THIS harness file, taken from the committed blob before
    # launch. When supplied, the run refuses to start unless the on-disk bytes
    # match, so the ledger is attributable to a specific commit. Run 3 had no
    # such pin and its result is attributable to no commit at all.
    [string]$ExpectScriptSha256 = '',
    # Expected repo head (full or unambiguous prefix). Refuses to start on drift.
    [string]$ExpectRepoHead = '',
    # Delete run fixtures and projects after the run (logs kept).
    [switch]$CleanRunDir
)

$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace AdB -Name Win -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l, uint flags, uint ms, out System.IntPtr res);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.IntPtr w, System.Text.StringBuilder l, uint flags, uint ms, out System.IntPtr res);
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool IsWindowVisible(System.IntPtr h);
// PowerShell 5.1 loses ExitCode from a Start-Process -PassThru object once the
// target is gone, so the run keeps its own query handle from launch.
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
public static extern System.IntPtr OpenProcess(uint access, bool inherit, uint pid);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
public static extern bool GetExitCodeProcess(System.IntPtr h, out uint code);
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
public static extern bool CloseHandle(System.IntPtr h);
// Every window message is bounded (3 s, abort-if-hung).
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

# The 13 sequence rates the product offers in the New Project modal
# (NewProjectModal.tsx FRAME_RATES). Used only to decide whether an observed
# footage rate can be matched by a real user choice.
$supportedRates = @('24000/1001', '24/1', '25/1', '30000/1001', '30/1', '48/1', '50/1',
    '60000/1001', '60/1', '100/1', '120000/1001', '120/1', '240/1')
# The grid Timeline.tsx hardcodes for its manual path. Group 5 is only
# falsifiable at a rate whose frame differs from this value.
$fallbackFlicks = [int64]23543520

$repo = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $RunRoot -and -not $RunBase) {
    Write-Host 'RESULT: aborted - pass -RunBase (this task''s own evidence root) or an explicit -RunRoot; there is no default so a run can never be written into another task''s tree'
    exit 2
}
if (-not $RunRoot) { $RunRoot = Join-Path $RunBase ("run-$stamp-$PID") }
# Unique, empty, owned. Writing into an already-populated directory would mix
# two runs' evidence and make neither attributable, so refuse before any work.
if (Test-Path -LiteralPath $RunRoot) {
    $existing = @(Get-ChildItem -LiteralPath $RunRoot -Force -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) {
        Write-Host ('RESULT: aborted - run root already exists and holds ' + $existing.Count + ' entr(ies); refusing to overwrite another run''s evidence')
        exit 2
    }
}
# `-File` passes one string; allow a ';'-separated list.
$SourcePath = @($SourcePath | ForEach-Object { $_ -split ';' } | Where-Object { $_ })
if ($SourcePath.Count -eq 0) {
    Write-Host 'RESULT: aborted - this harness proves real-footage acceptance only, so -SourcePath is required'
    exit 2
}
if ($RunRoot -match ' ' -or $RunBase -match ' ' -or $ExePath -match ' ' -or $TargetDir -match ' ' -or $repo -match ' ') {
    Write-Host 'RESULT: aborted - paths with spaces are not supported by this harness'
    exit 2
}
$runProject = Join-Path $RunRoot 'project'
$runFixture = Join-Path $RunRoot 'fixture'
$script:logPath = Join-Path $RunRoot 'run.log'
$script:summaryPath = Join-Path $RunRoot 'run-summary.json'
$script:livenessPath = Join-Path $RunRoot 'app-liveness.log'
$script:failures = 0
$script:hadError = $false
$script:cases = @()
$script:obs = [ordered]@{}
$script:appProc = $null
$script:appQueryHandle = [IntPtr]::Zero
$script:appEl = $null
$script:appHandle = [IntPtr]::Zero
$script:appOutFile = ''
$script:appErrFile = ''
$script:appLaunchTime = $null
$script:appExitRecorded = $false
$script:appLastAliveAt = ''
$script:ownedPids = @()
$script:ws = $null
$script:tok = [System.Threading.CancellationToken]::None
$script:cdpMid = 0
$script:flicksPerSecond = [int64]705600000

function Say($m) {
    $line = [string]$m
    Write-Host $line
    if ($script:logPath) { Add-Content -LiteralPath $script:logPath -Value $line -Encoding UTF8 }
}
function Assert($cond, $name) {
    if ($cond) { Say ('PASS: ' + $name) } else { $script:failures++; Say ('FAIL: ' + $name) }
    return [bool]$cond
}
function Fatal($msg) {
    # Never let "element missing" be the only story: once the application is
    # gone every UI observation fails the same way.
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ('fatal: ' + $msg) }
    Fail-Fatal ('FATAL: ' + $msg)
    throw $msg
}
function Fail-Fatal($msg) { $script:failures++; Say $msg }
# One ledger row per case, so run-summary.json carries PASS / FAIL / SKIP /
# BLOCK per case instead of leaving a reader to count log lines.
function Check($group, $name, $cond, $detail = '') {
    $ok = [bool]$cond
    $st = 'PASS'
    if (-not $ok) { $st = 'FAIL'; $script:failures++ }
    Say ($st + ' [' + $group + '] ' + $name + $(if ($detail) { ' | ' + $detail } else { '' }))
    $script:cases += [pscustomobject]@{ group = $group; case = $name; status = $st; detail = $detail }
    return $ok
}
function Skip($group, $name, $why) {
    Say ('SKIP [' + $group + '] ' + $name + ' | ' + $why)
    $script:cases += [pscustomobject]@{ group = $group; case = $name; status = 'SKIP'; detail = $why }
}
function Block($group, $name, $why) {
    Say ('BLOCK [' + $group + '] ' + $name + ' | ' + $why)
    $script:cases += [pscustomobject]@{ group = $group; case = $name; status = 'BLOCK'; detail = $why }
}

# --- Application liveness (from the reviewed A0 run) -----------------------

function App-Alive {
    if (-not $script:appProc) { return $true }
    $script:appProc.Refresh()
    return (-not $script:appProc.HasExited)
}
function Get-AppExitCode {
    if ($script:appQueryHandle -eq [IntPtr]::Zero) { return $null }
    $c = [uint32]0
    if (-not [AdB.Win]::GetExitCodeProcess($script:appQueryHandle, [ref]$c)) { return $null }
    if ($c -eq 259) { return $null }
    return [int64]$c
}
function Get-AppOutputStats {
    # Sizes and a panic flag only; the captured streams stay in the private run
    # directory because they can echo the project path.
    $r = @{ stdout_bytes = 0; stderr_bytes = 0; stderr_mentions_panic = $false }
    foreach ($p in @(@('stdout', $script:appOutFile), @('stderr', $script:appErrFile))) {
        if (-not $p[1] -or -not (Test-Path -LiteralPath $p[1])) { continue }
        $it = Get-Item -LiteralPath $p[1]
        $r[$p[0] + '_bytes'] = [int]$it.Length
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
    $code = Get-AppExitCode
    $lived = -1
    try { $lived = [int](((Get-Date) - $script:appLaunchTime).TotalSeconds) } catch {}
    $script:obs['app_exit_stage'] = $stage
    $script:obs['app_exit_code'] = $code
    $script:obs['app_lived_seconds'] = $lived
    $script:obs['app_last_alive_at'] = $script:appLastAliveAt
    Say ('app exited during ' + $stage + ' (code=' + $code + ', lived ' + $lived + 's, last certainly alive ' + $script:appLastAliveAt + ')')
}
function Pulse-App([string]$note) {
    if (-not $script:livenessPath) { return }
    $ex = 'n/a'
    if ($script:appProc) {
        $script:appProc.Refresh()
        try { $ex = [string]$script:appProc.HasExited } catch { $ex = 'unknown' }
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
    $v = $null
    try { $v = Eval '1 + 1' } catch { $v = $null }
    if ($v -eq 2) { return $true }
    if (-not (App-Alive)) { Note-AppExit ('ui responsiveness after ' + $stage); return $false }
    Fail-Fatal ('UI did not respond after ' + $stage)
    return $false
}
function Stage([string]$name) {
    [void](Guard-AppAlive $name)
    Pulse-App ('stage: ' + $name)
    Say ('--- stage: ' + $name)
}
function Register-OwnedTree {
    # Only the app this run launched and its own descendants may be stopped.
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
    # External tools run through cmd.exe with full redirection so cargo and pnpm
    # stderr never trip PowerShell error handling. Paths carry no spaces.
    $full = $commandLine + ' > ' + $logFile + ' 2>&1'
    cmd.exe /d /c $full | Out-Null
    return $LASTEXITCODE
}

# --- Exact time helpers (integer only, never float) ------------------------

function Gcd64([int64]$a, [int64]$b) {
    $x = [math]::Abs($a); $y = [math]::Abs($b)
    while ($y -ne 0) { $t = $x % $y; $x = $y; $y = $t }
    return [int64]$x
}
function FloorDiv([int64]$n, [int64]$d) {
    # Exact: subtract the remainder first so the quotient is representable.
    $r = $n % $d
    return [int64](($n - $r) / $d)
}
function Grid-Flicks([string]$rate) {
    # Exact flicks per frame for "num/den"; -1 when the rate has no integer
    # flick grid. Mirrors the product rule without floating point.
    $parts = $rate.Split('/')
    if ($parts.Count -ne 2) { return -1 }
    $num = [int64]$parts[0]
    $den = [int64]$parts[1]
    if ($num -le 0 -or $den -le 0) { return -1 }
    $n = $script:flicksPerSecond * $den
    if ($n % $num -ne 0) { return -1 }
    return [int64]($n / $num)
}
function Rate-Lattice([int64]$srcNum, [int64]$srcDen, [int64]$seqNum, [int64]$seqDen) {
    # The planner keeps a candidate only when its window is at least one lattice
    # step: M = b / gcd(a, b) source frames, a = srcDen * seqNum,
    # b = srcNum * seqDen (aero-planner). Returns M.
    $a = $srcDen * $seqNum
    $b = $srcNum * $seqDen
    $g = Gcd64 $a $b
    if ($g -le 0) { return -1 }
    return [int64]($b / $g)
}

# --- UI Automation (real button presses) ----------------------------------

function Uia-Cond($prop, $val) {
    return New-Object System.Windows.Automation.PropertyCondition($prop, $val)
}
function Uia-WebRoot {
    # Scope lookups to the WebView2 document so same-named title-bar caption
    # buttons are never pressed.
    $doc = $script:appEl.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Document)))
    if ($doc) { return $doc }
    return $script:appEl
}
function Uia-ByName($root, $name) {
    $and = New-Object System.Windows.Automation.AndCondition(
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::NameProperty) $name),
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Button)))
    return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
}
function Uia-Invoke($root, $name, [int]$timeoutSec = 20) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $last = 'not found'
    while ((Get-Date) -lt $deadline) {
        $e = Uia-ByName (Uia-WebRoot) $name
        if ($e) {
            if ($e.Current.IsEnabled) {
                try {
                    $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                    Say ('uia invoke: ' + $name)
                    return $true
                } catch { $last = [string]$_ }
            } else { $last = 'disabled' }
        }
        Start-Sleep -Milliseconds 400
    }
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ("uia invoke '" + $name + "'") }
    Fail-Fatal ("UIA invoke failed: '" + $name + "' (" + $last + ')')
    return $false
}

# --- Native file dialogs (control ids, locale independent) ----------------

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
    # The Win32 common dialog is hosted in the app window subtree; a nested OS
    # message box is a separate #32770.
    foreach ($w in (Dlg-All)) { if (-not (Dlg-IsMessageBox $w)) { return $w } }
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
    return @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Button')) |
        Where-Object { $_.Current.AutomationId -match '^\d+$' -or $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button })
}
function Dlg-Press($el) {
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
    $h = [IntPtr]$el.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    [void][AdB.Win]::Msg($h, 0x00F5, 0, 0)
    return $true
}
function Dlg-Button($dlg, $regex) {
    # IDOK=1 and IDCANCEL=2 keep their AutomationIds in every locale; the
    # caption regex is only the fallback.
    $id = ''
    if ($regex -match 'Zru|Cancel') { $id = '2' } elseif ($regex -match 'Ulo|Save|Otvor|Open') { $id = '1' }
    $all = Dlg-Buttons $dlg
    if ($id) { foreach ($b in $all) { if ($b.Current.AutomationId -eq $id -and $b.Current.IsEnabled) { return $b } } }
    foreach ($b in $all) { if ($b.Current.Name -match $regex) { return $b } }
    return $null
}
function Dlg-InvokeButton($dlg, $regex) {
    $b = Dlg-Button $dlg $regex
    if (-not $b) { Fail-Fatal ('dialog button not found: ' + $regex); return $false }
    try {
        if (-not (Dlg-Press $b)) { Fail-Fatal ('dialog button has no handle: ' + $regex); return $false }
        Say ('dialog button pressed: id=' + $b.Current.AutomationId)
        return $true
    } catch { Fail-Fatal ('dialog button invoke failed: ' + $regex); return $false }
}
function Dlg-FileEdit($dlg) {
    # The filename field is the Edit with AutomationId 1001 (Save) or 1148
    # (Open). In this Windows build it is a Pane without ValuePattern, so it is
    # driven through its HWND. Column panes and the search box are never used.
    foreach ($fid in @('1001', '1148')) {
        $and = New-Object System.Windows.Automation.AndCondition(
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) $fid),
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Edit'))
        $hit = $dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
        if ($hit) { return $hit }
    }
    foreach ($e in @($dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (Uia-Cond ([System.Windows.Automation.AutomationElement]::ControlTypeProperty) ([System.Windows.Automation.ControlType]::Edit))))) {
        if ($e.Current.AutomationId -match 'Search|^System\.') { continue }
        $p = $null
        if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p) -and -not $p.Current.IsReadOnly) { return $e }
    }
    return $null
}
function Dlg-ReadEdit($edit) {
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return [string]$p.Current.Value }
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return '' }
    return [AdB.Win]::GetText($h)
}
function Dlg-SetEdit($edit, $path) {
    # Real keyboard input into the focused filename control (select all, delete,
    # then one WM_CHAR per character): no focus race, no SendKeys, and paths
    # with spaces survive because nothing is re-split.
    $leaf = Split-Path -Leaf $path
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
        for ($i = 1; $i -le 3; $i++) {
            try { $p.SetValue($path) } catch { Say ('  SetValue attempt ' + $i + ' failed: ' + $_.Exception.GetType().Name) }
            if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
            Start-Sleep -Milliseconds 400
        }
    }
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    for ($i = 1; $i -le 3; $i++) {
        try {
            [void][AdB.Win]::Msg($h, 0x00B1, 0, -1)
            [void][AdB.Win]::Msg($h, 0x0102, 8, 0)
            foreach ($ch in $path.ToCharArray()) { [void][AdB.Win]::Msg($h, 0x0102, [int]$ch, 0) }
        } catch { Say ('  typing attempt ' + $i + ' failed: ' + $_.Exception.GetType().Name) }
        Start-Sleep -Milliseconds 400
        if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
    }
    return $false
}
function Pick-File([string]$path, [string]$kind) {
    # kind: 'open', 'save' or 'cancel'. Returns true only when the native dialog
    # was engaged through UIA and is fully closed afterwards.
    $dlg = Dlg-WaitOpen 25
    if (-not $dlg) { Fail-Fatal 'native file dialog did not open'; return $false }
    if ($kind -ne 'cancel') {
        $edit = Dlg-FileEdit $dlg
        if (-not $edit) {
            Fail-Fatal 'native dialog filename edit not found'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        if (-not (Dlg-SetEdit $edit $path)) {
            Fail-Fatal 'native dialog filename could not be set'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
        }
        $primary = '^Otvor|^Open$'
        if ($kind -eq 'save') { $primary = '^Ulo|^Save$' }
        if (-not (Dlg-InvokeButton $dlg $primary)) { return $false }
    } elseif (-not (Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')) {
        return $false
    }
    # The message must be one parenthesised expression. Written bare, PowerShell
    # is in argument mode here and '+' is just another token, so Assert received
    # the truncated 'native file dialog closed (' and the rest went to $args.
    # Run 3 logged that truncated string six times, losing which dialog closed.
    return (Assert (Dlg-WaitGone 15) ('native file dialog closed (' + $kind + ')'))
}

# --- WebView2 CDP: read-only observation plus real DOM events --------------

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
    throw ('cdp timeout waiting for id ' + $wantId)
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
    if ($r.result.exceptionDetails) { throw ('js error: ' + $r.result.exceptionDetails.text) }
    return $r.result.result.value
}
function Dom($js) {
    try { return Eval $js } catch {
        Say ('js eval failed: ' + $_)
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'dom observation' }
        return $null
    }
}
function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 400) {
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
function Json($s) {
    if ($null -eq $s -or $s -isnot [string] -or $s -eq '') { return $null }
    try { return ($s | ConvertFrom-Json) } catch { return $null }
}
function Status-Text {
    return (Dom '(()=>{const s=document.querySelector(".TopBar-status");return s?s.textContent:""})()')
}
function Revision-From-Status([string]$st) {
    if ($st -match 'rev (\d+)') { return [int64]$matches[1] }
    return -1
}
function Wait-Saved([int]$timeoutSec = 30) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $t = Status-Text
        if ($t -match 'saved' -and $t -notmatch 'unsaved' -and $t -notmatch 'Working') { return $true }
        Start-Sleep -Milliseconds 400
    }
    return $false
}
function Wait-StatusMatch([string]$pattern, [int]$timeoutSec = 30) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        $tx = Status-Text
        if ($tx -and $tx -match $pattern) { return $true }
        Start-Sleep -Milliseconds 400
    }
    return $false
}
function Import-Job-Text {
    return (Dom '(()=>{const t=document.body.innerText;const j=t.match(/Import Job (\d+) - (\w+)/);const n=t.match(/Imported (\d+) files/);return JSON.stringify({job:j?j[0]:"none",imported:n?n[1]:"0"})})()')
}
$studioJs = '!!(document.querySelector(".Studio .Studio-main")&&document.querySelector(".Studio .Timeline"))'
# Two banner containers exist. The One Tap screen renders its own
# ".Screen .ErrorBanner", while an ApiError from the project store renders an
# ErrorBanner OUTSIDE .Screen, at document level. Probing only the first made
# every "no error banner" row a claim about part of the UI, so a store-level
# failure (stale revision, io, no_project) was invisible. Both are now read and
# the matching container is reported alongside the text.
$bannerJs = '(()=>{' +
    'const read=(b)=>{if(!b)return null;const s=b.querySelector("span");' +
    'return (((s?s.textContent:b.textContent)||"").replace(/\s+/g," ").trim())};' +
    'const scr=read(document.querySelector(".Screen .ErrorBanner"));' +
    'const all=[...document.querySelectorAll(".ErrorBanner")];' +
    'const app=all.filter(b=>!b.closest(".Screen")).map(read).filter(t=>t!==null&&t!=="");' +
    'const scopes=[];const texts=[];' +
    'if(scr!==null){scopes.push("screen");texts.push(scr)}' +
    'if(app.length){scopes.push("app");texts.push(app.join(" / "))}' +
    'if(!scopes.length){return JSON.stringify({scope:"none",text:"none",count:0})}' +
    'return JSON.stringify({scope:scopes.join("+"),text:texts.join(" | "),count:all.length})})()'
$submitBtnJs = '(()=>{const b=[...document.querySelectorAll(".Screen .Button")].find(x=>/^(Generate|Regenerate tail)$/.test(x.textContent.trim()));return b?JSON.stringify({t:b.textContent.trim(),d:b.disabled}):"none"})()'
$noProjectJs = "document.body.innerText.includes('No project open')"
$pinSectionSel = 'section[aria-label="Pinned ranges"]'

function Banner-Read {
    # Whole-UI banner state: @{scope=screen|app|screen+app|none|unreadable; text; count}.
    $raw = [string](Dom $bannerJs)
    $j = Json $raw
    if (-not $j) { return @{ scope = 'unreadable'; text = ''; count = -1; raw = $raw } }
    return @{ scope = [string]$j.scope; text = [string]$j.text; count = [int]$j.count; raw = $raw }
}
function Banner-Text { return [string](Banner-Read).text }
function Banner-Clear { return ((Banner-Read).scope -eq 'none') }
function Banner-Describe($b) {
    # Formats an ALREADY-read banner, so a ledger detail never costs a second
    # DOM evaluation and can never disagree with the value that was asserted on.
    return ('scope=' + $b.scope + ' count=' + $b.count + ' text=' + $(if ($b.text) { $b.text } else { '(none)' }))
}
function Banner-Detail { return (Banner-Describe (Banner-Read)) }

function Dom-Click([string]$elementExpr) {
    $js = '(()=>{const el=' + $elementExpr + ';if(!el)return "missing";el.click();return "clicked"})()'
    return (Dom $js)
}
# Radios and inputs are not UIA Buttons (ControlType RadioButton / Edit), so they
# are driven in the live DOM, scoped to the current screen.
function Dom-Click-Radio([string]$text) {
    $js = '(()=>{const rs=[...document.querySelectorAll(".Screen input[type=radio]")];' +
        'const i=rs.findIndex(r=>(((r.closest("label")||{}).textContent||"").trim()==="' + $text + '"));' +
        'if(i<0)return "missing";rs[i].click();return "clicked:"+i})()'
    return (Dom $js)
}
# React 19 ignores el.value= plus a plain input event, so drive the element's own
# prototype setter and fire the event the component listens for. The value is
# always a quoted JS string literal here, including "48/1" (not a division).
function Dom-Set-Value([string]$elementExpr, [string]$value) {
    $js = '(()=>{const el=' + $elementExpr + ';if(!el)return "missing";' +
        'const d=Object.getOwnPropertyDescriptor(el.constructor.prototype,"value");' +
        'if(!d||!d.set)return "nosetter";' +
        'd.set.call(el,"' + $value + '");' +
        'el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));' +
        'return "set:"+el.value})()'
    return (Dom $js)
}
function Timeline-Snapshot {
    # Per-clip pairing: which clip element actually carries the lock, and which
    # titles the product marked protected (U+00B7 escaped, file stays ASCII).
    $js = '(()=>{const cs=[...document.querySelectorAll(".TimelineClip")];' +
        'return JSON.stringify({n:cs.length,' +
        'sel:cs.findIndex(c=>c.classList.contains("selected")),' +
        'locks:cs.map((c,i)=>{const l=c.querySelector(".TimelineClip-lock");return (l&&l.getAttribute("aria-label")==="Protected clip")?i:-1).filter(i=>i>=0),' +
        'titleProt:cs.map(c=>c.title.includes(" \u00B7 protected"))})})()'
    return (Dom $js)
}
function Protect-Snapshot {
    # The one stable handle is the unique aria-describedby; the button title and
    # #protect-help carry the model decision (description when ready, reason
    # when blocked). The help span is visually hidden, so body.innerText would
    # carry it whether or not anything is selectable.
    $js = '(()=>{const b=document.querySelector(`button[aria-describedby="protect-help"]`);' +
        'const h=document.getElementById("protect-help");' +
        'const strip=s=>s.replace(/[\u2013]/g,"-").replace(/[^\x20-\x7E]/g,"").trim();' +
        'return JSON.stringify({found:!!b,disabled:b?b.disabled:null,text:b?strip(b.textContent):"",' +
        'title:b?b.title:"",help:h?h.textContent:""})})()'
    return (Dom $js)
}
function Pin-Snapshot {
    # Everything is scoped to the pins section. Labels use an en dash (U+2013),
    # escaped here so this file stays pure ASCII.
    $js = '(()=>{const sec=document.querySelector(`' + $pinSectionSel + '`);if(!sec)return "nosec";' +
        'const dash=s=>s.replace(/[\u2013]/g,"-");' +
        'const strip=s=>dash(s).replace(/[^\x20-\x7E]/g,"").trim();' +
        'const btns=[...sec.querySelectorAll("button.Button")];' +
        'const clipBtn=btns.length?btns[0]:null;' +
        'const rangeBtn=btns.find(b=>strip(b.textContent)==="Pin frames");' +
        'const ins=[...sec.querySelectorAll("input.StatusMono")];' +
        'const rows=[...sec.querySelectorAll(`ul[aria-label="Pinned ranges list"] li`)].map(li=>{' +
        'const m=li.querySelector(".StatusMono");const t=m?m.textContent:"";' +
        'const d=dash(t);' +
        'const f=d.match(/frames (\d+)-(\d+)/);const k=d.match(/^(\d+)-(\d+) flicks$/);' +
        'const u=li.querySelector("button");const ua=u?(u.getAttribute("aria-label")||""):"";' +
        'const uf=dash(ua).match(/Unpin frames (\d+)-(\d+)/);' +
        'return{txt:strip(t),frames:f?[Number(f[1]),Number(f[2])]:null,flicks:k?[Number(k[1]),Number(k[2])]:null,' +
        'unpinFrames:uf?[Number(uf[1]),Number(uf[2])]:null,unpinPrefix:/^Unpin /.test(ua),unpinDisabled:u?u.disabled:null,' +
        'overlap:/overlaps another pin/.test(li.textContent)}});' +
        'const n=sec.querySelector("[role=status]");' +
        'return JSON.stringify({rows:rows,empty:/No pinned ranges/.test(sec.textContent),' +
        'clipBtn:clipBtn?{d:clipBtn.disabled,t:strip(clipBtn.textContent),title:clipBtn.title}:null,' +
        'rangeBtn:rangeBtn?{d:rangeBtn.disabled,t:strip(rangeBtn.textContent),title:rangeBtn.title}:null,' +
        'inputs:ins.map(i=>({d:i.disabled,v:i.value})),' +
        'notice:n?dash(n.textContent):"",partial:/freeze every clip/.test(sec.textContent)})})()'
    return (Dom $js)
}
function Pin-Input-Js([int]$index) {
    return 'document.querySelectorAll(`' + $pinSectionSel + ' input.StatusMono`)[' + $index + ']'
}
function Pin-Set-Input([int]$index, [string]$value) {
    return (Dom-Set-Value (Pin-Input-Js $index) $value)
}
function Pin-Clip-Button-Js {
    return '(()=>{const b=[...document.querySelectorAll(`' + $pinSectionSel + ' button.Button`)][0];if(!b)return null;return b})()'
}
function Pin-Range-Button-Js {
    return '(()=>{const b=[...document.querySelectorAll(`' + $pinSectionSel + ' button.Button`)].find(x=>x.textContent.replace(/[^\x20-\x7E]/g,"").trim()==="Pin frames");if(!b)return null;return b})()'
}
function Media-Meta {
    # (frames, rate) per media item exactly as the UI displays them.
    return (Dom 'JSON.stringify([...document.querySelectorAll(".MediaItem")].map(m=>{const s=(m.querySelector(".MediaItem-sub")||{textContent:""}).textContent;const x=s.match(/(\d+) frames . (\d+)\/(\d+) fps/);return x?{frames:Number(x[1]),num:Number(x[2]),den:Number(x[3]),raw:s}:null}))')
}
function Get-AppCpuSeconds {
    # Total processor time of the app process THIS run launched. -1 means it
    # could not be read, so a caller can tell "no cpu used" from "unknown".
    if (-not $script:appProc) { return -1 }
    try {
        $script:appProc.Refresh()
        return [double]$script:appProc.TotalProcessorTime.TotalSeconds
    } catch { return -1 }
}
function New-GenResult([string]$state, [string]$line, [bool]$inFlight, [int]$polls, $start) {
    $b = Banner-Read
    return @{
        state            = $state
        line             = $line
        banner           = [string]$b.text
        bannerScope      = [string]$b.scope
        bannerDetail     = (Banner-Describe $b)
        inFlightSeen     = $inFlight
        polls            = $polls
        waitedSec        = [int]((Get-Date) - $start).TotalSeconds
        noJobFailFastSec = [int]$NoJobFailFastSec
        stallFailFastSec = [int]$StallFailFastSec
    }
}
function Generation-WaitTerminal([int]$timeoutSec) {
    # JobState is Queued|Running|Done|Failed|Cancelled (ui/src/bindings.ts:217)
    # and OneTap.tsx:152 renders "<label>: <state>", showing 'Submitting' while
    # activeJob is still null. The label is 'One Tap' or 'Regenerate'
    # (OneTap.tsx:40), so both are matched here.
    #
    # On success the product UNMOUNTS this panel: OneTap.tsx:66-73 calls
    # setScreen('Studio') once disposition === 'applied' and the job store has
    # refreshed the project. A probe that only reads the panel therefore can
    # never sample 'Done' for a successful run -- it burns the whole timeout and
    # returns state='timeout', summary=''. That is exactly what run 3 recorded
    # while two rows in the same block proved the plan HAD applied (the
    # auto-navigation to Studio, and the revision advancing by exactly one).
    #
    # So success is read from the state machine, not from one string, and the
    # wait now fails fast instead of running to its ceiling:
    #   terminal state sampled                      -> that state
    #   Studio visible after the job went in flight  -> 'navigated-Done'
    #   never in flight within $NoJobFailFastSec     -> 'no_job_started'
    #   in flight, but no state/progress change and no app cpu for
    #     $StallFailFastSec                         -> 'stalled'
    # One evaluation per poll returns all signals from one consistent snapshot.
    $js = '(()=>{const t=document.body.innerText;' +
        'const m=t.match(/(?:One Tap|Regenerate): (\w+)/);' +
        'const s=t.match(/(\d+) clips, (\d+) of (\d+) frames(?: \(shortfall: (\w+)\))?/);' +
        'const p=t.match(/(\d+)\s*%/);' +
        'return JSON.stringify({state:m?m[1]:"",summary:s?s[0]:"",pct:p?p[1]:"",' +
        'studio:!!(document.querySelector(".Studio .Studio-main")&&document.querySelector(".Studio .Timeline"))})})()'
    $inFlightStates = @('Queued', 'Running', 'Submitting')
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $start = Get-Date
    $pulse = 0
    $inFlight = $false
    $lastSig = ''
    $lastChange = Get-Date
    $lastCpu = Get-AppCpuSeconds
    while ((Get-Date) -lt $deadline) {
        if ($script:appProc -and -not (App-Alive)) {
            Note-AppExit 'generation polling'
            return (New-GenResult 'app_exited' '' $inFlight $pulse $start)
        }
        $snap = $null
        try { $snap = Json ([string](Eval $js)) } catch { $snap = $null }
        if ($snap) {
            $st = [string]$snap.state
            $sig = $st + '|pct=' + [string]$snap.pct + '|' + [string]$snap.summary
            if ($sig -ne $lastSig) {
                $lastSig = $sig
                $lastChange = Get-Date
                $lastCpu = Get-AppCpuSeconds
            }
            if ($inFlightStates -contains $st) { $inFlight = $true }
            if ($st -ne '' -and ($inFlightStates -notcontains $st)) {
                Pulse-App ('generation terminal=' + $st)
                return (New-GenResult $st ([string]$snap.summary) $inFlight $pulse $start)
            }
            if ($inFlight -and [bool]$snap.studio) {
                # The panel is gone because the product applied the plan and
                # auto-navigated. That is success, not a timeout.
                Pulse-App 'generation applied and auto-navigated (panel unmounted)'
                return (New-GenResult 'navigated-Done' '' $inFlight $pulse $start)
            }
        }
        $elapsed = [int]((Get-Date) - $start).TotalSeconds
        if ((-not $inFlight) -and $NoJobFailFastSec -gt 0 -and $elapsed -ge $NoJobFailFastSec) {
            Pulse-App ('generation never went in flight within ' + $NoJobFailFastSec + 's; failing fast')
            return (New-GenResult 'no_job_started' '' $inFlight $pulse $start)
        }
        if ($inFlight -and $StallFailFastSec -gt 0) {
            $idle = [int]((Get-Date) - $lastChange).TotalSeconds
            if ($idle -ge $StallFailFastSec) {
                $cpu = Get-AppCpuSeconds
                $delta = -1
                if ($cpu -ge 0 -and $lastCpu -ge 0) { $delta = [math]::Round($cpu - $lastCpu, 2) }
                if ($delta -ge 0 -and $delta -le 0.05) {
                    Pulse-App ('generation stalled: no state or progress change for ' + $idle + 's and app cpu delta ' + $delta + 's')
                    return (New-GenResult 'stalled' '' $inFlight $pulse $start)
                }
                # Still burning cpu: keep waiting, but re-measure from here.
                $lastCpu = $cpu
                $lastChange = Get-Date
            }
        }
        $pulse++
        if (($pulse % 25) -eq 0) { Pulse-App ('generation still running (' + [int]($pulse * 0.4) + 's, inFlight=' + $inFlight + ')') }
        Start-Sleep -Milliseconds 400
    }
    Pulse-App 'generation wait timed out'
    return (New-GenResult 'timeout' '' $inFlight $pulse $start)
}
function Get-Project-Facts([string]$path) {
    # Reads only this run's own saved project and returns derived numbers: clip,
    # protected and pin counts, the host sequence rate and the timeline end. The
    # file itself carries owner media paths, so it is never logged or copied.
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }
    $j = $null
    try { $j = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json } catch { return $null }
    if (-not $j -or -not $j.core) { return $null }
    $clips = @()
    foreach ($t in @($j.core.tracks)) {
        foreach ($c in @($t.clips.PSObject.Properties | ForEach-Object { $_.Value })) {
            # Absent means protected (legacy v1 clips were all human-made).
            $prot = $true
            if ($c.PSObject.Properties.Name -contains 'protected') { $prot = [bool]$c.protected }
            $clips += [pscustomobject]@{ start = [int64]$c.seq.start; end = [int64]$c.seq.end; protected = $prot }
        }
    }
    $pins = @()
    foreach ($p in @($j.core.pinned_ranges)) {
        $pins += [pscustomobject]@{ start = [int64]$p.seq.start; end = [int64]$p.seq.end }
    }
    $end = [int64]0
    foreach ($c in $clips) { if ($c.end -gt $end) { $end = $c.end } }
    return [pscustomobject]@{
        rate = [string]$j.core.frame_rate
        clips = $clips.Count
        protectedCount = @($clips | Where-Object { $_.protected }).Count
        pins = $pins
        timelineEnd = $end
    }
}

function Cleanup {
    try {
        Pulse-App 'cleanup begin'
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
            if (-not $script:appProc.HasExited) { $script:appProc.Kill(); Say 'app process killed' }
            else { Say 'app process closed cleanly' }
            $script:obs['app_exit_code_final'] = Get-AppExitCode
        }
        Start-Sleep -Seconds 1
        # Only processes this run launched carry its unique port; the trailing
        # boundary stops a shorter port from claiming this run's webview.
        $left = @(Get-CimInstance Win32_Process -Filter "Name='aerodirector.exe' OR Name='msedgewebview2.exe'" |
            Where-Object { $_.CommandLine -match ('remote-debugging-port=' + $CdpPort + '(?!\d)') })
        foreach ($l in $left) {
            Say ('stopping owned leftover proc ' + $l.ProcessId + ' (' + $l.Name + ')')
            Stop-Process -Id $l.ProcessId -Force -ErrorAction SilentlyContinue
        }
        $script:obs['owned_leftovers_after_cleanup'] = $left.Count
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
            [void][AdB.Win]::CloseHandle($script:appQueryHandle)
            $script:appQueryHandle = [IntPtr]::Zero
        }
        if ($CleanRunDir) {
            foreach ($d in @($runProject, $runFixture)) {
                if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }
            }
            Say 'cleaned run fixtures and projects (logs and summaries kept)'
        }
    } catch { Say ('cleanup error: ' + $_) }
}

# --- Flow steps ------------------------------------------------------------

function Go-Home {
    return (Uia-Invoke $script:appEl 'Home' 12)
}
function Open-OneTap-Screen {
    if (-not (Uia-Invoke $script:appEl 'One Tap' 12)) { return $false }
    return (DomWait '[...document.querySelectorAll(".Screen h2")].some(h=>["One Tap","Regenerate"].includes(h.textContent.trim()))' 12)
}
function Leave-OneTap-Screen {
    # The screen offers Back only while its form is shown; once a result panel is
    # up the way out is Go to Studio (which also acknowledges the job).
    $r = Dom '(()=>{const b=[...document.querySelectorAll(".Screen .Button")].find(x=>x.textContent.trim()==="Back");if(!b)return "noform";b.click();return "clicked"})()'
    if ($r -eq 'clicked') { return (DomWait "!!document.querySelector('.Home h1')" 12) }
    return $false
}
function To-Studio {
    $r = Dom '(()=>{const b=[...document.querySelectorAll(".Screen .Button")].find(x=>x.textContent.trim()==="Go to Studio");if(!b)return "noresult";b.click();return "clicked"})()'
    if ($r -eq 'clicked') { return (DomWait $studioJs 20) }
    if (-not (Go-Home)) { return $false }
    if (-not (Uia-Invoke $script:appEl 'Studio' 12)) { return $false }
    return (DomWait $studioJs 20)
}
function New-Project([string]$rate, [string]$tag) {
    if (-not (Uia-Invoke $script:appEl 'New' 20)) { return $false }
    if (-not (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='New Project')" 12)) { return $false }
    $selExpr = "document.querySelector('.Modal select')"
    $set = Dom-Set-Value $selExpr $rate
    [void](Check 'PRE' ('new project rate ' + $rate + ' driven through the modal select (' + $tag + ')') ($set -eq ('set:' + $rate)) ([string]$set))
    # Reading a DOM node through CDP yields no serializable value, so read .value.
    [void](Check 'PRE' ('modal select reads back ' + $rate + ' (' + $tag + ')') ((Dom "(document.querySelector('.Modal select')||{value:''}).value") -eq $rate))
    if (-not (Uia-Invoke $script:appEl 'Create' 20)) { return $false }
    return (DomWait $studioJs 25)
}
function Close-Project {
    if (-not (Uia-Invoke $script:appEl 'Close' 20)) { return $false }
    return (DomWait $noProjectJs 20)
}
function Select-Clip([int]$index) {
    # A negative index can only come from an unchecked caller computation. In JS
    # querySelectorAll(".TimelineClip")[-1] is undefined, so the click would
    # silently report "missing" and the caller would proceed as if a clip were
    # selected. Refuse it loudly instead.
    if ($index -lt 0) {
        Fail-Fatal ('Select-Clip received a negative index ' + $index + '; the caller derived it from an unvalidated read')
        return $false
    }
    $r = Dom-Click ('document.querySelectorAll(".TimelineClip")[' + $index + ']')
    if ($r -ne 'clicked') { return $false }
    # Parenthesised on purpose: bare, the '+' tokens are argument-mode tokens and
    # DomWait's [int]$timeoutSec receives the literal '+', which aborts the whole
    # run with an argument-transformation error. That is exactly how run 3 died
    # at G5, once the grid project had a real clip to select.
    return (DomWait ('(()=>{const cs=[...document.querySelectorAll(".TimelineClip")];return !!cs[' + $index + ']&&cs[' + $index + '].classList.contains("selected")})()') 12)
}
function Start-Import([string]$path) {
    if (-not (Uia-Invoke $script:appEl 'Choose Files' 20)) { return $false }
    return (Pick-File $path 'open')
}
function Wait-ImportTerminal([int]$timeoutSec) {
    return (DomWait '(()=>{return /Import Job \d+ - (Done|Failed|Cancelled)/.test(document.body.innerText)})()' $timeoutSec 1000)
}
function Import-Done {
    return (DomWait '/Import Job \d+ - Done/.test(document.body.innerText)&&/Imported \d+ files/.test(document.body.innerText)' $script:importTimeout 1000)
}

# Group 5 core, run against whichever project can falsify the grid: the rate the
# footage actually carries, or the disposable grid project. The project must
# already be reopened (so the store had to read the rate from the host).
function Assert-Authoritative-Grid($tag, $projPath, $gridFlicks, $expectEndFrames) {
    # Parenthesised: the same argument-mode '+' defect that aborted run 3 in
    # Select-Clip. This site never executed there only because the owner-fixture
    # branch BLOCKed and the grid branch was never reached, so it is latent.
    $known = DomWait ('(()=>{const i=[...document.querySelectorAll(`' + $pinSectionSel + ' input.StatusMono`)];return i.length===2&&!i[0].disabled&&!i[1].disabled})()') 30
    [void](Check 'G5' ($tag + ': frame inputs are enabled after the host rate read') $known)
    if (-not $known) {
        [void](Check 'G5' ($tag + ': the unknown-rate state disabled frame inputs before the read resolved') $false 'inputs never reported enabled')
        return
    }
    $pin = Json (Pin-Snapshot)
    if (-not $pin) { Fail-Fatal ($tag + ': pins section unreadable'); return }
    $rows = @($pin.rows)
    if ($rows.Count -lt 1) { Fail-Fatal ($tag + ': no pin row to check'); return }
    $r0 = $rows[0]
    $script:obs[$tag + '_whole_row'] = ($r0 | ConvertTo-Json -Compress)
    if ($r0.frames) {
        [void](Check 'G5' ($tag + ': the persisted pin prints exact frame numbers, not raw flicks') $true ([string]$r0.txt))
    } else {
        [void](Check 'G5' ($tag + ': the persisted pin prints exact frame numbers, not raw flicks') $false ('label was ' + [string]$r0.txt))
    }
    if ($expectEndFrames -gt 0 -and $r0.frames) {
        [void](Check 'G5' ($tag + ': the printed frame count equals the authoritative grid applied to the stored flicks') ([int64]$r0.frames[1] -eq $expectEndFrames) ('expected 0-' + $expectEndFrames))
    }
    # Arbitrary pins after the reopen, typed as frames.
    $fa = [int64]1
    $fb = [int64]3
    if ($expectEndFrames -gt 0 -and $expectEndFrames -lt 6) { $fb = $expectEndFrames }
    [void](Pin-Set-Input 0 ([string]$fa))
    [void](Pin-Set-Input 1 ([string]$fb))
    $pin2 = Json (Pin-Snapshot)
    [void](Check 'G5' ($tag + ': an arbitrary typed frame range is accepted inside the timeline') ($pin2 -and $pin2.rangeBtn -and $pin2.rangeBtn.d -eq $false) ([string]($pin2.rangeBtn | ConvertTo-Json -Compress)))
    $rev0 = Revision-From-Status (Status-Text)
    [void](Dom-Click (Pin-Range-Button-Js))
    $rowOk = (DomWait ('(()=>{const r=[...document.querySelectorAll(`' + $pinSectionSel + ' ul li`)];return r.length>=2&&/frames ' + $fa + '-' + $fb + '(?![0-9])/.test(r.map(x=>x.textContent.replace(/[\u2013]/g,"-")).join("|"))})()') 15)
    [void](Check 'G5' ($tag + ': arbitrary pin frames ' + $fa + '-' + $fb + ' appears as its own row') $rowOk)
    $rev1 = Revision-From-Status (Status-Text)
    [void](Check 'G5' ($tag + ': the arbitrary pin advanced the revision by exactly one') ($rev1 - $rev0 -eq 1) ('rev=' + $rev0 + '->' + $rev1))
    # Boundary: the last frame inside the timeline is accepted, one past it is
    # refused. A coarser grid would refuse the accepted value; a finer grid would
    # accept the refused one. Together they pin the grid down from the UI alone.
    $facts = Get-Project-Facts $projPath
    if (-not $facts) { Fail-Fatal ($tag + ': saved project unreadable for the boundary check'); return }
    $ymax = FloorDiv $facts.timelineEnd $gridFlicks
    [void](Pin-Set-Input 0 ([string]($ymax - 1)))
    [void](Pin-Set-Input 1 ([string]$ymax))
    $pinB = Json (Pin-Snapshot)
    [void](Check 'G5' ($tag + ': the last frame inside the timeline is accepted without rounding') ($pinB.rangeBtn.d -eq $false) ('ymax=' + $ymax + ' notice=' + [string]$pinB.notice))
    # Apply the accepted boundary pin before testing the refusal, so the store
    # actually holds it and the stored-endpoints check below has a real row.
    $rowsBefore = @($pinB.rows).Count
    [void](Dom-Click (Pin-Range-Button-Js))
    [void](Check 'G5' ($tag + ': the accepted boundary pin became a new row') (DomWait ('(()=>{return document.querySelectorAll(`' + $pinSectionSel + ' ul[aria-label="Pinned ranges list"] li`).length>' + $rowsBefore + '})()') 15))
    $revB = Revision-From-Status (Status-Text)
    [void](Check 'G5' ($tag + ': the accepted boundary pin advanced the revision by exactly one') ($revB - $rev1 -eq 1) ('rev=' + $rev1 + '->' + $revB))
    [void](Pin-Set-Input 1 ([string]($ymax + 1)))
    $pinC = Json (Pin-Snapshot)
    [void](Check 'G5' ($tag + ': one frame past the end is refused by the same grid') ($pinC.rangeBtn.d -eq $true -and $pinC.notice -eq 'The range extends past the end of the timeline.') ([string]$pinC.notice))
    $rev2 = Revision-From-Status (Status-Text)
    [void](Check 'G5' ($tag + ': the refused range created no revision') ($rev2 -eq $revB) ('rev=' + $revB + '->' + $rev2))
    [void](Pin-Set-Input 0 '')
    [void](Pin-Set-Input 1 '')
    # And the host stored the exact integer product for the accepted range.
    if (-not (Uia-Invoke $script:appEl 'Save' 20)) { Fail-Fatal ($tag + ': Save unreachable') }
    [void](Wait-Saved)
    $facts2 = Get-Project-Facts $projPath
    $script:obs[$tag + '_facts_after'] = $facts2
    if ($facts2) {
        [void](Check 'G5' ($tag + ': saved project carries the rate the grid came from') ($facts2.rate -eq $script:gridRateName) ('core frame rate=' + [string]$facts2.rate))
        $want = $fa * $gridFlicks
        $wantEnd = $fb * $gridFlicks
        $hit = @($facts2.pins | Where-Object { $_.start -eq $want -and $_.end -eq $wantEnd })
        [void](Check 'G5' ($tag + ': the host stored frames ' + $fa + '-' + $fb + ' as exactly ' + $want + '..' + $wantEnd + ' flicks') ($hit.Count -eq 1))
        $bhit = @($facts2.pins | Where-Object { $_.start -eq (($ymax - 1) * $gridFlicks) -and $_.end -eq ($ymax * $gridFlicks) })
        [void](Check 'G5' ($tag + ': the boundary pin is stored at the exact grid multiple too') ($bhit.Count -eq 1))
    }
}

function Get-FileSha256([string]$path) {
    if (-not $path -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { return '' }
    try { return [string](Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() } catch { return '' }
}
function Capture-LaunchProvenance([string]$exe) {
    # Run 3 logged repo_head=ec1c062 but executed bytes that were not committed
    # until after its launch, so its 64/34/4/1 ledger is attributable to NO
    # commit and can never be cited as acceptance. Everything needed to
    # attribute a run is therefore captured here, BEFORE launch.
    $self = $PSCommandPath
    if (-not $self) { $self = Join-Path $repo 'scripts\native-ui-b-acceptance.ps1' }
    $selfSha = Get-FileSha256 $self
    $selfItem = Get-Item -LiteralPath $self
    $script:obs['harness_script'] = 'scripts/native-ui-b-acceptance.ps1'
    $script:obs['harness_script_sha256'] = $selfSha
    $script:obs['harness_script_bytes'] = [int64]$selfItem.Length
    $script:obs['harness_script_provenance_captured'] = 'pre-launch'
    $head = [string](Get-RepoHead)
    $script:obs['repo_head_pre_launch'] = $head
    # git.exe cannot resolve a WSL-created worktree (its .git is a file holding a
    # /mnt/c path), so no dirty-worktree proof is obtainable from Windows here.
    # Record that honestly rather than asserting a clean tree we cannot check.
    $script:obs['worktree_clean'] = 'unverifiable-from-windows-git'
    $script:obs['worktree_clean_note'] = 'the lease holder must confirm git status --porcelain is empty from WSL at this head before launching, and pass -ExpectScriptSha256 from the committed blob'
    if ($ExpectScriptSha256) {
        $want = $ExpectScriptSha256.Trim().ToLowerInvariant()
        $script:obs['expected_harness_sha256'] = $want
        if ($selfSha -ne $want) {
            Fatal ('harness bytes do not match -ExpectScriptSha256 (on-disk ' + $selfSha + ', expected ' + $want + '); refusing to run unattributable bytes')
        }
        Say ('harness bytes pinned to the committed blob: ' + $selfSha)
    } else {
        $script:obs['expected_harness_sha256'] = ''
        Say ('WARNING: no -ExpectScriptSha256 supplied; executed bytes are recorded (' + $selfSha + ') but are not tied to a committed blob by the caller')
    }
    if ($ExpectRepoHead) {
        $wantHead = $ExpectRepoHead.Trim()
        $script:obs['expected_repo_head'] = $wantHead
        if ($head -eq 'unknown') {
            Fatal '-ExpectRepoHead was supplied but HEAD could not be resolved; refusing to run unattributable bytes'
        }
        if (-not ($head.StartsWith($wantHead) -or $wantHead.StartsWith($head))) {
            Fatal ('repo head ' + $head + ' does not match -ExpectRepoHead ' + $wantHead)
        }
    } else {
        $script:obs['expected_repo_head'] = ''
    }
    $script:obs['exe_sha256'] = (Get-FileSha256 $exe)
    try { $script:obs['exe_bytes'] = [int64](Get-Item -LiteralPath $exe).Length } catch { $script:obs['exe_bytes'] = -1 }
    # UI build manifest: the vite output the tauri custom-protocol build embeds.
    # Empty when -ExePath was supplied and this run did not build the UI, which
    # is recorded rather than papered over.
    $dist = Join-Path $repo 'apps\desktop\ui\dist'
    $manifest = @()
    if (Test-Path -LiteralPath $dist) {
        foreach ($f in @(Get-ChildItem -LiteralPath $dist -Recurse -File -ErrorAction SilentlyContinue)) {
            $rel = $f.FullName.Substring($dist.Length).TrimStart('\') -replace '\\', '/'
            $manifest += [pscustomobject]@{ path = $rel; bytes = [int64]$f.Length; sha256 = (Get-FileSha256 $f.FullName) }
        }
    }
    $script:obs['ui_build_manifest'] = $manifest
    $script:obs['ui_build_manifest_files'] = $manifest.Count
    if ($manifest.Count -eq 0) { $script:obs['ui_build_manifest_note'] = 'no ui dist present at provenance time (a supplied -ExePath skips the UI build)' }
    Say ('provenance: harness=' + $selfSha + ' head=' + $head + ' exe=' + $script:obs['exe_sha256'] + ' uiFiles=' + $manifest.Count)
}

function Write-SourceWitness([string]$phase) {
    # Run-scoped by construction: the file lives in THIS run's own directory and
    # is named after it. The previous design wrote witness-before.json /
    # witness-after.json into a SHARED directory with no run id, so a later run
    # overwrote an earlier run's before-witness, and run 3 lost its after-witness
    # entirely when the outer wrapper died -- which left run 3's source
    # immutability unproven. The harness now owns both witnesses itself, so no
    # wrapper lifetime can lose them.
    # Owner names, paths, sizes, times and hashes stay in this file, inside the
    # run directory; the ledger and the log carry booleans only.
    if (-not $script:sources) { return $false }
    $items = @()
    foreach ($g in $script:sources) {
        $it = $null
        try { $it = Get-Item -LiteralPath $g.path } catch { $it = $null }
        $items += [pscustomobject]@{
            key                  = [string]$g.key
            sha256               = (Get-FileSha256 $g.path)
            bytes                = $(if ($it) { [int64]$it.Length } else { [int64]-1 })
            mtimeUtcTicks        = $(if ($it) { [int64]$it.LastWriteTimeUtc.Ticks } else { [int64]-1 })
            guardedBytes         = [int64]$g.len
            guardedMtimeUtcTicks = [int64]$g.mtime
            unchangedVsGuard     = $(if ($it) { ($it.Length -eq $g.len -and $it.LastWriteTimeUtc.Ticks -eq $g.mtime) } else { $false })
        }
    }
    $leaf = Split-Path -Leaf $RunRoot
    $path = Join-Path $RunRoot ('source-witness-' + $phase + '-' + $leaf + '.json')
    try {
        $doc = [pscustomobject]@{
            phase                  = $phase
            run_root_leaf          = $leaf
            captured_at            = (Get-Date).ToString('s')
            repo_head_pre_launch   = [string]$script:obs['repo_head_pre_launch']
            harness_script_sha256  = [string]$script:obs['harness_script_sha256']
            sources                = $items
        }
        [System.IO.File]::WriteAllText($path, ($doc | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
        $script:obs['source_witness_' + $phase] = (Split-Path -Leaf $path)
        return $true
    } catch {
        Say ('source witness (' + $phase + ') could not be written: ' + $_)
        $script:obs['source_witness_' + $phase] = ''
        return $false
    }
}

function Main-Flow {
    Say ('native-ui-b-acceptance start ' + (Get-Date) + ' port=' + $CdpPort)
    $head = Get-RepoHead
    $script:obs['repo_head'] = $head
    $script:obs['run_root'] = $RunRoot
    $script:obs['cdp_port'] = $CdpPort
    $script:obs['scope'] = 'B groups 1-5 only: one tap, submission gates, protection, pins, authoritative pin grid after reopen'
    $script:obs['completeness'] = 'partial B coverage by design; groups 6-10 (regeneration) are a separate harness and are NOT claimed here'
    $script:obs['acceptance_complete'] = $false
    Say ('repo head: ' + $head)
    Say ('run root: ' + $RunRoot)

    # --- provenance and launch
    $exe = $ExePath
    if ($exe) {
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ('supplied -ExePath not found: ' + $exe) }
        if ((Split-Path -Leaf $exe) -notmatch '^aerodirector(\.exe)?$') { Fatal 'supplied -ExePath is not aerodirector.exe' }
        $script:obs['exe'] = 'supplied'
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
        $script:obs['pnpm_build_exit'] = $code
        Say 'cargo build -p aerodirector --features tauri/custom-protocol --locked'
        $env:CARGO_TARGET_DIR = $TargetDir
        $code = Invoke-Cmd ('cd /d ' + $repo + ' && cargo build -p aerodirector --features tauri/custom-protocol --locked') (Join-Path $RunRoot 'cargo-build.log')
        if ($code -ne 0) { Fatal ('cargo build failed: ' + $code) }
        $script:obs['cargo_build_exit'] = $code
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ('built exe missing: ' + $exe) }
        $script:obs['exe'] = 'built'
        $script:obs['target_dir'] = $TargetDir
    }
    $script:obs['exe_path'] = $exe
    # Provenance is captured before launch and before the port check, so a run
    # that refuses to start still leaves an attributable record of why.
    Capture-LaunchProvenance $exe
    if (-not (Test-PortFree $CdpPort)) { Fatal ('CDP port ' + $CdpPort + ' already in use') }

    # The grid project fixture is the run's own disposable synthetic clip; owner
    # media is never used for it and never written anywhere.
    if (-not (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue)) { Fatal 'ffmpeg.exe not on PATH (needed for the disposable grid fixture)' }
    $fixture = Join-Path $runFixture ('grid-fixture.mp4')
    $code = Invoke-Cmd ('ffmpeg -hide_banner -y -f lavfi -i testsrc=size=1280x720:rate=' + $GridSourceRate.Split('/')[0] +
        ' -frames:v ' + $GridFrames + ' -c:v mpeg4 ' + $fixture) (Join-Path $RunRoot 'gen-grid-fixture.log')
    if ($code -ne 0) { Fatal 'grid fixture generation failed' }
    $gridFlicks = Grid-Flicks $GridRate
    $srcFlicks = Grid-Flicks $GridSourceRate
    if ($gridFlicks -lt 1 -or $srcFlicks -lt 1) { Fatal 'fixture rate or grid rate has no integer flick grid' }
    if ($gridFlicks -eq $fallbackFlicks) { Fatal 'the grid project rate must differ from the manual fallback or the claim is vacuous' }
    $gridClipFlicks = [int64]$GridFrames * $srcFlicks
    if ($gridClipFlicks % $gridFlicks -ne 0) { Fatal 'fixture clip does not land on the grid project lattice' }
    $gridExpectFrames = [int64]($gridClipFlicks / $gridFlicks)
    $script:obs['grid_rate'] = $GridRate
    $script:obs['grid_flicks'] = $gridFlicks
    $script:obs['grid_fixture_source_frames'] = $GridFrames
    $script:obs['grid_expected_seq_frames'] = $gridExpectFrames
    $script:obs['manual_fallback_flicks'] = $fallbackFlicks
    Say ('grid fixture: ' + $GridFrames + ' frames at ' + $GridSourceRate + ' = ' + $gridClipFlicks + ' flicks = ' +
        $gridExpectFrames + ' sequence frames at ' + $GridRate + '; fallback grid is ' + $fallbackFlicks +
        ' and divides it: ' + (($gridClipFlicks % $fallbackFlicks) -eq 0))

    $sources = @()
    $n = 0
    foreach ($sp in $SourcePath) {
        $n++
        if (-not (Test-Path -LiteralPath $sp -PathType Leaf)) { Fatal ('source ' + $n + ' not found') }
        $it = Get-Item -LiteralPath $sp
        $sources += @{ key = ('source-' + $n); path = $sp; len = $it.Length; mtime = $it.LastWriteTimeUtc.Ticks }
    }
    $script:obs['mode'] = 'real-footage'
    $script:obs['source_count'] = $sources.Count
    # Coverage must never be inferred from the parameter: this flow only ever
    # imports $sources[0] (below, and again after a rate-match recreate), so a
    # -SourcePath list of N exercises a single-source plan. Run 3 carried
    # source_count=2 in its ledger while using one source.
    $script:obs['sources_used'] = 0
    $script:obs['sources_used_keys'] = @()
    # Publish to script scope so the witness writer can see it, then take the
    # BEFORE witness here, before the app is launched or any source is opened.
    $script:sources = $sources
    $wBefore = Write-SourceWitness 'before'
    $script:obs['source_witness_before_written'] = $wBefore
    [void](Check 'POST' 'every real source was guarded and a run-scoped before-witness was written before any use' ($wBefore -and ($sources.Count -eq $SourcePath.Count)) ('sources=' + $sources.Count + ' witness=' + [string]$script:obs['source_witness_before']))

    Say 'launching app with runtime-only WebView2 debug port'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ('--remote-debugging-port=' + $CdpPort)
    $script:appOutFile = Join-Path $RunRoot 'app-stdout.log'
    $script:appErrFile = Join-Path $RunRoot 'app-stderr.log'
    $script:appLaunchTime = Get-Date
    $script:appProc = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $script:appOutFile -RedirectStandardError $script:appErrFile
    $script:obs['app_pid'] = $script:appProc.Id
    $script:appQueryHandle = [AdB.Win]::OpenProcess(0x1000, $false, [uint32]$script:appProc.Id)
    Pulse-App 'launched'
    $h = [IntPtr]::Zero
    for ($i = 0; $i -lt 40 -and $h -eq [IntPtr]::Zero; $i++) {
        Start-Sleep -Milliseconds 500
        $script:appProc.Refresh()
        if ($script:appProc.HasExited) { break }
        $h = $script:appProc.MainWindowHandle
    }
    if ($h -eq [IntPtr]::Zero) { Note-AppExit 'waiting for the main window'; Fatal 'app main window never appeared' }
    $script:appHandle = $h
    Say ('app pid=' + $script:appProc.Id + ' window=' + $h)
    [void](Check 'PRE' 'app window is visible on screen' ([AdB.Win]::IsWindowVisible($h)))
    Register-OwnedTree
    Start-Sleep -Seconds 3
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($script:appHandle)
    [void](Check 'PRE' 'app window class is Tauri Window' ($script:appEl.Current.ClassName -eq 'Tauri Window'))
    [void](Check 'PRE' 'app window title is AeroDirector' ($script:appEl.Current.Name -match '^AeroDirector'))
    [void](Uia-ByName $script:appEl 'New')
    Start-Sleep -Seconds 2
    [void](Check 'PRE' 'UIA sees the webview button tree' ((Uia-ByName $script:appEl 'New') -ne $null))

    $targets = $null
    for ($i = 0; $i -lt 20 -and -not $targets; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $targets = @((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json)
            $targets = @($targets | Where-Object { $_.type -eq 'page' })
        } catch { $targets = $null }
    }
    if (-not $targets) { Fatal 'WebView2 CDP page target not reachable' }
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    $script:ws.ConnectAsync([Uri]$targets[0].webSocketDebuggerUrl, $script:tok).Wait() | Out-Null
    [void](Check 'PRE' 'CDP websocket open' ($script:ws.State -eq [System.Net.WebSockets.WebSocketState]::Open))
    [void](Eval 'true')
    [void](Check 'PRE' 'NATIVE mode chip present' (DomWait '!!document.querySelector(".ModeChip--native")' 25))
    [void](Check 'G2' 'home shows no project open' ((Dom $noProjectJs) -eq $true))
    $script:importTimeout = $ImportTimeoutSec

    # --- group 2: eligibility with no project at all
    Stage 'G2 eligibility with no project'
    if (-not (Open-OneTap-Screen)) { Fatal 'One Tap screen unreachable' }
    $b = Banner-Read
    $bd = Banner-Describe $b
    # scope must be 'screen': this is the One Tap form's own eligibility banner,
    # and an app-level store error carrying the same words would be a different
    # fact that must not be allowed to satisfy the row.
    [void](Check 'G2' 'no-project eligibility message is the model text' ($b.scope -eq 'screen' -and $b.text -eq 'One Tap requires a real native project.') $bd)
    [void](Check 'G2' 'submit is disabled with no project' (((Dom $submitBtnJs) -as [string]) -match '"d":true'))
    [void](Leave-OneTap-Screen)


    # --- group 1: create the real-footage project at the modal default rate
    Stage 'G1 create project'
    $startRate = '30000/1001'
    if ($ProjectRate -ne 'auto') { $startRate = $ProjectRate }
    if (-not (New-Project $startRate 'initial')) { Fatal 'cannot create the real-footage project' }
    $st = Status-Text
    Say ('status: ' + $st)
    [void](Check 'G1' 'fresh project is unsaved at rev 0' (($st -match 'rev 0') -and ($st -match 'unsaved changes')))
    $pEmpty = Json (Protect-Snapshot)
    [void](Check 'G3' 'protection toggle is disabled before any clip exists' ($pEmpty -and $pEmpty.found -eq $true -and $pEmpty.disabled -eq $true) ([string]($pEmpty | ConvertTo-Json -Compress)))

    # A brand-new project has no path: Save As is what makes every later reopen real.
    Stage 'G1 save project through the native dialog'
    $projectJsonA = Join-Path $runProject 'project-a.json'
    if (-not (Uia-Invoke $script:appEl 'Save As')) { Fatal 'Save As unreachable' }
    if (-not (Pick-File $projectJsonA 'save')) { Fatal 'Save As native dialog flow failed' }
    [void](Wait-Saved)
    [void](Check 'PRE' 'project A saved through the native Save dialog' ((Status-Text) -match 'project-a\.json'))

    # The product navigation is strict: a Home button exists only on the empty
    # Studio, and Import and One Tap are reachable only from Home. The honest
    # user route for every screen hop is: Save, Close, Home, then reopen from
    # Home through the top-bar Open (the screen stays Home with the project open).
    Stage 'G2 eligibility with zero media'
    if (-not (Close-Project)) { Fatal 'Close unreachable before the zero-media check' }
    if (-not (Go-Home)) { Fatal 'Home unreachable after close' }
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable before the zero-media check' }
    if (-not (Pick-File $projectJsonA 'open')) { Fatal 'reopen failed before the zero-media check' }
    # The adopted state arrives asynchronously after the dialog closes; poll
    # the authoritative top-bar status instead of racing it.
    $okO = Wait-StatusMatch 'project-a\.json'
    $stO = Status-Text
    [void](Check 'PRE' 'saved project reopened through the native Open dialog while staying on Home' ($okO -and ($stO -match 'rev 0')) ([string]$stO))
    if (-not (Open-OneTap-Screen)) { Fatal 'One Tap unreachable (zero media)' }
    $b = Banner-Read
    $bd = Banner-Describe $b
    [void](Check 'G2' 'zero-media eligibility message is the model text' ($b.scope -eq 'screen' -and $b.text -eq 'Please import media into the project before running One Tap.') $bd)
    [void](Check 'G2' 'submit is disabled with zero media' (((Dom $submitBtnJs) -as [string]) -match '"d":true'))
    if (-not (Leave-OneTap-Screen)) { Fatal 'cannot leave the zero-media One Tap screen' }

    # --- group 1: import the owner source and read the rate the UI reports
    Stage 'G1 import source-1'
    if (-not (Uia-Invoke $script:appEl 'Import Footage')) { Fatal 'Import Footage unreachable' }
    [void](Check 'G1' 'Import screen visible' (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 12))
    if (-not (Start-Import $sources[0].path)) { Fatal 'import dialog failed for source-1' }
    [void](Check 'G1' 'first import reached a terminal state' (Wait-ImportTerminal $ImportTimeoutSec))
    $imp1 = Import-Done
    $script:obs['import_probe'] = (Import-Job-Text)
    [void](Check 'G1' 'first import reported Done with imported files' $imp1 ([string]$script:obs['import_probe']))
    $script:obs['sources_used'] = 1
    $script:obs['sources_used_keys'] = @([string]$sources[0].key)
    if ($sources.Count -gt 1) {
        Skip 'G1' ('multi-source One Tap plan across all ' + $sources.Count + ' configured sources') ('this harness imports only ' + [string]$sources[0].key + ', so sources_used=1 of source_count=' + $sources.Count + '; no multi-source plan is exercised and none is claimed. The rate-match re-import below uses the same single source.')
    }
    [void](Uia-Invoke $script:appEl 'Done')
    [void](DomWait $studioJs 20)
    $meta = Media-Meta
    $script:obs['media_meta_probe'] = $meta
    $mm = @((Json $meta) | Where-Object { $_ })
    if ($mm.Count -lt 1) { Fatal 'the UI reports no media metadata for the imported source' }
    $footageRate = ([string]$mm[0].num) + '/' + ([string]$mm[0].den)
    Say ('footage rate reported by the UI: ' + $footageRate)
    [void](Check 'PRE' 'the UI reports a supported sequence rate for the footage' ($supportedRates -contains $footageRate) ([string]$footageRate))

    $currentRate = $startRate
    if ($ProjectRate -eq 'auto' -and $footageRate -ne '' -and $footageRate -ne $startRate) {
        # A user who sees their footage rate recreates the project to match it:
        # a mismatched pair can leave the planner zero candidates, which is a
        # fixture fact and must not be reported as product behavior. A fresh
        # file path also avoids the native Save As overwrite prompt.
        Stage ('G1 recreate project to match the footage rate ' + $footageRate)
        if (-not (Close-Project)) { Fatal 'Close before the rate match failed' }
        if (-not (Go-Home)) { Fatal 'Home unreachable after close' }
        if (-not (New-Project $footageRate 'matched')) { Fatal ('cannot recreate the project at ' + $footageRate) }
        $currentRate = $footageRate
        $projectJsonA = Join-Path $runProject 'project-a2.json'
        if (-not (Uia-Invoke $script:appEl 'Save As')) { Fatal 'Save As unreachable after the rate match' }
        if (-not (Pick-File $projectJsonA 'save')) { Fatal 'Save As dialog failed after the rate match' }
        [void](Wait-Saved)
        [void](Check 'PRE' 'matched project saved to its own file' ((Status-Text) -match 'project-a2\.json'))
        if (-not (Close-Project)) { Fatal 'Close unreachable after the matched save' }
        if (-not (Go-Home)) { Fatal 'Home unreachable before the matched import' }
        if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable before the matched import' }
        if (-not (Pick-File $projectJsonA 'open')) { Fatal 'reopen failed before the matched import' }
        if (-not (Uia-Invoke $script:appEl 'Import Footage')) { Fatal 'Import Footage unreachable after the rate match' }
        if (-not (Start-Import $sources[0].path)) { Fatal 'import dialog failed after the rate match' }
        [void](Check 'G1' 're-import into the matched project reached Done' (Import-Done))
        [void](Uia-Invoke $script:appEl 'Done')
        [void](DomWait $studioJs 20)
    }
    $projectGrid = Grid-Flicks $currentRate
    $script:obs['project_rate'] = $currentRate
    $script:obs['project_grid_flicks'] = $projectGrid
    $script:obs['project_grid_equals_fallback'] = ($projectGrid -eq $fallbackFlicks)
    Say ('project A rate ' + $currentRate + ' grid ' + $projectGrid + ' flicks (fallback ' + $fallbackFlicks + ')')


    # The busy-gate strings exist in the model but cannot be shown through this
    # build's navigation: the Import screen has no Back, leaving it for Home
    # requires closing the project (which changes the banner to the no-project
    # eligibility text), and the applied-and-refreshed auto-navigation closes
    # the One Tap form before an undismissed result could be revisited. These
    # rows are honest skips, recorded instead of faked.
    Skip 'G2' 'busy gate: running import blocks One Tap submission' 'unreachable through product navigation: while an import runs, the One Tap screen cannot be reached with the project open, and closing it first switches the refusal to the no-project message'
    Skip 'G2' 'busy gate: undismissed result blocks a new generation' 'unreachable through product navigation: the applied-and-refreshed result auto-navigates to Studio and cannot return to the form without a close/reopen cycle that ends the job session'


    # Lattice gate: with source rate == sequence rate M is 1 and the style cap
    # governs; a mismatch can make M exceed the analyzer's 8 s ceiling, which
    # yields zero candidates. That is a fixture fact, never a product result.
    #
    # available_source_seconds is derived from the media bin's own per-item
    # "(N frames . num/den fps)" text. Run 3 recorded 0 here while the same
    # screen's earlier probe had reported 1359 frames at 30000/1001, and the
    # operands were never recorded, so the ledger could not distinguish a failed
    # cast from a second read that saw 0 frames. Both reads and every operand
    # pair are now recorded, and the second read is bounded-waited so a
    # not-yet-populated frame count cannot silently become 0. This instruments
    # the harness's own measurement; it assumes and gates no product behaviour.
    $metaRaw2 = ''
    $metaAll = @()
    $metaDeadline = (Get-Date).AddSeconds($MediaMetaWaitSec)
    while ($true) {
        $metaRaw2 = [string](Media-Meta)
        $metaAll = @((Json $metaRaw2) | Where-Object { $_ })
        $ready = ($metaAll.Count -ge 1)
        foreach ($m in $metaAll) { if ([int64]$m.frames -le 0) { $ready = $false } }
        if ($ready) { break }
        if ((Get-Date) -ge $metaDeadline) { break }
        Start-Sleep -Milliseconds 500
    }
    $script:obs['media_meta_first_read_raw'] = [string]$meta
    $script:obs['media_meta_second_read_raw'] = $metaRaw2
    $script:obs['media_meta_wait_sec'] = [int]$MediaMetaWaitSec
    $latticeOk = $true
    $availSeconds = [int64]0
    $pParts = $currentRate.Split('/')
    $pNum = [int64]$pParts[0]
    $pDen = [int64]$pParts[1]
    $capFrames = FloorDiv ([int64](3 * $pNum)) $pDen
    $latticeList = @()
    $availTrace = @()
    foreach ($m in $metaAll) {
        $sn = [int64]$m.num
        $sd = [int64]$m.den
        $fr = [int64]$m.frames
        $M = Rate-Lattice $sn $sd $pNum $pDen
        $latticeList += @{ src = ([string]$sn + '/' + [string]$sd); M = $M; cap = $capFrames; frames = $fr }
        if ($M -lt 1 -or $M -gt $capFrames) { $latticeOk = $false }
        $secs = FloorDiv ($fr * $sd) $sn
        $availSeconds += $secs
        # The exact operand pair, so a 0 can never again be ambiguous.
        $availTrace += @{ frames = $fr; num = $sn; den = $sd; product = ($fr * $sd); seconds = $secs; raw = [string]$m.raw }
    }
    $script:obs['lattice'] = $latticeList
    $script:obs['available_source_seconds'] = $availSeconds
    $script:obs['available_seconds_trace'] = $availTrace
    Say ('lattice steps: ' + (($latticeList | ForEach-Object { $_.src + ' -> M=' + $_.M }) -join '; ') + ' cap=' + $capFrames)
    Say ('available source seconds: ' + $availSeconds + ' from ' + $metaAll.Count + ' media item(s)')
    [void](Check 'G1' 'every source rate can produce candidates at the project rate' $latticeOk ('cap=' + $capFrames))
    # A 0 here means no usable source duration could be derived, so the harness
    # must not go on to submit a target its own arithmetic says is unsupported.
    $availOk = ($metaAll.Count -ge 1 -and $availSeconds -gt 0)
    [void](Check 'G1' 'the media bin reports a usable source duration to plan against' $availOk ('items=' + $metaAll.Count + ' availableSeconds=' + $availSeconds))
    if (-not $latticeOk) {
        Block 'G1' 'real One Tap on this fixture' ('fixture prerequisite unmet: the lattice step exceeds the Highlight cap at project rate ' + $currentRate + ', so the planner would report zero candidates. Never submitted, because no-candidates is not acceptance.')
        Block 'G2' 'submission gates on an eligible project' 'requires a One Tap that can actually be submitted on this fixture'
        Block 'G3' 'all protection rows' 'no clips to protect: group 1 could not run on this fixture'
        Block 'G4' 'all pin rows' 'no clips to pin: group 1 could not run on this fixture'
    } elseif (-not $availOk) {
        Block 'G1' 'real One Tap on this fixture' ('prerequisite unmet: available_source_seconds=' + $availSeconds + ' from ' + $metaAll.Count + ' media item(s), so no target duration can be derived. This is a harness-side measurement gap recorded against the fixture, NOT a product result; the operand pairs are in obs.available_seconds_trace and both media reads are in obs.media_meta_first_read_raw / media_meta_second_read_raw.')
        Block 'G2' 'submission gates on an eligible project' 'requires a One Tap that can actually be submitted on this fixture'
        Block 'G3' 'all protection rows' 'no clips to protect: group 1 could not run on this fixture'
        Block 'G4' 'all pin rows' 'no clips to pin: group 1 could not run on this fixture'
    }
    # Groups 1-4 all depend on a real applied plan, so they run only when the
    # fixture can both produce candidates and supply a derivable duration.
    $g1CanRun = ($latticeOk -and $availOk)

    # --- groups 1 and 2: reopen from Home so the One Tap session is reachable
    $clipCount = 0
    $sm = $null
    $revAfterApply = -1
    if ($g1CanRun) {
        Stage 'G1 save, close and reopen so Home can reach One Tap'
        if (-not (Uia-Invoke $script:appEl 'Save')) { Fatal 'Save unreachable before the reopen' }
        [void](Wait-Saved)
        if (-not (Close-Project)) { Fatal 'Close unreachable before the One Tap session' }
        if (-not (Go-Home)) { Fatal 'Home unreachable for the One Tap session' }
        if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable before One Tap' }
        if (-not (Pick-File $projectJsonA 'open')) { Fatal 'reopen failed before One Tap' }
        $okO2 = Wait-StatusMatch ([regex]::Escape((Split-Path -Leaf $projectJsonA)))
        $stO2 = Status-Text
        [void](Check 'G1' 'the project reopened from Home at rev 0 and saved' ($okO2 -and ($stO2 -match 'rev 0') -and ($stO2 -match 'saved') -and ($stO2 -notmatch 'unsaved')) ([string]$stO2))

        Stage 'G1 real One Tap submission (double click, dedup proven by effect)'
        if (-not (Open-OneTap-Screen)) { Fatal 'One Tap unreachable before submit' }
        [void](Check 'G1' 'empty timeline gives the initial One Tap form' (DomWait "(()=>{const h=document.querySelector('.Screen h2');return !!h&&h.textContent.trim()==='One Tap'})()" 12))
        $gb = [string](Dom $submitBtnJs)
        [void](Check 'G1' 'submit is enabled and unblocked for an eligible project' ($gb -match '"t":"Generate","d":false') ([string]$gb))
        $bSub = Banner-Read
        [void](Check 'G1' 'no banner blocks an eligible submission, in-screen or app-level' ($bSub.scope -eq 'none') (Banner-Describe $bSub))
        [void](Check 'G1' 'Highlight style radio selected through the real DOM' (((Dom-Click-Radio 'Highlight') -as [string]) -like 'clicked*'))
        [void](Check 'G1' 'Custom duration radio reveals the seconds input' ((((Dom-Click-Radio 'Custom') -as [string]) -like 'clicked*') -and (DomWait "!!document.querySelector('.Screen input[type=number]')" 8)))
        $target = $TargetSeconds
        if ($target -le 0) {
            $target = [int](FloorDiv $availSeconds ([int64]4))
            if ($target -gt 30) { $target = 30 }
            # Clamping up to 6 is legitimate only because $availOk above has
            # already proven availSeconds > 0. Run 3 clamped a derived 0 up to 6
            # and then reported PASS for 'set:6', which read as a supported
            # request when nothing supported it.
            if ($target -lt 6) { $target = 6 }
        }
        if ($target -gt $availSeconds) {
            Fatal ('the requested target ' + $target + ' s exceeds the derived usable source ' + $availSeconds + ' s; refusing to submit a request this fixture cannot support')
        }
        $script:obs['target_seconds'] = $target
        $script:obs['target_seconds_source'] = $(if ($TargetSeconds -gt 0) { 'parameter' } else { 'derived-from-available_source_seconds' })
        $setDur = Dom-Set-Value "document.querySelector('.Screen input[type=number]')" ([string]$target)
        [void](Check 'G1' ('custom target set to ' + $target + ' seconds and read back') ($setDur -eq ('set:' + $target)) ([string]$setDur))
        $revBefore = Revision-From-Status (Status-Text)
        $script:obs['onetap_rev_before'] = $revBefore
        # Two clicks in ONE evaluation tick, which is the only way to present the
        # store's submitLock with a genuine same-tick double submission.
        #
        # These keys used to be named enabledBeforeFirst/enabledBeforeSecond
        # while holding b.disabled, so "false" meant ENABLED. That inverted name
        # led the first audit to conclude the button was disabled and that no job
        # was ever submitted; the product had in fact applied the plan. The keys
        # now say what they hold.
        #
        # They are recorded as CONTEXT ONLY and are deliberately not asserted on.
        # Both samples are taken inside one synchronous tick, before React can
        # re-render, so they cannot differ for any product behaviour; and a
        # .click() on a disabled button is a browser no-op, so button state can
        # never be the dedup proof. The dedup proof is by effect, below.
        $dblJs = '(()=>{const b=[...document.querySelectorAll(".Screen .Button")].find(x=>x.textContent.trim()==="Generate");' +
            'if(!b)return "missing";const d1=b.disabled;b.click();const d2=b.disabled;b.click();' +
            'return JSON.stringify({disabledBeforeFirst:d1,disabledBeforeSecond:d2,' +
            'note:"both sampled in one synchronous tick; context only, not the dedup proof"})})()'
        $dbl = [string](Dom $dblJs)
        Say ('double click button state (context only): ' + $dbl)
        $script:obs['double_click'] = $dbl
        $script:obs['double_click_clicks_dispatched'] = 2
        $term = Generation-WaitTerminal $GenerationTimeoutSec
        Say ('generation terminal: ' + $term.state + ' | summary: ' + $term.line + ' | bannerScope: ' + $term.bannerScope + ' | inFlightSeen: ' + $term.inFlightSeen + ' | waited: ' + $term.waitedSec + 's')
        $script:obs['generation'] = $term
        # 'navigated-Done' IS success. OneTap.tsx:66-73 unmounts this panel when
        # it applies the plan and auto-navigates to Studio, so 'Done' can never
        # be sampled for a successful run -- the blind spot that made run 3
        # report state='timeout' after burning its full 1800 s ceiling.
        $genOk = ($term.state -eq 'Done' -or $term.state -eq 'navigated-Done')
        [void](Check 'G1' 'the real One Tap job reached a terminal applied state' $genOk ('state=' + $term.state + ' inFlightSeen=' + $term.inFlightSeen + ' waitedSec=' + $term.waitedSec))
        [void](Check 'G1' 'no error banner anywhere in the UI after the applied plan' ($term.bannerScope -eq 'none') ([string]$term.bannerDetail))
        if ($term.line -match '(\d+) clips, (\d+) of (\d+) frames') {
            $sm = @{ clips = [int64]$matches[1]; achieved = [int64]$matches[2]; target = [int64]$matches[3] }
        }
        $shortReason = ''
        if ($term.line -match 'shortfall: (\w+)') { $shortReason = $matches[1] }
        $script:obs['onetap_summary'] = $sm
        $script:obs['onetap_summary_source'] = $(if ($sm) { 'panel' } else { 'unavailable-panel-unmounted-by-auto-navigation' })
        $script:obs['shortfall_reason'] = $shortReason
        [void](Check 'G1' 'the applied plan reports real clips and frames, or the panel was provably unmounted by the auto-navigation' $(if ($sm) { ($sm.clips -gt 0 -and $sm.achieved -gt 0) } else { ($term.state -eq 'navigated-Done') }) ('summarySource=' + $script:obs['onetap_summary_source'] + ' line=' + $term.line))
        $nav = DomWait $studioJs 30
        [void](Check 'G1' 'applied and refreshed result navigates to Studio' $nav)
        if (-not $nav) { [void](To-Studio) }
        # An empty or unparsable timeline read must be its own explicit failure.
        # Run 3 recorded timeline_after_apply="" and turned it into clipCount=0
        # with no assertion at all, then did arithmetic on that zero for every
        # later group: Select-Clip -1, an expected length of -1, clips=0, and a
        # cascade of 34 FAILs that described the failed read, not the product.
        $tl = ''
        $tlJson = $null
        $tlAttempt = 0
        for ($tlAttempt = 1; $tlAttempt -le $TimelineReadAttempts; $tlAttempt++) {
            $tl = [string](Timeline-Snapshot)
            $tlJson = Json $tl
            if ($tlJson -and $null -ne $tlJson.n) { break }
            Say ('timeline snapshot unreadable on attempt ' + $tlAttempt + ' of ' + $TimelineReadAttempts + '; retrying')
            Start-Sleep -Milliseconds 800
        }
        Say ('timeline after apply: ' + $tl)
        $script:obs['timeline_after_apply'] = $tl
        $script:obs['timeline_read_attempts'] = $tlAttempt
        $tlReadable = [bool]($tlJson -and $null -ne $tlJson.n)
        [void](Check 'G1' 'the timeline snapshot after apply is readable and parses' $tlReadable ('attempts=' + $tlAttempt + ' raw=' + $(if ($tl) { $tl.Substring(0, [Math]::Min(120, $tl.Length)) } else { '(empty)' })))
        $clipCount = 0
        if ($tlReadable) {
            $clipCount = [int]$tlJson.n
            if ($sm) {
                [void](Check 'G1' 'timeline clip count equals the applied summary count' ($clipCount -eq $sm.clips) ('clips=' + $clipCount + ' summaryClips=' + $sm.clips))
            } else {
                # The panel was unmounted before its summary could be sampled, so
                # the timeline is the only remaining evidence of what applied.
                [void](Check 'G1' 'the applied plan produced a non-empty timeline (panel summary unavailable because the product auto-navigated)' ($clipCount -gt 0) ('clips=' + $clipCount))
            }
        } else {
            Block 'G1' 'timeline clip count equals the applied summary count' ('the timeline snapshot could not be read in ' + $tlAttempt + ' attempt(s), so no clip count is asserted; clip-dependent rows are blocked rather than computed from a guessed zero')
        }
        # Everything below that selects, deletes or counts clips is meaningless
        # without a confirmed non-empty timeline, and asserting it anyway is how
        # one failed read became 34 unrelated FAILs.
        $clipsUsable = ($tlReadable -and $clipCount -gt 0)
        $script:obs['clips'] = $clipCount
        $script:obs['clips_usable'] = $clipsUsable
        $revAfterApply = Revision-From-Status (Status-Text)
        $appliedOnce = ($revAfterApply - $revBefore -eq 1)
        # THE dedup proof, by effect rather than by button state: two clicks were
        # dispatched in one tick and exactly one edit batch was published.
        [void](Check 'G2' 'two same-tick clicks applied exactly one plan: revision advanced by exactly one' $appliedOnce ('clicks=2 rev=' + $revBefore + '->' + $revAfterApply))
        $script:obs['dedup_proof'] = @{ clicks = 2; revBefore = $revBefore; revAfter = $revAfterApply; appliedOnce = $appliedOnce }
        if ($shortReason) { Say ('the plan reported a shortfall: ' + $shortReason) }


        # --- group 1: the timeline is genuinely editable (grid-independent)
        Stage 'G1 editability through a real keyboard edit'
        if (-not $clipsUsable) {
            Block 'G1' 'editability through a real keyboard edit' ('no confirmed clip on the timeline (clips=' + $clipCount + ', readable=' + $tlReadable + '), so there is nothing to select. Blocked instead of driving a -1 selector: with clipCount 0 the undo expectation length===0 is satisfied by an EMPTY timeline, which would report a vacuous PASS for a read that failed.')
        }
        $sel = $false
        if ($clipsUsable) { $sel = Select-Clip ($clipCount - 1) }
        [void](Check 'G1' 'last clip selected by a real clip click' $sel)
        $revDel0 = Revision-From-Status (Status-Text)
        if ($clipsUsable) { [void](Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',code:'Delete',bubbles:true}))") }
        $okDel = $false
        if ($clipsUsable) { $okDel = DomWait ('(()=>{return document.querySelectorAll(".TimelineClip").length===' + ($clipCount - 1) + '})()') 20 }
        $revDel1 = Revision-From-Status (Status-Text)
        [void](Check 'G1' 'Delete removed one clip and advanced the revision' ($clipsUsable -and $okDel -and $revDel1 - $revDel0 -eq 1) ('clipsUsable=' + $clipsUsable + ' rev=' + $revDel0 + '->' + $revDel1))
        [void](Check 'G1' 'status offers undo after the manual edit' ($clipsUsable -and ((Status-Text) -match 'undo:yes')))
        if ($clipsUsable -and -not (Uia-Invoke $script:appEl 'Undo')) { Fail-Fatal 'Undo button unreachable' }
        $okUndo = $false
        if ($clipsUsable) { $okUndo = DomWait ('(()=>{return document.querySelectorAll(".TimelineClip").length===' + $clipCount + '})()') 20 }
        $revDel2 = Revision-From-Status (Status-Text)
        # $clipsUsable is part of every condition below: without it the expected
        # length is 0 and an empty timeline satisfies it, which is a vacuous pass.
        [void](Check 'G1' 'Undo restored the applied timeline exactly' ($clipsUsable -and $okUndo))
        [void](Check 'G1' 'manual edit and undo are both revision-checked state changes' ($clipsUsable -and $okDel -and $okUndo -and $revDel1 -ne $revDel0 -and $revDel2 -ne $revDel1) ('rev=' + $revDel1 + '->' + $revDel2))
        [void](Test-UiResponsive 'after delete and undo')
        Skip 'G1' 'manual split and edge trim prove a one-frame step' 'known product defect: the manual keys step the gcd of clip lengths, not one frame (separate product fix in review); asserting them here would report a fixture artifact as acceptance'

        # --- group 3: protection
        Stage 'G3 protect / unprotect with visible lock'
        $p0 = Json (Protect-Snapshot)
        [void](Check 'G3' 'protection toggle is disabled with no selection' ($p0 -and $p0.disabled -eq $true) ([string]$p0))
        [void](Check 'G3' 'the blocked reason is the model decision' ($p0 -and $p0.help -eq 'Select a clip to protect or unprotect it.') ([string]($p0.help)))
        [void](Select-Clip 0)
        $p1 = Json (Protect-Snapshot)
        [void](Check 'G3' 'toggle becomes ready for an unprotected clip' ($p1 -and $p1.disabled -eq $false -and $p1.text -eq 'Protect') ([string]($p1 | ConvertTo-Json -Compress)))
        [void](Check 'G3' 'ready description is the model text' ($p1.help -like 'Protect the selected clip*'))
        $revP0 = Revision-From-Status (Status-Text)
        [void](Check 'G3' 'protect click went through the real control' ((Dom-Click 'document.querySelector(`button[aria-describedby="protect-help"]`)') -eq 'clicked'))
        $lockJs = '(()=>{const c=document.querySelectorAll(".TimelineClip")[0];const l=c&&c.querySelector(".TimelineClip-lock");return !!(l&&l.getAttribute("aria-label")==="Protected clip"&&c.title.includes(" \u00B7 protected"))})()'
        [void](Check 'G3' 'the visible lock appears on the protected clip' (DomWait $lockJs 15))
        $tlP = Json (Timeline-Snapshot)
        [void](Check 'G3' 'the lock belongs to exactly that clip' ($tlP -and @($tlP.locks).Count -eq 1 -and @($tlP.locks)[0] -eq 0) ([string]($tlP | ConvertTo-Json -Compress)))
        $revP1 = Revision-From-Status (Status-Text)
        [void](Check 'G3' 'protecting advanced the revision by exactly one' ($revP1 - $revP0 -eq 1) ('rev=' + $revP0 + '->' + $revP1))
        $p2 = Json (Protect-Snapshot)
        [void](Check 'G3' 'the toggle flips to Unprotect from host state' ($p2.text -eq 'Unprotect') ([string]$p2.text))
        [void](Check 'G3' 'unprotect description is the model text' ($p2.help -like 'Unprotect the selected clip*'))
        [void](Dom-Click 'document.querySelector(`button[aria-describedby="protect-help"]`)')
        $noLock = '(()=>{const c=document.querySelectorAll(".TimelineClip")[0];return !c.querySelector(".TimelineClip-lock")&&!c.title.includes(" \u00B7 protected")})()'
        [void](Check 'G3' 'unprotecting removes the visible lock' (DomWait $noLock 15))
        $revP2 = Revision-From-Status (Status-Text)
        [void](Check 'G3' 'unprotecting advanced the revision by exactly one' ($revP2 - $revP1 -eq 1) ('rev=' + $revP1 + '->' + $revP2))
        $protIdx = @(0)
        if ($clipCount -ge 3) { $protIdx = @(0, 2) }
        foreach ($ix in $protIdx) {
            [void](Select-Clip $ix)
            [void](Dom-Click 'document.querySelector(`button[aria-describedby="protect-help"]`)')
            [void](Check 'G3' ('clip ' + $ix + ' protected again for the persistence round') (DomWait ('(()=>{const c=document.querySelectorAll(".TimelineClip")[' + $ix + '];const l=c&&c.querySelector(".TimelineClip-lock");return !!(l&&c.title.includes(" \u00B7 protected"))})()') 15))
        }
        $tlP2 = Json (Timeline-Snapshot)
        [void](Check 'G3' 'protected and unprotected clips stay distinguishable' ($tlP2 -and (@($tlP2.locks) -join ',') -eq ($protIdx -join ',')) ('locks=' + $(if ($tlP2) { @($tlP2.locks) -join ',' } else { 'unreadable' })))
        $titleProt = @()
        if ($tlP2) { $titleProt = @($tlP2.titleProt) }
        [void](Check 'G3' 'every protected clip title carries the protected marker' (@($titleProt | Where-Object { $_ -eq $true }).Count -eq $protIdx.Count))

        # --- group 4: pins
        Stage 'G4 whole-clip pin, overlap and individual unpin'
        $pin0 = Json (Pin-Snapshot)
        [void](Check 'G4' 'pins section is present in Studio' ($pin0 -ne $null))
        [void](Check 'G4' 'a project with no pins says so' ($pin0 -and $pin0.empty -eq $true))
        [void](Select-Clip 0)
        $pinA = Json (Pin-Snapshot)
        [void](Check 'G4' 'the clip pin button offers a whole-clip pin for the selection' ($pinA -and $pinA.clipBtn -and $pinA.clipBtn.t -eq 'Pin clip range') ([string]($pinA.clipBtn | ConvertTo-Json -Compress)))
        $revPin0 = Revision-From-Status (Status-Text)
        [void](Dom-Click (Pin-Clip-Button-Js))
        [void](Check 'G4' 'whole-clip pin row appears' (DomWait ('(()=>{return document.querySelectorAll(`' + $pinSectionSel + ' ul[aria-label="Pinned ranges list"] li`).length===1})()') 15))
        $pin1 = Json (Pin-Snapshot)
        $row1 = @($pin1.rows)[0]
        $wholeStartF = [int64](-1)
        $wholeEndF = [int64](-1)
        $labelForm = 'flicks'
        if ($row1.frames) { $labelForm = 'frames'; $wholeStartF = [int64]$row1.frames[0]; $wholeEndF = [int64]$row1.frames[1] }
        elseif ($row1.flicks) { $wholeStartF = [int64]$row1.flicks[0]; $wholeEndF = [int64]$row1.flicks[1] }
        $script:obs['pin_whole'] = @{ form = $labelForm; start = $wholeStartF; end = $wholeEndF; row = ($row1 | ConvertTo-Json -Compress) }
        [void](Check 'G4' 'the whole-clip pin shows a visible range' ($wholeEndF -gt $wholeStartF) ('form=' + $labelForm + ' label=' + [string]$row1.txt))
        [void](Check 'G4' 'clip start 0 pins from the timeline start' ($wholeStartF -eq 0))
        [void](Check 'G4' 'the button flips to Unpin clip range because the host holds exactly this pin' ($pin1.clipBtn.t -eq 'Unpin clip range') ([string]$pin1.clipBtn.t))
        [void](Check 'G4' 'the row offers its own unpin control by accessible name' ($row1.unpinPrefix -eq $true))
        $revK1 = Revision-From-Status (Status-Text)
        [void](Dom-Click (Pin-Clip-Button-Js))
        [void](Check 'G4' 'the clip button unpins the pin the host reports as exact' (DomWait ('(()=>{return document.querySelectorAll(`' + $pinSectionSel + ' ul[aria-label="Pinned ranges list"] li`).length===0})()') 15))
        $revK1a = Revision-From-Status (Status-Text)
        [void](Dom-Click (Pin-Clip-Button-Js))
        [void](Check 'G4' 're-pinning restores exactly one whole-clip pin row' (DomWait ('(()=>{return document.querySelectorAll(`' + $pinSectionSel + ' ul[aria-label="Pinned ranges list"] li`).length===1})()') 15))
        $pin1b = Json (Pin-Snapshot)
        [void](Check 'G4' 'the restored row matches the first pin exactly' (@($pin1b.rows).Count -eq 1 -and ((@($pin1b.rows)[0] | ConvertTo-Json -Compress) -eq ($row1 | ConvertTo-Json -Compress))))
        $revK1b = Revision-From-Status (Status-Text)
        [void](Check 'G4' 'pin, unpin and re-pin each advanced the revision by exactly one' ($revK1 - $revPin0 -eq 1 -and $revK1a - $revK1 -eq 1 -and $revK1b - $revK1a -eq 1) ('rev=' + $revPin0 + '->' + $revK1 + '->' + $revK1a + '->' + $revK1b))
        $revK1 = $revK1b
        # Typed range inside the first clip. Frames are derived from the known
        # project grid, never from whatever label form the row happened to print.
        $fa = [int64]1
        $fb = [int64]3
        $insideFlicks = $fb * $projectGrid
        [void](Check 'G4' 'the typed frames lie inside the pinned clip (exact integer check)' ($insideFlicks -le $wholeEndF) ('frames ' + $fa + '-' + $fb + ' = ' + $insideFlicks + ' flicks vs clip end ' + $wholeEndF))
        [void](Check 'G4' 'frame inputs are usable because the grid is known' ($pin1.inputs.Count -eq 2 -and $pin1.inputs[0].d -eq $false))
        $s0 = Pin-Set-Input 0 ([string]$fa)
        $s1 = Pin-Set-Input 1 ([string]$fb)
        [void](Check 'G4' ('frame inputs typed with the React-aware setter (' + $fa + ',' + $fb + ')') ($s0 -eq ('set:' + $fa) -and $s1 -eq ('set:' + $fb)) ([string]$s0 + ' ' + [string]$s1))
        $pin2 = Json (Pin-Snapshot)
        [void](Check 'G4' 'Pin frames is ready for a valid typed range' ($pin2.rangeBtn.d -eq $false) ([string]($pin2.rangeBtn | ConvertTo-Json -Compress)))
        [void](Dom-Click (Pin-Range-Button-Js))
        [void](Check 'G4' ('a typed frame pin reads back as frames ' + $fa + '-' + $fb) (DomWait ('(()=>{const r=[...document.querySelectorAll(`' + $pinSectionSel + ' ul li`)];return r.length===2&&/frames ' + $fa + '-' + $fb + '(?![0-9])/.test(r.map(x=>x.textContent.replace(/[\u2013]/g,"-")).join("|"))})()') 15))
        $pin3 = Json (Pin-Snapshot)
        $revK2 = Revision-From-Status (Status-Text)
        [void](Check 'G4' 'the typed pin advanced the revision by exactly one' ($revK2 - $revK1 -eq 1) ('rev=' + $revK1 + '->' + $revK2))
        [void](Check 'G4' 'overlapping pins are marked as overlapping' (@($pin3.rows | Where-Object { $_.overlap }).Count -ge 2) ('rows=' + (@($pin3.rows | ForEach-Object { $_.txt }) -join ' / ')))
        [void](Check 'G4' 'a pin that cuts a clip states the partial freeze effect' ($pin3.partial -eq $true))
        $rowTyped = @($pin3.rows | Where-Object { $_.unpinFrames -and [int64]$_.unpinFrames[0] -eq $fa })
        [void](Check 'G4' 'the typed row carries its own unpin control' (@($rowTyped).Count -eq 1))
        if (@($rowTyped).Count -eq 1) {
            $unSel = '(()=>{const r=[...document.querySelectorAll(`' + $pinSectionSel + ' ul li`)];const k=' + [int64]$pin3.rows.IndexOf(@($rowTyped)[0]) + ';return r[k]?r[k].querySelector("button"):null})()'
            [void](Dom-Click $unSel)
            [void](Check 'G4' 'individual unpin removed exactly that range' (DomWait ('(()=>{const r=[...document.querySelectorAll(`' + $pinSectionSel + ' ul li`)];return r.length===1&&!/frames ' + $fa + '-' + $fb + '/.test(r[0].textContent.replace(/[\u2013]/g,"-"))})()') 15))
            $pin4 = Json (Pin-Snapshot)
            $surv = @($pin4.rows)[0]
            $sameWhole = $false
            if ($surv.frames) { $sameWhole = ([int64]$surv.frames[0] -eq $wholeStartF -and [int64]$surv.frames[1] -eq $wholeEndF) }
            elseif ($surv.flicks) { $sameWhole = ([int64]$surv.flicks[0] -eq $wholeStartF -and [int64]$surv.flicks[1] -eq $wholeEndF) }
            [void](Check 'G4' 'the surviving whole-clip pin is unchanged by that unpin' $sameWhole ([string]$surv.txt))
            $revK3 = Revision-From-Status (Status-Text)
            [void](Check 'G4' 'unpin advanced the revision by exactly one' ($revK3 - $revK2 -eq 1) ('rev=' + $revK2 + '->' + $revK3))
            $revK1 = $revK3
        }
        # Refusals are observable and must not touch state.
        [void](Pin-Set-Input 0 ([string]$fa))
        [void](Pin-Set-Input 1 ([string]($fa + [int64]1000000)))
        $pin5 = Json (Pin-Snapshot)
        [void](Check 'G4' 'a range past the timeline end is refused with the model reason' ($pin5.rangeBtn.d -eq $true -and $pin5.notice -eq 'The range extends past the end of the timeline.') ([string]$pin5.notice))
        $revK4 = Revision-From-Status (Status-Text)
        [void](Check 'G4' 'a refused range creates no revision' ($revK4 -eq $revK1) ('rev=' + $revK1 + '->' + $revK4))
        [void](Pin-Set-Input 1 ([string]($fa - 1)))
        $pin6 = Json (Pin-Snapshot)
        [void](Check 'G4' 'an inverted range is refused with the model reason' ($pin6.rangeBtn.d -eq $true -and $pin6.notice -eq 'The end frame must be after the start frame.') ([string]$pin6.notice))
        [void](Pin-Set-Input 0 '')
        [void](Pin-Set-Input 1 '')
    }

    # --- groups 3/4 persistence and group 5 in the real-footage project
    $gridProvedInA = $false
    if ($g1CanRun) {
        Stage 'G3/G4 save, close and reopen the real-footage project'
        if (-not (Uia-Invoke $script:appEl 'Save')) { Fatal 'Save unreachable before the reopen' }
        [void](Wait-Saved)
        [void](Check 'G3' 'the edited project saved to its own file' (((Status-Text) -match 'saved') -and ((Status-Text) -notmatch 'unsaved')))
        $factsA = Get-Project-Facts $projectJsonA
        $script:obs['project_a_facts_before_reopen'] = $factsA
        [void](Check 'PRE' 'saved project A carries the host sequence rate' ($factsA -and $factsA.rate -eq $currentRate) ([string]($factsA.rate)))
        if ($factsA) {
            [void](Check 'G3' 'the saved file carries exactly the protected clips the UI showed' ($factsA.protectedCount -eq $protIdx.Count) ('protected=' + $factsA.protectedCount + ' expected=' + ($protIdx -join ',')))
            [void](Check 'G4' 'the saved file carries the whole-clip pin as integer flicks' (@($factsA.pins).Count -ge 1) ('pins=' + @($factsA.pins).Count))
            if (@($factsA.pins).Count -ge 1) {
                $pf = @($factsA.pins)[0]
                [void](Check 'G4' 'the stored pin endpoints are whole multiples of the project grid' ($pf.start % $projectGrid -eq 0 -and $pf.end % $projectGrid -eq 0) ('start=' + $pf.start + ' end=' + $pf.end + ' grid=' + $projectGrid))
            }
        }
        if (-not (Close-Project)) { Fatal 'Close unreachable before the reopen' }
        # The rate is forgotten on close and re-read from the host on open, so a
        # transient unknown-grid state disables the frame inputs. That window is
        # short; catching it is evidence, missing it is an honest skip.
        if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable for the reopen' }
        if (-not (Pick-File $projectJsonA 'open')) { Fatal 'reopen dialog failed' }
        $transient = DomWait ('(()=>{const i=[...document.querySelectorAll(`' + $pinSectionSel + ' input.StatusMono`)];const n=document.querySelector(`' + $pinSectionSel + ' [role=status]`);return (i.length===2&&(i[0].disabled||i[1].disabled))||!!n})()') 4 80
        if ($transient) {
            [void](Check 'G5' 'frame pins are unavailable until the reopened rate is read' $true)
        } else {
            Skip 'G5' 'transient unknown-rate state right after reopen' 'the host rate read resolved before the next observation; the disabled-input window is not reproducible from the UI'
        }
        $reopened = DomWait ('(()=>{return document.querySelectorAll(".TimelineClip").length===' + $clipCount + '})()') 40
        [void](Check 'G3' 'reopen restores the applied timeline' $reopened)
        $stA = Status-Text
        [void](Check 'G3' 'the reopened project is at rev 0 and saved' (($stA -match 'rev 0') -and ($stA -match 'saved') -and ($stA -notmatch 'unsaved')))
        $tlR = Json (Timeline-Snapshot)
        [void](Check 'G3' 'lock markers survived the reopen on the same clips' ($tlR -and (@($tlR.locks) -join ',') -eq ($protIdx -join ',')) ('locks=' + $(if ($tlR) { @($tlR.locks) -join ',' } else { 'unreadable' })))
        [void](Select-Clip $protIdx[0])
        $pR = Json (Protect-Snapshot)
        [void](Check 'G3' 'the toggle reads Unprotect from the reopened host state' ($pR -and $pR.text -eq 'Unprotect') ([string]($pR.text)))
        $pinR = Json (Pin-Snapshot)
        [void](Check 'G4' 'the pin survived the reopen' ($pinR -and @($pinR.rows).Count -eq 1) ([string]($pinR.rows | ConvertTo-Json -Compress)))
        if ($projectGrid -ne $fallbackFlicks) {
            # The footage itself sits at a rate whose frame differs from the
            # hardcoded fallback, so this project can falsify the grid claim.
            $script:gridRateName = $currentRate
            $endF = [int64]0
            $fr = @((Json (Pin-Snapshot)).rows)[0]
            if ($fr -and $fr.frames) { $endF = [int64]$fr.frames[1] }
            Assert-Authoritative-Grid 'real-footage project' $projectJsonA $projectGrid $endF
            $gridProvedInA = $true
        } else {
            Block 'G5' 'authoritative grid identity on the owner fixture' ('the footage rate ' + $currentRate + ' has a frame of exactly ' + $projectGrid + ' flicks, the same value the manual path hardcodes, so an exact frame label cannot distinguish host rate from fallback; the falsifiable proof runs in the disposable grid project instead')
        }
    }

    # --- group 5 core proof in the disposable grid project
    Stage 'G5 disposable grid project at a falsifiable rate'
    if (-not (New-Project $GridRate 'grid')) { Fatal ('cannot create the ' + $GridRate + ' project') }
    $projectJsonB = Join-Path $runProject 'project-b.json'
    if (-not (Uia-Invoke $script:appEl 'Save As')) { Fatal 'Save As unreachable for the grid project' }
    if (-not (Pick-File $projectJsonB 'save')) { Fatal 'grid project Save As failed' }
    [void](Wait-Saved)
    [void](Check 'PRE' 'grid project saved through the native Save dialog' ((Status-Text) -match 'project-b\.json'))
    # Same strict route: Close, Home, reopen from Home, then the Import screen.
    if (-not (Close-Project)) { Fatal 'Close unreachable before the fixture import' }
    if (-not (Go-Home)) { Fatal 'Home unreachable for the fixture import' }
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable before the fixture import' }
    if (-not (Pick-File $projectJsonB 'open')) { Fatal 'grid project reopen before the fixture failed' }
    if (-not (Uia-Invoke $script:appEl 'Import Footage')) { Fatal 'Import Footage unreachable for the fixture' }
    if (-not (Start-Import $fixture)) { Fatal 'fixture import dialog failed' }
    [void](Check 'G5' 'fixture import reached Done' (Import-Done))
    [void](Uia-Invoke $script:appEl 'Done')
    [void](DomWait $studioJs 20)
    $fxMeta = [string](Media-Meta)
    $script:obs['fixture_meta'] = $fxMeta
    $fm = @((Json $fxMeta) | Where-Object { $_ })
    $fxOk = ($fm.Count -eq 1 -and [int64]$fm[0].frames -eq [int64]$GridFrames -and [int64]$fm[0].num -eq [int64]$GridSourceRate.Split('/')[0] -and [int64]$fm[0].den -eq [int64]$GridSourceRate.Split('/')[1])
    [void](Check 'G5' 'the UI reports the fixture frame count and rate exactly' $fxOk ([string]$fxMeta))
    [void](Dom-Click 'document.querySelectorAll(".MediaItem")[0]')
    [void](Check 'G5' 'Source Monitor shows the fixture with default whole-clip marks' (DomWait "(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.includes('frame 0 /'))})()" 12))
    $revB0 = Revision-From-Status (Status-Text)
    [void](Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE',bubbles:true}))")
    $appended = DomWait '(()=>{return document.querySelectorAll(".TimelineClip").length===1})()' 40
    [void](Check 'G5' 'append through the real key created one clip' $appended)
    $revB1 = Revision-From-Status (Status-Text)
    [void](Check 'G5' 'the append advanced the revision by exactly one' ($revB1 - $revB0 -eq 1) ('rev=' + $revB0 + '->' + $revB1))
    [void](Select-Clip 0)
    [void](Dom-Click (Pin-Clip-Button-Js))
    [void](Check 'G5' 'whole-clip pin created in the grid project' (DomWait ('(()=>{return document.querySelectorAll(`' + $pinSectionSel + ' ul li`).length===1})()') 15))
    $pinB = Json (Pin-Snapshot)
    $bRow = @($pinB.rows)[0]
    [void](Check 'G5' 'the pin divides by the chosen grid before the reopen (client-supplied rate, not getter proof)' ($bRow -and $bRow.frames -and [int64]$bRow.frames[1] -eq $gridExpectFrames) ([string]($bRow.txt)))
    if (-not (Uia-Invoke $script:appEl 'Save')) { Fatal 'Save unreachable before the grid reopen' }
    [void](Wait-Saved)
    [void](Check 'PRE' 'grid project saved after the append and pin' ((Status-Text) -match 'project-b\.json'))
    if (-not (Close-Project)) { Fatal 'Close unreachable before the grid reopen' }
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable for the grid reopen' }
    if (-not (Pick-File $projectJsonB 'open')) { Fatal 'grid reopen dialog failed' }
    [void](Check 'G5' 'grid project reopened with its clip' (DomWait '(()=>{return document.querySelectorAll(".TimelineClip").length===1})()' 40))
    [void](Check 'G5' 'reopened grid project is at rev 0 and saved' (((Status-Text) -match 'rev 0') -and ((Status-Text) -match 'saved')))
    $script:gridRateName = $GridRate
    Assert-Authoritative-Grid 'grid project' $projectJsonB $gridFlicks $gridExpectFrames
    # Second reopen of the same file: the rate must be re-read, never inherited
    # from the earlier project session in this process.
    if (-not (Close-Project)) { Fatal 'Close unreachable before the second grid reopen' }
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable for the second grid reopen' }
    if (-not (Pick-File $projectJsonB 'open')) { Fatal 'second grid reopen dialog failed' }
    [void](DomWait ('(()=>{return document.querySelectorAll(`' + $pinSectionSel + ' ul li`).length>=3})()') 40)
    $pinC2 = Json (Pin-Snapshot)
    $rowCount2 = @($pinC2.rows).Count
    $allFrames = @($pinC2.rows | Where-Object { $_.frames }).Count
    [void](Check 'G5' 'every reopened pin still reads as frames after a second reopen in a new session' ($rowCount2 -ge 3 -and $allFrames -eq $rowCount2) ('rows=' + $rowCount2 + ' frames=' + $allFrames))
    if ($gridProvedInA) {
        Skip 'G5' 'two projects kept distinct grids in one process' 'derived from the per-project grid checks above; recorded here as scope, not as an independent claim'
    } else {
        [void](Check 'G5' 'the grid project rate differs from the owner-footage project rate (so no stale rate could match both)' ($currentRate -ne $GridRate) ($currentRate + ' vs ' + $GridRate))
    }

    # --- C9 observation (not a gate): stale playhead across an in-place Open
    Stage 'C9 observation: stale playhead across an in-place Open switch'
    # Known pre-existing product defect owned by a separate fix task (PR61
    # validation report section 3b): TopBar Open replaces the project without
    # unmounting Timeline, so a playhead position from the previous project can
    # survive the switch. This run only RECORDS the repro; no PASS/FAIL depends
    # on it and no product code is touched here.
    [void](Select-Clip 0)
    [void](Dom "(()=>{for(let i=0;i<500;i++){window.dispatchEvent(new KeyboardEvent('keydown',{key:'.',code:'Period',bubbles:true}))}})()")
    if (-not (Uia-Invoke $script:appEl 'Open' 15)) { Fatal 'Open unreachable for the C9 observation' }
    if (-not (Pick-File $projectJsonA 'open')) { Fatal 'C9 in-place open dialog failed' }
    [void](DomWait ('(()=>{return document.querySelectorAll(".TimelineClip").length===' + $clipCount + '})()') 40)
    $selC9 = Json (Timeline-Snapshot)
    $clipsC9 = [int](Dom 'document.querySelectorAll(".TimelineClip").length')
    [void](Dom "window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',code:'KeyS',bubbles:true}))")
    Start-Sleep -Milliseconds 1200
    $bannerC9 = [string](Dom $bannerJs)
    $revC9c = Revision-From-Status (Status-Text)
    $clipsC9b = [int](Dom 'document.querySelectorAll(".TimelineClip").length')
    $script:obs['c9_repro'] = [pscustomobject]@{
        selection_after_switch = $(if ($selC9) { $selC9.sel } else { 'unreadable' })
        clips_after_switch = $clipsC9
        banner_after_split = $bannerC9
        rev_after_split = $revC9c
        clips_after_split = $clipsC9b
    }
    Say ('C9 observation: sel_after_switch=' + $(if ($selC9) { $selC9.sel } else { '?' }) + ' clips=' + $clipsC9 + '->' + $clipsC9b + ' rev=' + $revC9c + ' banner=' + $bannerC9)
    Skip 'POST' 'C9 stale-playhead carry across in-place Open (observation only)' 'known product defect owned by a separate fix task; repro evidence is in run-summary obs.c9_repro, no gate claimed'

    # --- owner media must be untouched
    Stage 'source immutability'
    $same = $true
    $sameContent = $true
    $perSource = @()
    foreach ($g in $sources) {
        $it = Get-Item -LiteralPath $g.path
        $one = ($it.Length -eq $g.len -and $it.LastWriteTimeUtc.Ticks -eq $g.mtime)
        if (-not $one) { $same = $false }
        $perSource += $one
    }
    # Booleans only: owner names, sizes and times never leave the run directory.
    $script:obs['source_immutable_each'] = $perSource
    # The AFTER witness is written by the harness itself, so it exists even when
    # an outer wrapper dies mid-run. Run 3's wrapper was cancelled, its
    # post-harness snapshot never ran, and the shared witness-after.json on disk
    # turned out to belong to run 2 -- so run 3's immutability was unproven.
    $wAfter = Write-SourceWitness 'after'
    $script:obs['source_witness_after_written'] = $wAfter
    if ($wAfter -and $script:obs['source_witness_before']) {
        # Compare the two run-scoped witnesses by content hash, not just metadata.
        $bPath = Join-Path $RunRoot ([string]$script:obs['source_witness_before'])
        $aPath = Join-Path $RunRoot ([string]$script:obs['source_witness_after'])
        $bDoc = $null
        $aDoc = $null
        try { $bDoc = Get-Content -LiteralPath $bPath -Raw | ConvertFrom-Json } catch { $bDoc = $null }
        try { $aDoc = Get-Content -LiteralPath $aPath -Raw | ConvertFrom-Json } catch { $aDoc = $null }
        if ($bDoc -and $aDoc) {
            $bHashes = @($bDoc.sources | ForEach-Object { [string]$_.sha256 })
            $aHashes = @($aDoc.sources | ForEach-Object { [string]$_.sha256 })
            $sameContent = (($bHashes -join ',') -eq ($aHashes -join ','))
            $script:obs['source_content_hashes_match'] = $sameContent
        } else {
            $sameContent = $false
            $script:obs['source_content_hashes_match'] = 'witness-unreadable'
        }
    } else {
        $sameContent = $false
        $script:obs['source_content_hashes_match'] = 'witness-missing'
    }
    [void](Check 'POST' 'real source media unchanged by the run (length and write time)' $same)
    [void](Check 'POST' 'real source content hashes are identical before and after the run' $sameContent ([string]$script:obs['source_content_hashes_match']))
    [void](Check 'POST' 'a run-scoped after-witness was written by the harness itself' $wAfter ([string]$script:obs['source_witness_after']))
    Say 'B acceptance flow complete: groups 1-5 only, partial coverage by design'
}

foreach ($d in @($RunRoot, $runProject, $runFixture)) {
    New-Item -ItemType Directory -Force -Path $d | Out-Null
}
try {
    Main-Flow
} catch {
    $script:hadError = $true
    Say ('ERROR: ' + $_)
} finally {
    Cleanup
}
$pass = @($script:cases | Where-Object { $_.status -eq 'PASS' }).Count
$skip = @($script:cases | Where-Object { $_.status -eq 'SKIP' }).Count
$block = @($script:cases | Where-Object { $_.status -eq 'BLOCK' }).Count
$script:obs['cases'] = @($script:cases)
$script:obs['cases_pass'] = $pass
$script:obs['cases_fail'] = $script:failures
$script:obs['cases_skip'] = $skip
$script:obs['cases_block'] = $block
$script:obs['groups_covered'] = @('G1', 'G2', 'G3', 'G4', 'G5')
$script:obs['groups_not_covered'] = @('G6', 'G7', 'G8', 'G9', 'G10')
$script:obs['had_error'] = $script:hadError
$script:obs['finished'] = (Get-Date).ToString('s')
$exitCode = 0
if ($script:failures -gt 0 -or $script:hadError) { $exitCode = 1 }
$script:obs['exit_code'] = $exitCode
# PS 5.1 UTF8 adds a BOM that breaks strict JSON readers; write BOM-less.
[System.IO.File]::WriteAllText($script:summaryPath, ($script:obs | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
Say ('summary: ' + $script:summaryPath)
Say ('RESULT: pass=' + $pass + ' fail=' + $script:failures + ' skip=' + $skip + ' block=' + $block + ' hadError=' + $script:hadError + ' exit=' + $exitCode + ' | partial coverage: groups 1-5 only')
exit $exitCode
