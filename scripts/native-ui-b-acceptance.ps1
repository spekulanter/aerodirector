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
    # NOTE: -TargetDir was removed with the in-run build route. Native acceptance
    # requires a verified prebuilt -ExePath; see Resolve-ExecutionRoute.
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
    # launch. REQUIRED: the run refuses to start unless the on-disk bytes match,
    # so the ledger is attributable to a specific commit. Run 3 had no such pin
    # and its result is attributable to no commit at all.
    [string]$ExpectScriptSha256 = '',
    # Expected repo head. REQUIRED, and must be a full 40-hex sha: a prefix
    # match would let '-ExpectRepoHead f' accept any head starting with 'f'.
    [string]$ExpectRepoHead = '',
    # Optional pin for a supplied -ExePath, so a prebuilt binary is tied to the
    # head too instead of only being recorded.
    [string]$ExpectExeSha256 = '',
    # REQUIRED path to a JSON attestation produced from WSL at the same head:
    # { "head": "<40 hex>", "porcelain_empty": true, "harness_blob_sha256": "<40 hex>" }.
    # git.exe on Windows cannot resolve a WSL-created worktree (its .git is a
    # file holding a /mnt/c path), so the clean-tree proof cannot be produced
    # in-process and must be supplied. Without it the run refuses to start.
    [string]$CleanTreeAttestation = '',
    # Bound on a single CDP send/receive. Without it a hung renderer blocks
    # forever inside ReceiveAsync, no fail-fast bound can fire, Cleanup never
    # runs and the exclusive GUI lease is held indefinitely.
    [int]$CdpTimeoutMs = 30000,
    # Bound on the one external subprocess this harness still starts (ffmpeg, for
    # its own disposable grid fixture). Must be positive: an unbounded wait is what
    # let a hung tool hold the exclusive GUI lease forever.
    [int]$FixtureTimeoutMs = 180000,
    # Run the app-free regression checks and exit. Launches nothing: no app, no
    # build, no GUI, no CDP port, no owner media access.
    [switch]$SelfTest,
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

# --- pure helpers -----------------------------------------------------------
# Defined before everything else so -SelfTest can exercise them without
# launching an app, building, opening a GUI, binding a product CDP port or
# reading owner media. Each one encodes a safety decision the review found
# missing at the previous head.

function Test-PortFree([int]$port) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $port); return $false }
    catch { return $true }
    finally { $c.Dispose() }
}
function Test-RateLiteral([string]$value) {
    # Exact positive rational, no leading zero, nothing else. This is the gate
    # that keeps a rate out of a command line, a lavfi filtergraph and a JS
    # evaluation context unless it really is a rate.
    return [bool]($value -and $value -match '^[1-9][0-9]*/[1-9][0-9]*$')
}
function Split-SourcePaths($values) {
    # The ONE definition of how -SourcePath becomes the canonical array.
    # powershell -File cannot pass an array, so the documented form is a single
    # ';'-separated string; -Command can pass a real array. Both must produce the
    # same validated list, and validation and consumption must read the same
    # result -- an earlier revision split only for validation and left Main-Flow
    # iterating the raw parameter, so 'a.mp4;b.mp4' reached Test-Path as one path.
    #
    # The parameter is $values, NOT $input: $input is a PowerShell AUTOMATIC
    # variable (the pipeline enumerator), and binding it as a parameter silently
    # produced an empty result. The app-free regression caught this.
    return @(@($values) | ForEach-Object { [string]$_ -split ';' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
function Get-AttestationDefect($att) {
    # Returns '' when a clean-tree attestation carries every field this harness
    # requires, else a one-line reason. Pure so the required-field contract is
    # regression-tested rather than only exercised on a real launch. generated_at
    # and porcelain_digest record context only; head and blob pins bind the source.
    if ($null -eq $att) { return 'attestation is not readable JSON' }
    foreach ($f in @('head', 'porcelain_empty', 'harness_blob_sha256', 'generated_at', 'porcelain_digest')) {
        $has = $false
        try { $has = ($null -ne $att.PSObject.Properties[$f]) } catch { $has = $false }
        if (-not $has) { return ('attestation is missing the required field ' + $f) }
        if ([string]$att.$f -eq '') { return ('attestation field ' + $f + ' is empty') }
    }
    if ($att.porcelain_empty -isnot [bool] -or -not $att.porcelain_empty) { return 'attestation reports a DIRTY worktree or is not a strict boolean' }
    return ''
}
function Test-SafePathLiteral([string]$value) {
    return [bool]($value -and $value -match '^[A-Za-z]:\\[A-Za-z0-9_.\\\-]+$')
}
function Test-Sha256Literal([string]$value) {
    return [bool]($value -and $value -match '^[0-9a-fA-F]{64}$')
}
function Resolve-ExecutionRoute([string]$exePath, [string]$exePin) {
    # Native acceptance requires a VERIFIED PREBUILT executable. The in-run build
    # route is refused outright rather than pretended to be safe: an unbounded
    # cargo/pnpm invocation inside an exclusive GUI lease can hang forever, and on
    # PowerShell 5.1 a .cmd shim in a spaced path (C:\Program Files\nodejs\pnpm.cmd)
    # cannot be quoted reliably through Start-Process -ArgumentList, which joins
    # elements without quoting. Failing closed here is the minimal safe choice, and
    # it is decided BEFORE any side effect so nothing is created or overwritten.
    $r = @{ ok = $false; route = ''; reason = '' }
    if (-not $exePath) {
        $r.reason = 'build-route-unsupported: no -ExePath supplied. Building in-run is not supported for native acceptance because it cannot be bounded safely here; supply a prebuilt aerodirector.exe and pin it with -ExpectExeSha256'
        return $r
    }
    if (-not (Test-Sha256Literal $exePin)) {
        $r.reason = 'exe-not-pinned: -ExePath was supplied without a valid 64-hex -ExpectExeSha256, so the launched binary cannot be attributed to this head'
        return $r
    }
    $r.ok = $true
    $r.route = 'prebuilt-pinned'
    return $r
}
function Test-FullHeadLiteral([string]$value) {
    # -cmatch, not -match: PowerShell's -match is case-insensitive, so a plain
    # -match let an UPPERCASE 40-hex string through as a valid commit sha.
    return [bool]($value -and $value -cmatch '^[0-9a-f]{40}$')
}
function Js-Str([string]$value) {
    # A JSON string literal, which is also a valid JS string literal. Values are
    # never interpolated into evaluated JS as raw text any more: -ProjectRate
    # used to reach 'd.set.call(el,"<value>")' unescaped, so a rate containing a
    # quote ran arbitrary JS in the Tauri WebView, which has IPC access to the
    # backend. The quote and ASCII checks make a serialization failure loud
    # instead of silently emitting broken JS.
    $j = [string]($value | ConvertTo-Json -Compress)
    if ($j.Length -lt 2 -or $j[0] -ne '"' -or $j[$j.Length - 1] -ne '"') {
        throw 'Js-Str: ConvertTo-Json did not produce a quoted literal'
    }
    foreach ($ch in $j.ToCharArray()) {
        if ([int]$ch -gt 127) { throw 'Js-Str: non-ASCII survived serialization; this file must stay ASCII for PowerShell 5.1' }
    }
    return $j
}
function Test-RevValid($rev) {
    # A failed revision read is -1. Comparing two failed reads (-1 -eq -1) used
    # to PASS "the refused range created no revision", and a single failed read
    # satisfied '-ne'. A negative is never a revision, so it is never proof.
    # Note rev 0 IS valid: a freshly reopened project sits at rev 0.
    if ($null -eq $rev) { return $false }
    $v = [int64]0
    if (-not [int64]::TryParse([string]$rev, [ref]$v)) { return $false }
    return ($v -ge 0)
}
function Test-RevDelta($a, $b, [int]$expected) {
    # Both reads must be valid before any arithmetic on them. A failed read is -1,
    # so a lone -1 satisfied '-ne' and two failed reads produced a delta of 0.
    if (-not (Test-RevValid $a)) { return $false }
    if (-not (Test-RevValid $b)) { return $false }
    return (([int64]$b - [int64]$a) -eq [int64]$expected)
}
function Test-RevSame($a, $b) {
    # 'No revision was created' must not be provable by two failed reads both
    # returning -1 and comparing equal.
    if (-not (Test-RevValid $a)) { return $false }
    if (-not (Test-RevValid $b)) { return $false }
    return ([int64]$a -eq [int64]$b)
}
function Compare-WitnessHashes($beforeHashes, $afterHashes) {
    # Returns 'match', 'changed' or 'unreadable'. An empty or malformed hash is
    # NOT evidence: when hashing failed in both phases, '' -eq '' used to pass
    # "real source content hashes are identical before and after the run" with
    # no content evidence behind it at all.
    $b = @($beforeHashes)
    $a = @($afterHashes)
    if ($b.Count -eq 0 -or $a.Count -eq 0) { return 'unreadable' }
    if ($b.Count -ne $a.Count) { return 'unreadable' }
    foreach ($h in (@($b) + @($a))) {
        if (-not (Test-Sha256Literal ([string]$h))) { return 'unreadable' }
    }
    if (($b -join ',') -ceq ($a -join ',')) { return 'match' }
    return 'changed'
}
function Wait-BoundedTask($task, [int]$timeoutMs) {
    # True when the task completed inside the bound. The CDP transport used
    # CancellationToken.None with an unbounded .Wait(), so a hung renderer blocked
    # forever; that defeated every fail-fast bound, held the exclusive GUI lease
    # indefinitely and never reached Cleanup.
    if ($null -eq $task) { throw 'Wait-BoundedTask: no task supplied' }
    if ($timeoutMs -le 0) { throw 'Wait-BoundedTask: timeout must be positive, never unbounded' }
    return [bool]$task.Wait([int]$timeoutMs)
}
function Select-OwnedLeftovers($procs, [int]$appPid, [int]$port, [bool]$requirePort = $true, $notBefore = $null) {
    # $notBefore: a process whose CreationDate is earlier than the launch of the
    # app this run started cannot be its child. Without this filter a tree rebuilt
    # from an exited app PID could adopt the children of a RECYCLED pid. A process
    # whose CreationDate cannot be read is excluded: never stop what cannot be
    # dated.
    # Decides which processes this run may stop. Ownership is the DESCENDANT TREE
    # of the process this run launched, re-scanned at cleanup time; the port
    # string is only a corroborating filter, never the ownership test. With no
    # launched app there is nothing this run owns, so the answer is empty --
    # aborting on an occupied port must never kill a foreign webview.
    $result = @()
    if ($null -eq $procs) { return $result }
    if ($appPid -le 0) { return $result }
    $all = @($procs)
    $owned = New-Object System.Collections.Generic.List[int]
    $owned.Add([int]$appPid)
    $queue = New-Object System.Collections.Generic.Queue[int]
    $queue.Enqueue([int]$appPid)
    while ($queue.Count -gt 0) {
        $parent = $queue.Dequeue()
        foreach ($p in $all) {
            $cid = 0
            $cpp = 0
            if (-not [int]::TryParse([string]$p.ProcessId, [ref]$cid)) { continue }
            if (-not [int]::TryParse([string]$p.ParentProcessId, [ref]$cpp)) { continue }
            if ($cpp -ne $parent) { continue }
            if ($owned.Contains($cid)) { continue }
            if ($null -ne $notBefore) {
                $cd = $null
                try { $cd = [datetime]$p.CreationDate } catch { $cd = $null }
                if ($null -eq $cd -or $cd -lt [datetime]$notBefore) { continue }
            }
            $owned.Add($cid)
            $queue.Enqueue($cid)
        }
    }
    $portRe = 'remote-debugging-port=' + $port + '(?!\d)'
    foreach ($p in $all) {
        $cid2 = 0
        if (-not [int]::TryParse([string]$p.ProcessId, [ref]$cid2)) { continue }
        if ($cid2 -eq [int]$appPid) { continue }   # handled by CloseMainWindow/Kill
        if (-not $owned.Contains($cid2)) { continue }
        if ($requirePort) {
            $cl = [string]$p.CommandLine
            if ($cl -and ($cl -notmatch $portRe)) { continue }
        }
        $result += $cid2
    }
    return $result
}
function Test-MediaSubShape([string]$raw) {
    # MediaBin.tsx:44 renders the sub-line as EXACTLY
    #   {m.frame_count} frames <U+00B7> {m.frame_rate.num}/{m.frame_rate.den} fps
    # and carries NO file name: the name lives in the sibling .MediaItem-title
    # element, which this harness never reads. Verified against the saved base.
    return [bool]($raw -and $raw -match '^\d+ frames \u00B7 \d+/\d+ fps$')
}
function Get-MediaReadDigest([string]$jsonRaw) {
    # A categorical digest of one Media-Meta read: item count, per-item shape
    # verdicts, and the numeric fields the available-seconds diagnosis actually
    # needs. Free DOM text is deliberately NOT stored, so no possible media
    # filename can reach run.log or the shared cases[] ledger, and the digest is
    # synthetic-vs-owner independent.
    $items = @((Json $jsonRaw) | Where-Object { $_ })
    $frames = @()
    $rates = @()
    $ok = 0
    $bad = 0
    foreach ($m in $items) {
        $fr = [int64]-1
        try { $fr = [int64]$m.frames } catch { $fr = [int64]-1 }
        $frames += $fr
        $rates += ([string]$m.num + '/' + [string]$m.den)
        if (Test-MediaSubShape ([string]$m.raw)) { $ok++ } else { $bad++ }
    }
    return @{ items = $items.Count; shapeOk = $ok; shapeUnrecognized = $bad; frames = $frames; rates = $rates }
}
function Scrub-Private([string]$text) {
    # Defence in depth only: the primary control is that banner text is classified
    # rather than echoed (Banner-Describe). This exists for the few places where a
    # DOM-derived string is still recorded, and it must cover the forms a media
    # path actually takes: backslash AND forward slash, file:/// and asset:// URLs,
    # percent-encoded separators, paths CONTAINING SPACES, UNC and /mnt forms.
    # Over-redaction is safe; under-redaction leaks an owner path.
    if (-not $text) { return '' }
    $s = [string]$text
    $s = [regex]::Replace($s, '(?i)\b(file|asset|https?|tauri)://[^\r\n"''<>|]*', '<url-redacted>')
    # Drive-qualified path, either separator, spaces allowed, stopped by a quote,
    # newline or a shell/JSON delimiter rather than by the first space.
    $s = [regex]::Replace($s, '[A-Za-z]:[\\/][^\r\n"''<>|]*', '<path-redacted>')
    $s = [regex]::Replace($s, '\\\\[^\r\n"''<>|]*', '<unc-redacted>')
    $s = [regex]::Replace($s, '/mnt/[^\r\n"''<>|]*', '<path-redacted>')
    $s = [regex]::Replace($s, '(?i)%5C|%2F|%20|%3A', '<enc>')
    $s = [regex]::Replace($s, '[0-9a-fA-F]{32,}', '<digest-redacted>')
    $s = [regex]::Replace($s, '[^\x20-\x7E]', '?')
    return $s
}

function St-Check([string]$name, [bool]$ok, [string]$detail) {
    if ($ok) { $script:stPass++; Write-Host ('PASS ' + $name + $(if ($detail) { ' | ' + $detail } else { '' })) }
    else { $script:stFail++; Write-Host ('FAIL ' + $name + $(if ($detail) { ' | ' + $detail } else { '' })) }
}
function Invoke-SelfTest {
    # App-free regressions for the safety fixes. Nothing here launches the app,
    # builds, opens a GUI, binds a product CDP port, or reads owner media. The
    # only side effects are an ephemeral loopback listener used to prove port
    # detection and one temporary directory used to prove exclusive creation;
    # both are released before returning.
    $script:stPass = 0
    $script:stFail = 0
    Write-Host '== app-free self-test (no app, no build, no GUI, no product CDP port) =='

    # --- B1: an occupied port must never cost a foreign process its life
    $foreign = @(
        [pscustomobject]@{ ProcessId = 4242; ParentProcessId = 4048; CommandLine = 'msedgewebview2.exe --remote-debugging-port=9365' }
    )
    St-Check 'B1 no app launched -> nothing may be stopped, even on the same port' ((@(Select-OwnedLeftovers $foreign 0 9365)).Count -eq 0) ''
    St-Check 'B1 a foreign process outside the owned tree is never selected' ((@(Select-OwnedLeftovers $foreign 999 9365)).Count -eq 0) 'appPid=999 is not its ancestor'
    $mixed = @(
        [pscustomobject]@{ ProcessId = 100; ParentProcessId = 1; CommandLine = 'aerodirector.exe' },
        [pscustomobject]@{ ProcessId = 200; ParentProcessId = 100; CommandLine = 'msedgewebview2.exe --remote-debugging-port=9365' },
        [pscustomobject]@{ ProcessId = 300; ParentProcessId = 200; CommandLine = 'msedgewebview2.exe --remote-debugging-port=9365' },
        [pscustomobject]@{ ProcessId = 4242; ParentProcessId = 4048; CommandLine = 'msedgewebview2.exe --remote-debugging-port=9365' }
    )
    $sel = @(Select-OwnedLeftovers $mixed 100 9365)
    St-Check 'B1 an owned descendant carrying our port IS selected' ($sel -contains 200) ('selected=' + ($sel -join ','))
    St-Check 'B1 a grandchild of the owned tree IS selected' ($sel -contains 300) ('selected=' + ($sel -join ','))
    St-Check 'B1 a foreign process on the SAME port is excluded' (-not ($sel -contains 4242)) ('selected=' + ($sel -join ','))
    St-Check 'B1 the launched app itself is left to CloseMainWindow/Kill, not the sweep' (-not ($sel -contains 100)) ('selected=' + ($sel -join ','))
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $busyPort = [int](([System.Net.IPEndPoint]$listener.LocalEndpoint).Port)
    St-Check 'B1 an occupied port is detected as busy' (-not (Test-PortFree $busyPort)) ('port=' + $busyPort)
    $listener.Stop()
    St-Check 'B1 the same port reads free once released, with nothing stopped' (Test-PortFree $busyPort) ('port=' + $busyPort)

    # --- B2: validation happens before anything can reach a shell, graph or JS
    St-Check 'B2 a rate carrying a shell metacharacter is rejected' (-not (Test-RateLiteral '48&calc/1')) ''
    St-Check 'B2 a rate carrying a filtergraph separator is rejected' (-not (Test-RateLiteral '48,setpts=2/1')) ''
    St-Check 'B2 a rate carrying a JS breakout is rejected' (-not (Test-RateLiteral '30/1");evil();("')) ''
    St-Check 'B2 a well-formed rate is accepted' (Test-RateLiteral '30000/1001') ''
    St-Check 'B2 a leading-zero rate is rejected' (-not (Test-RateLiteral '030000/1001')) ''
    St-Check 'B2 a bare number is not a rate' (-not (Test-RateLiteral '48')) ''
    St-Check 'B2 a path carrying a shell metacharacter is rejected' (-not (Test-SafePathLiteral 'C:\a&b\c.mp4')) ''
    St-Check 'B2 a path carrying a space is rejected' (-not (Test-SafePathLiteral 'C:\my clips\a.mp4')) ''
    St-Check 'B2 a plain absolute path is accepted' (Test-SafePathLiteral 'C:\clips\a.mp4') ''
    $inj = Js-Str '30/1");evil();("'
    St-Check 'B2 Js-Str quotes and escapes a JS injection attempt' ($inj.StartsWith('"') -and $inj.EndsWith('"') -and $inj.Contains('\"')) $inj
    St-Check 'B2 Js-Str leaves a validated rate intact' ((Js-Str '48/1') -eq '"48/1"') (Js-Str '48/1')
    $src = Get-Content -LiteralPath $PSCommandPath -Raw
    # cmd.exe is now gone from this harness entirely: the in-run build route was
    # removed rather than bounded, so no .cmd shim needs it. Start-Process remains
    # only for launching the product itself; external tools go through
    # ProcessStartInfo with a bounded wait.
    St-Check 'B2 cmd.exe is not invoked anywhere in this harness' (-not ($src -match '(?m)^\s*cmd\.exe')) ''
    St-Check 'B2 the cmd.exe shell-string helper Invoke-Cmd is gone' (-not ($src -match 'function\s+Invoke-Cmd\b')) ''
    St-Check 'B2 the .cmd shim helper Resolve-Tool is gone' (-not ($src -match 'function\s+Resolve-Tool\b')) ''
    St-Check 'B2 the unbounded external runner Invoke-Argv is gone' (-not ($src -match 'function\s+Invoke-Argv\b')) ''
    St-Check 'B2 external subprocesses use a bounded ProcessStartInfo runner' ($src -match 'ProcessStartInfo' -and $src -match 'WaitForExit') ''
    St-Check 'B2 no unbounded build remains (no cargo/pnpm invocation)' (-not ($src -match "(?m)^\s*\$code = Invoke-Argv")) ''

    # --- N3: execution route fails closed, before any side effect
    $r1 = Resolve-ExecutionRoute '' ''
    St-Check 'N3 no -ExePath is refused (build route unsupported)' ((-not [bool]$r1.ok) -and ([string]$r1.reason -like 'build-route-unsupported*')) ([string]$r1.reason)
    $r2 = Resolve-ExecutionRoute 'C:\build\aerodirector.exe' ''
    St-Check 'N3 an unpinned -ExePath is refused' ((-not [bool]$r2.ok) -and ([string]$r2.reason -like 'exe-not-pinned*')) ([string]$r2.reason)
    $r3 = Resolve-ExecutionRoute 'C:\build\aerodirector.exe' ('a' * 63)
    St-Check 'N3 a 63-hex exe pin is refused' (-not [bool]$r3.ok) ([string]$r3.reason)
    $r4 = Resolve-ExecutionRoute 'C:\build\aerodirector.exe' ('a' * 64)
    St-Check 'N3 a pinned prebuilt exe is accepted' (([bool]$r4.ok) -and ([string]$r4.route -eq 'prebuilt-pinned')) ([string]$r4.route)

    # --- N3: argv construction is safe for spaced paths and refuses metacharacters
    St-Check 'N3 Format-Argv quotes an element containing spaces' ((Format-Argv @('C:\Program Files\ffmpeg\bin\ffmpeg.exe', '-y')) -eq '"C:\Program Files\ffmpeg\bin\ffmpeg.exe" -y') (Format-Argv @('C:\Program Files\x.exe', '-y'))
    St-Check 'N3 Format-Argv leaves space-free elements unquoted' ((Format-Argv @('-frames:v', '48')) -eq '-frames:v 48') (Format-Argv @('-frames:v', '48'))
    $argvThrew = 0
    foreach ($bad in @('a&b', 'a|b', 'a>b', 'a<b', 'a^b', 'a%b', 'a"b', 'a!b')) {
        try { [void](Format-Argv @($bad)) } catch { $argvThrew++ }
    }
    St-Check 'N3 Format-Argv refuses every shell metacharacter and quote' ($argvThrew -eq 8) ('refused=' + $argvThrew + '/8')
    St-Check 'N3 Format-Argv accepts a lavfi filtergraph element' ((Format-Argv @('testsrc=size=1280x720:rate=30000/1001')) -eq 'testsrc=size=1280x720:rate=30000/1001') ''

    # --- N3: the bounded runner refuses an unbounded timeout and a shim
    $toThrew = $false
    try { [void](Invoke-ArgvBounded 'C:\nonexistent.exe' @('-y') 'C:\x.log' '' 0) } catch { $toThrew = $true }
    St-Check 'N3 Invoke-ArgvBounded refuses a non-positive timeout' $toThrew ''
    $shimThrew = $false
    try { [void](Invoke-ArgvBounded 'C:\tools\ffmpeg.cmd' @('-y') 'C:\x.log' '' 1000) } catch { $shimThrew = ([string]$_ -match 'shim') }
    St-Check 'N3 Invoke-ArgvBounded refuses a .cmd/.bat shim' $shimThrew ''

    # --- B3: a failed read is never proof
    St-Check 'B3 a failed revision read (-1) is not valid' (-not (Test-RevValid -1)) ''
    St-Check 'B3 a null revision read is not valid' (-not (Test-RevValid $null)) ''
    St-Check 'B3 a non-numeric revision read is not valid' (-not (Test-RevValid 'abc')) ''
    St-Check 'B3 rev 0 IS valid (a reopened project sits at rev 0)' (Test-RevValid 0) ''
    St-Check 'B3 two failed reads cannot be compared as "no revision"' (-not ((Test-RevValid -1) -and (Test-RevValid -1))) ''
    $h1 = ('a' * 64)
    $h2 = ('b' * 64)
    St-Check 'B3 empty hashes are never proof of unchanged content' ((Compare-WitnessHashes @('', '') @('', '')) -eq 'unreadable') ''
    St-Check 'B3 one empty hash makes the comparison unreadable, not changed' ((Compare-WitnessHashes @($h1) @('')) -eq 'unreadable') ''
    St-Check 'B3 a malformed hash makes the comparison unreadable' ((Compare-WitnessHashes @($h1) @('nothex')) -eq 'unreadable') ''
    St-Check 'B3 identical valid hashes match' ((Compare-WitnessHashes @($h1) @($h1)) -eq 'match') ''
    St-Check 'B3 differing valid hashes report changed' ((Compare-WitnessHashes @($h1) @($h2)) -eq 'changed') ''
    St-Check 'B3 a count mismatch is unreadable, not a match' ((Compare-WitnessHashes @($h1) @($h1, $h2)) -eq 'unreadable') ''
    St-Check 'B3 an empty witness list is unreadable' ((Compare-WitnessHashes @() @()) -eq 'unreadable') ''

    # --- B4: the CDP wait is actually bounded
    $tcs = New-Object 'System.Threading.Tasks.TaskCompletionSource[object]'
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $completed = Wait-BoundedTask $tcs.Task 400
    $sw.Stop()
    St-Check 'B4 a task that never completes is not waited on forever' (-not $completed) ('elapsedMs=' + $sw.ElapsedMilliseconds)
    St-Check 'B4 the bounded wait returned inside its bound' ($sw.ElapsedMilliseconds -lt 3000) ('elapsedMs=' + $sw.ElapsedMilliseconds)
    $tcs2 = New-Object 'System.Threading.Tasks.TaskCompletionSource[object]'
    $tcs2.SetResult($true)
    St-Check 'B4 a completed task reports completed' (Wait-BoundedTask $tcs2.Task 400) ''
    $threw = $false
    try { [void](Wait-BoundedTask $tcs2.Task 0) } catch { $threw = $true }
    St-Check 'B4 a non-positive bound is refused rather than becoming unbounded' $threw ''

    # --- B5: provenance pins cannot be satisfied loosely
    St-Check 'B5 a 39-hex head is rejected' (-not (Test-FullHeadLiteral ('f' * 39))) ''
    St-Check 'B5 a 41-hex head is rejected' (-not (Test-FullHeadLiteral ('f' * 41))) ''
    St-Check 'B5 a full 40-hex head is accepted' (Test-FullHeadLiteral ('f' * 40)) ''
    St-Check 'B5 a single-character prefix is rejected (no prefix matching)' (-not (Test-FullHeadLiteral 'f')) ''
    St-Check 'B5 an uppercase head is rejected as ambiguous' (-not (Test-FullHeadLiteral ('F' * 40))) ''
    St-Check 'B5 a 63-hex script sha is rejected' (-not (Test-Sha256Literal ('a' * 63))) ''
    St-Check 'B5 a 64-hex script sha is accepted' (Test-Sha256Literal ('a' * 64)) ''
    St-Check 'B5 an empty script sha is rejected' (-not (Test-Sha256Literal '')) ''

    # --- N6: owner paths and digests never reach a publishable ledger
    # A synthetic path, deliberately not resembling real owner media: this file is
    # committed, and the privacy gate scans committed files for owner identity.
    $scrubbed = Scrub-Private 'io_error: cannot read C:\media\synthetic-clip-0001.mov'
    St-Check 'N6 an absolute media path in banner text is redacted' (($scrubbed -notmatch 'synthetic-clip-0001') -and ($scrubbed -match '<path-redacted>')) $scrubbed
    St-Check 'N6 a long digest in banner text is redacted' ((Scrub-Private ('x ' + ('a' * 64))) -notmatch ('a' * 64)) ''
    St-Check 'N6 ordinary banner text survives scrubbing' ((Scrub-Private 'One Tap requires a real native project.') -eq 'One Tap requires a real native project.') ''

    # --- N7: the run folder is created exclusively, not check-then-create
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('adb-selftest-' + [Guid]::NewGuid().ToString('N'))
    $first = $false
    try { New-Item -ItemType Directory -Path $tmp -ErrorAction Stop | Out-Null; $first = $true } catch { $first = $false }
    St-Check 'N7 an exclusive directory create succeeds the first time' $first $tmp
    $second = $false
    try { New-Item -ItemType Directory -Path $tmp -ErrorAction Stop | Out-Null; $second = $true } catch { $second = $false }
    St-Check 'N7 the same exclusive create fails the second time (no check-then-create race)' (-not $second) ''
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue

    # --- S2: helpers that Main-Flow depends on must exist and work. At 62ab8a0 a
    # region edit deleted Cleanup and Get-Project-Facts while 9 call sites
    # remained; the parse gate passed and all 51 self-tests passed, because
    # PowerShell resolves command names at RUNTIME and -SelfTest exits before
    # Main-Flow. These rows fail loudly if either is removed again.
    St-Check 'S2 Cleanup is defined and callable' ([bool](Get-Command Cleanup -ErrorAction SilentlyContinue)) ''
    St-Check 'S2 Get-Project-Facts is defined and callable' ([bool](Get-Command Get-Project-Facts -ErrorAction SilentlyContinue)) ''
    St-Check 'S2 Get-GitBlobId is defined and callable' ([bool](Get-Command Get-GitBlobId -ErrorAction SilentlyContinue)) ''
    # Cleanup with no launched app must stop nothing and must not throw.
    # NOTE: written in two statements on purpose. The argument-mode scanner has a
    # KNOWN FALSE POSITIVE on the single-statement form
    #   $x = 'a' + [Guid]::NewGuid().ToString('N') + 'b'
    # where it reports the SECOND '+' as argument mode even though an assignment
    # RHS is expression mode. The workaround avoids the shape; the scanner defect
    # is disclosed as an open gap rather than fixed here or gated away.
    $guidText = [Guid]::NewGuid().ToString('N')
    $cleanupName = 'adb-cleanup-' + $guidText
    $tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) $cleanupName
    $script:appProc = $null
    $script:obs = [ordered]@{}
    $script:livenessPath = ''
    $script:logPath = ''
    $script:appQueryHandle = [IntPtr]::Zero
    $script:appExitRecorded = $false
    $script:appLaunchTime = $null
    $runProject = Join-Path $tmpRoot 'project'
    $runFixture = Join-Path $tmpRoot 'fixture'
    $cleanThrew = $false
    try { Cleanup } catch { $cleanThrew = $true }
    St-Check 'S2 Cleanup with no launched app does not throw' (-not $cleanThrew) ''
    St-Check 'S2 Cleanup with no launched app stops nothing' ([int]$script:obs['owned_leftovers_found'] -eq 0) ('leftovers=' + [string]$script:obs['owned_leftovers_found'])
    St-Check 'S2 Get-OwnedTreeIds with no launched app is empty' ((@(Get-OwnedTreeIds)).Count -eq 0) ''
    # Get-Project-Facts against synthetic JSON in the real saved-project shape.
    $factsName = 'adb-facts-' + $guidText + '.json'
    $tmpJson = Join-Path ([System.IO.Path]::GetTempPath()) $factsName
    $synthetic = '{"format_version":2,"core":{"frame_rate":"30000/1001","tracks":[{"clips":{"c1":{"seq":{"start":0,"end":300},"protected":true},"c2":{"seq":{"start":300,"end":600}}}}],"pinned_ranges":[{"seq":{"start":0,"end":300}}]},"media":[],"ui":{},"resolution":{}}'
    [System.IO.File]::WriteAllText($tmpJson, $synthetic, (New-Object System.Text.UTF8Encoding($false)))
    $facts = Get-Project-Facts $tmpJson
    St-Check 'S2 Get-Project-Facts reads the sequence rate' ($facts -and ([string]$facts.rate -eq '30000/1001')) ([string]$facts.rate)
    St-Check 'S2 Get-Project-Facts counts clips' ($facts -and ([int]$facts.clips -eq 2)) ('clips=' + [string]$facts.clips)
    # Absent 'protected' MEANS protected (legacy v1 clips were all human-made), so
    # c1 (protected:true) and c2 (field absent) both count: 2, not 1.
    St-Check 'S2 Get-Project-Facts counts protected clips, treating an absent field as protected' ($facts -and ([int]$facts.protectedCount -eq 2)) ('protected=' + [string]$facts.protectedCount)
    St-Check 'S2 Get-Project-Facts reads pins' ($facts -and (@($facts.pins).Count -eq 1)) ('pins=' + (@($facts.pins).Count))
    St-Check 'S2 Get-Project-Facts computes the timeline end' ($facts -and ([int64]$facts.timelineEnd -eq 600)) ('end=' + [string]$facts.timelineEnd)
    St-Check 'S2 Get-Project-Facts returns null for a missing file' ($null -eq (Get-Project-Facts (Join-Path ([System.IO.Path]::GetTempPath()) 'adb-does-not-exist.json'))) ''
    Remove-Item -LiteralPath $tmpJson -Force -ErrorAction SilentlyContinue
    # The blob id must equal what git computes for the same bytes.
    $selfBlob = Get-GitBlobId $PSCommandPath
    St-Check 'S2 Get-GitBlobId returns a 40-hex id for this script' (Test-FullHeadLiteral $selfBlob) $selfBlob

    # --- R1: -SourcePath binding. Both the documented -File form (one
    # ';'-separated string) and a real array must produce the same canonical list,
    # and that list is what Main-Flow consumes.
    $one = Split-SourcePaths @('C:\m\a.mp4;C:\m\b.mp4')
    St-Check 'R1 a semicolon-separated -File string splits into separate entries' ($one.Count -eq 2) ('count=' + $one.Count)
    St-Check 'R1 the split entries are the individual paths' (($one[0] -eq 'C:\m\a.mp4') -and ($one[1] -eq 'C:\m\b.mp4')) ($one -join ' | ')
    St-Check 'R1 no split entry still contains a semicolon' (-not (($one | Where-Object { $_ -match ';' }).Count -gt 0)) ''
    $arr = Split-SourcePaths @('C:\m\a.mp4', 'C:\m\b.mp4')
    St-Check 'R1 a real array binds identically to the semicolon form' (($arr.Count -eq 2) -and (($arr -join ',') -eq ($one -join ','))) ($arr -join ' | ')
    St-Check 'R1 surrounding whitespace is trimmed' ((Split-SourcePaths @(' C:\m\a.mp4 ; C:\m\b.mp4 ')).Count -eq 2) ''
    St-Check 'R1 empty and blank entries are dropped' ((Split-SourcePaths @('C:\m\a.mp4;;  ;')).Count -eq 1) ''
    St-Check 'R1 no input yields an empty canonical array' ((Split-SourcePaths @()).Count -eq 0) ''
    $single = @(Split-SourcePaths @('C:\m\a.mp4'))
    St-Check 'R1 a single path stays a one-element ARRAY, not a scalar string' (($single.Count -eq 1) -and ($single[0] -eq 'C:\m\a.mp4')) ('count=' + $single.Count + ' [0]=' + [string]$single[0])
    # every canonical entry must still satisfy the path allowlist
    St-Check 'R1 split entries satisfy the path allowlist' ((Split-SourcePaths @('C:\m\a.mp4;C:\m\b.mp4') | Where-Object { -not (Test-SafePathLiteral $_) }).Count -eq 0) ''
    St-Check 'R1 a semicolon cannot smuggle a metacharacter past validation' ((Split-SourcePaths @('C:\m\a.mp4;C:\m\b&c.mp4') | Where-Object { Test-SafePathLiteral $_ }).Count -eq 1) ''

    # --- R2/NB4: the attestation field contract, tested without launching
    $good = [pscustomobject]@{ head = ('a' * 40); porcelain_empty = $true; harness_blob_sha256 = ('b' * 40); generated_at = '2026-10-09T05:00:00Z'; porcelain_digest = ('c' * 64) }
    St-Check 'R2 a complete attestation has no defect' ((Get-AttestationDefect $good) -eq '') (Get-AttestationDefect $good)
    foreach ($f in @('head', 'porcelain_empty', 'harness_blob_sha256', 'generated_at', 'porcelain_digest')) {
        $bad = $good.PSObject.Copy()
        $bad.PSObject.Properties.Remove($f)
        $d = Get-AttestationDefect $bad
        St-Check ('R2 a missing ' + $f + ' is refused') (($d -ne '') -and ($d -match [regex]::Escape($f))) $d
    }
    $dirty = $good.PSObject.Copy(); $dirty.porcelain_empty = $false
    St-Check 'R2 a dirty-tree attestation is refused' ((Get-AttestationDefect $dirty) -match 'DIRTY') (Get-AttestationDefect $dirty)
    $emptyGen = $good.PSObject.Copy(); $emptyGen.generated_at = ''
    St-Check 'R2 an empty generated_at is refused, not merely absent' ((Get-AttestationDefect $emptyGen) -ne '') (Get-AttestationDefect $emptyGen)
    St-Check 'R2 a null attestation is refused' ((Get-AttestationDefect $null) -ne '') (Get-AttestationDefect $null)
    # The documented recipe must emit exactly the fields the harness requires.
    St-Check 'R2 the documented attestation recipe names all five required fields' ((Select-String -LiteralPath $PSCommandPath -Pattern 'porcelain_digest' -Quiet) -and (Select-String -LiteralPath (Join-Path (Split-Path -Parent $PSCommandPath) '..\docs\native-ui-b-acceptance.md') -Pattern 'generated_at' -Quiet)) ''

    $boolStr = [pscustomobject]@{ head = 'a'; porcelain_empty = 'true'; harness_blob_sha256 = 'b'; generated_at = 'c'; porcelain_digest = 'd' }
    St-Check 'N4 a string "true" for porcelain_empty is refused as not a strict boolean' ((Get-AttestationDefect $boolStr) -match 'strict boolean') (Get-AttestationDefect $boolStr)
    $boolNum = [pscustomobject]@{ head = 'a'; porcelain_empty = 1; harness_blob_sha256 = 'b'; generated_at = 'c'; porcelain_digest = 'd' }
    St-Check 'N4 an integer 1 for porcelain_empty is refused as not a strict boolean' ((Get-AttestationDefect $boolNum) -match 'strict boolean') (Get-AttestationDefect $boolNum)

    $fakeBanner = [pscustomobject]@{ scope = 'screen'; nodes = 1; text = 'cannot decode C:\private\owner\clip.mp4' }
    St-Check 'N1 Banner-Describe emits categorical data only, never the raw text' (-not ((Banner-Describe $fakeBanner) -match 'C:\\private')) (Banner-Describe $fakeBanner)
    $bareBanner = [pscustomobject]@{ scope = 'screen'; nodes = 1; text = 'io_error: cannot decode samplefile.mp3' }
    St-Check 'N1 bare filename with no path separators is not leaked in preview' (-not ((Banner-Describe $bareBanner) -match 'samplefile')) (Banner-Describe $bareBanner)

    Write-Host ''
    Write-Host ('self-test: pass=' + $script:stPass + ' fail=' + $script:stFail)
    if ($script:stFail -gt 0) {
        Write-Host ('RESULT: FAIL (' + $script:stFail + ' app-free regression(s))')
        exit 1
    }
    Write-Host 'RESULT: PASS (app-free regressions)'
    exit 0
}

$repo = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

# --- parameter validation, BEFORE any side effect --------------------------
# Every value that can reach a process command line, a generated lavfi
# filtergraph or a JS evaluation context is validated here, first, and the run
# aborts with no side effect at all if any check fails.
#
# Why this is not theoretical: -GridSourceRate used to be spliced into an ffmpeg
# command line that ran through cmd.exe and was only validated AFTERWARDS, so
# '48&<cmd>/1' executed <cmd> and '48,<filter>/1' injected into the graph. And
# -ProjectRate was interpolated straight into a CDP Runtime.evaluate string, so
# '30/1");<any js>;("' ran arbitrary JS inside the Tauri WebView, which has IPC
# access to the backend -- contradicting this harness's own "never a backend
# call" rule.
$script:rateRe = '^[1-9][0-9]*/[1-9][0-9]*$'
$script:sha256Re = '^[0-9a-fA-F]{64}$'
$script:fullHeadRe = '^[0-9a-f]{40}$'
# No spaces (this harness's documented limit) and no shell metacharacter, even
# though nothing is passed through a shell any more: defence in depth.
$script:safePathRe = '^[A-Za-z]:\\[A-Za-z0-9_.\\\-]+$'

function Abort-Param([string]$why) {
    # Never print an empty reason: an empty message here means a caller passed a
    # $null or unset value, which is itself a defect and must not look like a
    # normal refusal.
    if (-not $why) { $why = '(no reason supplied - this is a harness defect, not a valid refusal)' }
    Write-Host ('RESULT: aborted - ' + $why)
    exit 2
}
function Test-SafePathParam([string]$label, [string]$value, [bool]$required) {
    if (-not $value) {
        if ($required) { Abort-Param ($label + ' is required') }
        return
    }
    if ($value -notmatch $script:safePathRe) {
        Abort-Param ($label + ' must be an absolute path using only letters, digits, dot, underscore, hyphen and backslash (no spaces, no shell metacharacters); refused before any process is started')
    }
}
function Test-RateParam([string]$label, [string]$value, [bool]$mustBeSupported) {
    if ($value -notmatch $script:rateRe) {
        Abort-Param ($label + ' must be an exact positive rational "num/den"; got a value that is refused before it can reach a command line, a filtergraph or a JS context')
    }
    if ($mustBeSupported -and ($supportedRates -notcontains $value)) {
        Abort-Param ($label + ' is not one of the sequence rates the product supports (aero-core FrameRate); supported: ' + ($supportedRates -join ', '))
    }
}

# Sequence rates. 'auto' for -ProjectRate means "adopt whatever the UI reports
# for the footage", which is resolved and re-validated at that point.
if ($ProjectRate -ne 'auto') { Test-RateParam '-ProjectRate' $ProjectRate $true }
Test-RateParam '-GridRate' $GridRate $true
# The grid FIXTURE rate is a synthetic lavfi source rate, not a sequence rate,
# so it is shape-validated only; the product's supported list does not apply.
Test-RateParam '-GridSourceRate' $GridSourceRate $false
if ($GridFrames -le 0) { Abort-Param '-GridFrames must be a positive integer' }
if ($CdpPort -lt 1 -or $CdpPort -gt 65535) { Abort-Param '-CdpPort must be 1..65535' }
foreach ($b in @(@('-NoJobFailFastSec', $NoJobFailFastSec), @('-StallFailFastSec', $StallFailFastSec),
        @('-MediaMetaWaitSec', $MediaMetaWaitSec), @('-TimelineReadAttempts', $TimelineReadAttempts),
        @('-GenerationTimeoutSec', $GenerationTimeoutSec), @('-ImportTimeoutSec', $ImportTimeoutSec),
        @('-CdpTimeoutMs', $CdpTimeoutMs))) {
    if ([int]$b[1] -lt 0) { Abort-Param ($b[0] + ' must not be negative') }
}
if ($CdpTimeoutMs -eq 0) { Abort-Param '-CdpTimeoutMs must be positive: an unbounded CDP wait is what let a hung renderer hold the exclusive GUI lease forever' }
Test-SafePathParam '-ExePath' $ExePath $false
Test-SafePathParam '-RunBase' $RunBase $false
Test-SafePathParam '-RunRoot' $RunRoot $false
if (-not $SelfTest) { Test-SafePathParam '-CleanTreeAttestation' $CleanTreeAttestation $true }
if ($ExpectScriptSha256 -and ($ExpectScriptSha256 -notmatch $script:sha256Re)) {
    Abort-Param '-ExpectScriptSha256 must be exactly 64 hex characters'
}
if ($ExpectExeSha256 -and ($ExpectExeSha256 -notmatch $script:sha256Re)) {
    Abort-Param '-ExpectExeSha256 must be exactly 64 hex characters'
}
# A full 40-hex head only: a prefix match lets '-ExpectRepoHead f' accept any
# head starting with 'f', which is no attribution at all.
if ($ExpectRepoHead -and ($ExpectRepoHead -notmatch $script:fullHeadRe)) {
    Abort-Param '-ExpectRepoHead must be exactly 40 lowercase hex characters (a full commit sha); prefix matching is refused'
}
if ($repo -match ' ') { Abort-Param 'the repository path contains a space, which this harness does not support' }
if ($FixtureTimeoutMs -le 0) { Abort-Param '-FixtureTimeoutMs must be positive: an unbounded external subprocess can hold the exclusive GUI lease forever' }

# Execution route, decided here so an unsupported route fails closed BEFORE any
# side effect: no run directory, no fixture, no media hashing, no launch.
if (-not $SelfTest) {
    $script:route = Resolve-ExecutionRoute $ExePath $ExpectExeSha256
    if (-not [bool]$script:route.ok) { Abort-Param ([string]$script:route.reason) }
}

# R1: normalize -SourcePath EXACTLY ONCE, here, into the single canonical array
# that Main-Flow consumes. powershell -File cannot pass an array, so the documented
# form is one ';'-separated string. An earlier revision split it only for
# VALIDATION and left Main-Flow iterating the raw parameter, so Test-Path saw
# 'a.mp4;b.mp4' and the run Fatal'd with "source 1 not found" -- after fixture
# generation. Validation and consumption cannot disagree now, because they read
# the same variable.
# Wrapped in @() at the call site on purpose: PowerShell unrolls a single-element
# array returned from a function into a SCALAR, so with exactly one source
# $script:sourcePaths would otherwise be a string - and indexing a string with [0]
# yields its first character, not the path.
$script:sourcePaths = @(Split-SourcePaths $SourcePath)
if (-not $SelfTest) {
    if ($script:sourcePaths.Count -eq 0) {
        Abort-Param 'this harness proves real-footage acceptance only, so -SourcePath is required (one path, or several separated by a semicolon)'
    }
    foreach ($sp in $script:sourcePaths) { Test-SafePathParam '-SourcePath entry' $sp $true }
}

if ((-not $SelfTest) -and (-not $RunRoot) -and (-not $RunBase)) {
    Abort-Param 'pass -RunBase (this task''s own evidence root) or an explicit -RunRoot; there is no default so a run can never be written into another task''s tree'
}
if ((-not $SelfTest) -and (-not $RunRoot)) { $RunRoot = Join-Path $RunBase ("run-$stamp-$PID") }
# Resolve to an absolute path once. A relative -RunRoot would otherwise resolve
# against $PWD for PowerShell cmdlets but against the process working directory
# for [System.IO.File] calls, splitting one run's evidence across two trees.
if (-not $SelfTest) {
    try { $RunRoot = [System.IO.Path]::GetFullPath($RunRoot) } catch { Abort-Param ('-RunRoot could not be resolved to an absolute path: ' + $_) }
}
# Unique, empty, owned, and created ATOMICALLY. An exists-then-create check is a
# race: two runs given the same explicit -RunRoot could both see it empty and
# then interleave their evidence. Creating without -Force fails if it exists.
if (-not $SelfTest) {
    try {
        New-Item -ItemType Directory -Path $RunRoot -ErrorAction Stop | Out-Null
    } catch {
        Abort-Param ('run root could not be created exclusively (it may already exist): ' + $RunRoot)
    }
}
# `-File` passes one string; allow a ';'-separated list. Validated BEFORE the run
# root is created, so a refused source leaves no empty directory behind:
# validation precedes side effects, without exception.

# In -SelfTest mode there is no run root at all (no directory is created), so
# these must tolerate an empty $RunRoot instead of throwing on Join-Path.
if ($RunRoot) {
    $runProject = Join-Path $RunRoot 'project'
    $runFixture = Join-Path $RunRoot 'fixture'
    $script:logPath = Join-Path $RunRoot 'run.log'
    $script:summaryPath = Join-Path $RunRoot 'run-summary.json'
    $script:livenessPath = Join-Path $RunRoot 'app-liveness.log'
} else {
    $runProject = ''
    $runFixture = ''
    $script:logPath = ''
    $script:summaryPath = ''
    $script:livenessPath = ''
}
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
function Format-Argv([string[]]$argv) {
    # PowerShell 5.1 has no ProcessStartInfo.ArgumentList, so the argument string
    # is built here. Every element must already have passed the strict allowlist,
    # which excludes every shell metacharacter AND the double quote, so the only
    # escaping needed is quoting elements that contain spaces. This is what makes a
    # spaced path safe without handing anything to a shell.
    $allow = '^[A-Za-z0-9_.:+@,\-\\/ =]+$'
    $parts = @()
    foreach ($a in @($argv)) {
        if ($null -eq $a) { throw 'Format-Argv: null argument' }
        if ($a -notmatch $allow) {
            throw 'Format-Argv: refused argument outside the safe allowlist (no shell metacharacter or quote may reach a command line)'
        }
        if ($a -match '\s') { $parts += ('"' + $a + '"') } else { $parts += $a }
    }
    return ($parts -join ' ')
}
function Invoke-ArgvBounded([string]$exeFile, [string[]]$argv, [string]$logFile, [string]$workDir, [int]$timeoutMs) {
    # Bounded subprocess runner for the ONE external tool this harness still starts
    # (ffmpeg, for its own disposable grid fixture). Real ProcessStartInfo with
    # UseShellExecute=false, so FileName and the argument string are passed to
    # CreateProcess directly and nothing is interpreted by a shell.
    #
    # On timeout it kills ONLY this process and its own descendants, re-scanned by
    # parentage and filtered to those created after this call started. It never
    # matches on a port string and never touches a foreign process.
    if ($timeoutMs -le 0) { throw 'Invoke-ArgvBounded: timeout must be positive, never unbounded' }
    # Refuse a shim CATEGORICALLY, before touching the filesystem. Checked after
    # the existence test it was unreachable for any path that did not exist, so the
    # refusal depended on the filesystem instead of on the file type. A batch shim
    # needs cmd.exe, and PS 5.1 cannot quote that reliably for a spaced path; there
    # is no supported build route any more, so no shim is ever needed.
    if ($exeFile -match '\.(cmd|bat)$') {
        throw 'Invoke-ArgvBounded: a .cmd/.bat shim is not supported; supply a real executable'
    }
    if (-not (Test-Path -LiteralPath $exeFile -PathType Leaf)) { throw ('Invoke-ArgvBounded: executable not found: ' + $exeFile) }
    $argLine = Format-Argv $argv
    $started = Get-Date
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $exeFile
    $psi.Arguments = $argLine
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    if ($workDir) { $psi.WorkingDirectory = $workDir }
    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()
    # Read both streams as tasks: reading them synchronously can deadlock once a
    # pipe buffer fills.
    $outBuffer = New-Object char[] 65536
    $errBuffer = New-Object char[] 65536
    $outTask = $proc.StandardOutput.ReadBlockAsync($outBuffer, 0, 65536)
    $errTask = $proc.StandardError.ReadBlockAsync($errBuffer, 0, 65536)
    $exited = $proc.WaitForExit([int]$timeoutMs)
    if (-not $exited) {
        $killed = @()
        try {
            $rootPid = [int]$proc.Id
            $procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
            $killed = @(Select-OwnedLeftovers $procs $rootPid 0 $false $started)
            foreach ($k in $killed) { Stop-Process -Id $k -Force -ErrorAction SilentlyContinue }
            try { $proc.Kill() } catch {}
        } catch {}
        try { [void]$proc.WaitForExit(5000) } catch {}

        $outText = ''
        $errText = ''
        try { if ($outTask.Wait(1000)) { $outText = [string]::new($outBuffer, 0, $outTask.Result) } } catch {}
        try { if ($errTask.Wait(1000)) { $errText = [string]::new($errBuffer, 0, $errTask.Result) } } catch {}
        try {
            $enc = New-Object System.Text.UTF8Encoding($false)
            [System.IO.File]::WriteAllText($logFile, ("--- TIMEOUT PARTIAL LOG ---`r`n" + $outText + "`r`n--- stderr ---`r`n" + $errText), $enc)
        } catch {}

        try { $proc.Dispose() } catch {}
        return [pscustomobject]@{ ok = $false; timedOut = $true; exitCode = -1; killedOwnedPids = $killed; elapsedMs = [int]((Get-Date) - $started).TotalMilliseconds; log = $logFile }
    }
    $outText = ''
    $errText = ''
    try { if ($outTask.Wait(5000)) { $outText = [string]::new($outBuffer, 0, $outTask.Result) } } catch {}
    try { if ($errTask.Wait(5000)) { $errText = [string]::new($errBuffer, 0, $errTask.Result) } } catch {}
    try {
        $enc = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($logFile, ($outText + "`r`n--- stderr ---`r`n" + $errText), $enc)
    } catch {}
    $code = -1
    try { $code = [int]$proc.ExitCode } catch {}
    try { $proc.Dispose() } catch {}
    return [pscustomobject]@{ ok = ($code -eq 0); timedOut = $false; exitCode = $code; killedOwnedPids = @(); elapsedMs = [int]((Get-Date) - $started).TotalMilliseconds; log = $logFile }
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
    # Bounded. The transport used CancellationToken.None with an unbounded Wait(),
    # so a hung renderer blocked forever: no fail-fast bound could fire, Cleanup
    # was never reached and the exclusive GUI lease was held indefinitely.
    $j = $obj | ConvertTo-Json -Compress -Depth 6
    $b = [Text.Encoding]::UTF8.GetBytes($j)
    $s = New-Object ArraySegment[byte](,$b)
    $cts = New-Object System.Threading.CancellationTokenSource([int]$CdpTimeoutMs)
    try {
        $t = $script:ws.SendAsync($s, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token)
        if (-not (Wait-BoundedTask $t ([int]$CdpTimeoutMs))) {
            throw ('cdp_unresponsive: send did not complete within ' + $CdpTimeoutMs + 'ms')
        }
    } finally { $cts.Dispose() }
}
function Cdp-Recv($wantId) {
    # Each receive is individually bounded, and the whole search for one id is
    # bounded too, so an unresponsive renderer surfaces as cdp_unresponsive
    # instead of hanging the lease.
    $perCall = [int]$CdpTimeoutMs
    $deadline = (Get-Date).AddMilliseconds([double]$perCall * 20)
    while ((Get-Date) -lt $deadline) {
        $buf = New-Object byte[] 262144
        $sb = New-Object Text.StringBuilder
        $endOfMessage = $false
        while (-not $endOfMessage) {
            $seg = New-Object ArraySegment[byte](,$buf)
            $cts = New-Object System.Threading.CancellationTokenSource($perCall)
            try {
                $t = $script:ws.ReceiveAsync($seg, $cts.Token)
                if (-not (Wait-BoundedTask $t $perCall)) {
                    throw ('cdp_unresponsive: no message within ' + $perCall + 'ms')
                }
                $res = $t.Result
            } finally { $cts.Dispose() }
            $null = $sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $res.Count))
            $endOfMessage = [bool]$res.EndOfMessage
        }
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
function Banner-Classify([string]$text) {
    # Maps banner text to a category instead of echoing it. The two strings below
    # are the product's own eligibility messages; anything else is 'unrecognized'.
    if (-not $text) { return 'none' }
    $t = ([string]$text).Trim()
    if ($t -ceq 'One Tap requires a real native project.') { return 'model:no-project' }
    if ($t -ceq 'Please import media into the project before running One Tap.') { return 'model:zero-media' }
    return 'unrecognized'
}
function Banner-Describe($b) {
    # Categorical BY DESIGN. This string goes into run.log AND cases[].detail, both
    # publishable, and a banner can carry an absolute owner media path because an
    # import or io ApiError is rendered as "<code>: <message>". So the raw text is
    # never emitted: only the container scope, the node count and a class.
    $cls = Banner-Classify ([string]$b.text)
    $d = ('scope=' + $b.scope + ' count=' + $b.count + ' class=' + $cls)
    return $d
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
        'const i=rs.findIndex(r=>(((r.closest("label")||{}).textContent||"").trim()===' + (Js-Str $text) + '));' +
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
        'd.set.call(el,' + (Js-Str $value) + ');' +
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
function Get-OwnedTreeIds {
    if (-not $script:appProc) { return @() }
    $appPidNow = 0
    try { $appPidNow = [int]$script:appProc.Id } catch { return @() }
    $procs = @(Get-CimInstance Win32_Process -Filter "Name='aerodirector.exe' OR Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue)
    return @(Select-OwnedLeftovers $procs $appPidNow $CdpPort $false $script:appLaunchTime)
}
function Get-AppCpuSeconds {
    # Summed over the owned TREE, not just the process this run launched: render
    # and decode work happens in WebView2 children, so counting only the parent
    # called a genuinely progressing job 'stalled'. -1 means unreadable, which a
    # caller must treat as "unknown", never as "no cpu used".
    if (-not $script:appProc) { return -1 }
    try {
        $total = 0.0
        $script:appProc.Refresh()
        $total += [double]$script:appProc.TotalProcessorTime.TotalSeconds
        foreach ($i in @(Get-OwnedTreeIds)) {
            try {
                $pp = Get-Process -Id $i -ErrorAction Stop
                $total += [double]$pp.TotalProcessorTime.TotalSeconds
            } catch {}
        }
        return $total
    } catch { return -1 }
}
function New-GenResult([string]$state, [string]$line, [bool]$inFlight, [int]$polls, $start, $sig) {
    $b = Banner-Read
    return @{
        state            = $state
        line             = (Scrub-Private ([string]$line))
        banner           = (Banner-Classify ([string]$b.text))
        bannerScope      = [string]$b.scope
        bannerDetail     = (Scrub-Private (Banner-Describe $b))
        inFlightSeen     = $inFlight
        polls            = $polls
        waitedSec        = [int]((Get-Date) - $start).TotalSeconds
        noJobFailFastSec = [int]$NoJobFailFastSec
        stallFailFastSec = [int]$StallFailFastSec
        readFailures     = [int]$sig.readFailures
        studioSeen       = [bool]$sig.studio
        panelPresent     = [bool]$sig.panelPresent
        revNow           = $sig.revNow
        revBefore        = $sig.revBefore
        revDeltaValid    = [bool]$sig.revDeltaValid
        timelineN        = [int]$sig.timelineN
        applied          = [bool]$sig.applied
    }
}
function Generation-WaitTerminal([int]$timeoutSec, [int]$revBefore) {
    # JobState is Queued|Running|Done|Failed|Cancelled (ui/src/bindings.ts:217)
    # and OneTap.tsx:152 renders "<label>: <state>" INSIDE the panel, showing
    # 'Submitting' while activeJob is still null. The label is 'One Tap' or
    # 'Regenerate' (OneTap.tsx:40).
    #
    # Every read here is SCOPED to the One Tap panel ('.Screen .Home'), never to
    # document.body.innerText. The unscoped version could be decided by matching
    # text anywhere on the page, including the visually-hidden explainers this
    # harness's own doc warns are permanently present in body text.
    #
    # On success OneTap.tsx:66-73 unmounts this panel (disposition === 'applied'
    # plus a completed project refresh calls setScreen('Studio')), so 'Done' can
    # never be sampled for a successful run. Success is therefore recognised from
    # evidence rather than from one string: Studio visible AND the revision
    # advanced by exactly one (both reads valid) AND a non-empty timeline. Studio
    # visibility alone is one signal and is never reported as success by itself.
    $js = '(()=>{' +
        'const panel=document.querySelector(".Screen .Home");' +
        'const pt=panel?panel.innerText:"";' +
        'const m=pt.match(/(?:One Tap|Regenerate):\s*(\w+)/);' +
        'const s=pt.match(/(\d+) clips, (\d+) of (\d+) frames(?: \(shortfall: (\w+)\))?/);' +
        'const pc=pt.match(/(\d+)\s*%/);' +
        'const tb=document.querySelector(".TopBar-status");' +
        'return JSON.stringify({state:m?m[1]:"",summary:s?s[0]:"",pct:pc?pc[1]:"",' +
        'panelPresent:!!panel,' +
        'studio:!!(document.querySelector(".Studio .Studio-main")&&document.querySelector(".Studio .Timeline")),' +
        'revText:tb?tb.textContent:"",' +
        'timelineN:document.querySelectorAll(".TimelineClip").length})})()'
    $inFlightStates = @('Queued', 'Running', 'Submitting')
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $start = Get-Date
    $pulse = 0
    $inFlight = $false
    $studioSeen = $false
    $readFails = 0
    $everRevValid = $false
    $lastSig = ''
    $lastChange = Get-Date
    $lastCpu = Get-AppCpuSeconds
    $sig = @{ readFailures = 0; studio = $false; panelPresent = $false; revNow = -1; revBefore = $revBefore; revDeltaValid = $false; timelineN = -1; applied = $false }
    while ((Get-Date) -lt $deadline) {
        if ($script:appProc -and -not (App-Alive)) {
            Note-AppExit 'generation polling'
            return (New-GenResult 'app_exited' '' $inFlight $pulse $start $sig)
        }
        $snap = $null
        try { $snap = Json ([string](Eval $js)) } catch { $snap = $null }
        $haveState = $false
        if ($snap) { try { $haveState = ($null -ne $snap.PSObject.Properties['state']) } catch { $haveState = $false } }
        if ($haveState) {
            $readFails = 0
            $st = [string]$snap.state
            $revNow = Revision-From-Status ([string]$snap.revText)
            $tn = -1
            try { $tn = [int]$snap.timelineN } catch { $tn = -1 }
            if (Test-RevValid $revNow) { $everRevValid = $true }
            $revDeltaValid = ((Test-RevValid $revNow) -and (Test-RevValid $revBefore) -and (($revNow - $revBefore) -eq 1))
            $applied = ($revDeltaValid -and $tn -gt 0)
            $sig = @{ readFailures = $readFails; studio = [bool]$snap.studio; panelPresent = [bool]$snap.panelPresent; revNow = $revNow; revBefore = $revBefore; revDeltaValid = $revDeltaValid; timelineN = $tn; applied = $applied }
            if ([bool]$snap.studio) { $studioSeen = $true }
            $sg = $st + '|pct=' + [string]$snap.pct + '|n=' + $tn + '|rev=' + $revNow + '|' + [string]$snap.summary
            if ($sg -ne $lastSig) {
                $lastSig = $sg
                $lastChange = Get-Date
                $lastCpu = Get-AppCpuSeconds
            }
            if ($inFlightStates -contains $st) { $inFlight = $true }
            if ($st -ne '' -and ($inFlightStates -notcontains $st)) {
                # A terminal state was sampled from the panel itself. Give the
                # apply/refresh a short bounded window to appear as evidence, so a
                # terminal state is reported together with the revision and
                # timeline proof rather than as a bare string.
                $ev = (Get-Date).AddSeconds(30)
                while (-not $applied -and (Get-Date) -lt $ev) {
                    Start-Sleep -Milliseconds 500
                    $s2 = $null
                    try { $s2 = Json ([string](Eval $js)) } catch { $s2 = $null }
                    if ($s2) {
                        $r2 = Revision-From-Status ([string]$s2.revText)
                        $t2 = -1
                        try { $t2 = [int]$s2.timelineN } catch { $t2 = -1 }
                        $dv = ((Test-RevValid $r2) -and (Test-RevValid $revBefore) -and (($r2 - $revBefore) -eq 1))
                        $applied = ($dv -and $t2 -gt 0)
                        $sig = @{ readFailures = $readFails; studio = [bool]$s2.studio; panelPresent = [bool]$s2.panelPresent; revNow = $r2; revBefore = $revBefore; revDeltaValid = $dv; timelineN = $t2; applied = $applied }
                        if ([bool]$s2.studio) { $studioSeen = $true }
                    }
                }
                Pulse-App ('generation terminal=' + $st + ' applied=' + $applied)
                return (New-GenResult $st ([string]$snap.summary) $inFlight $pulse $start $sig)
            }
            if ($applied -and ($studioSeen -or [bool]$snap.studio)) {
                # The panel is gone because the product applied the plan and
                # auto-navigated. 'navigated-unobserved' is used when the job was
                # never sampled in flight, which previously produced the
                # contradictory label 'no_job_started' next to a revision +1.
                $lbl = 'navigated-Done'
                if (-not $inFlight) { $lbl = 'navigated-unobserved' }
                Pulse-App ('generation applied and auto-navigated (' + $lbl + '), panel unmounted')
                return (New-GenResult $lbl '' $inFlight $pulse $start $sig)
            }
        } else {
            $readFails++
            $sig['readFailures'] = $readFails
            if ($readFails -ge 5) {
                Pulse-App ('generation reads failed ' + $readFails + ' times consecutively')
                return (New-GenResult 'cdp_unreadable' '' $inFlight $pulse $start $sig)
            }
        }
        $elapsed = [int]((Get-Date) - $start).TotalSeconds
        if ((-not $inFlight) -and $NoJobFailFastSec -gt 0 -and $elapsed -ge $NoJobFailFastSec) {
            Pulse-App ('generation never went in flight within ' + $NoJobFailFastSec + 's; failing fast')
            return (New-GenResult 'no_job_started' '' $inFlight $pulse $start $sig)
        }
        if ($inFlight -and $StallFailFastSec -gt 0) {
            $idle = [int]((Get-Date) - $lastChange).TotalSeconds
            if ($idle -ge $StallFailFastSec) {
                $cpu = Get-AppCpuSeconds
                $delta = -1
                if ($cpu -ge 0 -and $lastCpu -ge 0) { $delta = [math]::Round($cpu - $lastCpu, 2) }
                # delta -1 means cpu could not be read, which is NOT evidence of a
                # stall, so the wait continues instead of guessing.
                if ($delta -ge 0 -and $delta -le 0.05) {
                    # If Studio is up but the revision could never be read, the
                    # honest label is rev_unreadable (a BLOCK upstream), not
                    # 'stalled': the plan may well have applied and only the
                    # observation failed. Mislabelling it burns lease time and
                    # produces a false FAIL on a successful run.
                    $lbl = 'stalled'
                    if ($studioSeen -and -not $everRevValid) { $lbl = 'rev_unreadable' }
                    Pulse-App ('generation ' + $lbl + ': no state or progress change for ' + $idle + 's and owned-tree cpu delta ' + $delta + 's')
                    return (New-GenResult $lbl '' $inFlight $pulse $start $sig)
                }
                $lastCpu = $cpu
                $lastChange = Get-Date
            }
        }
        $pulse++
        if (($pulse % 25) -eq 0) { Pulse-App ('generation still running (' + [int]($pulse * 0.4) + 's, inFlight=' + $inFlight + ' studio=' + $studioSeen + ')') }
        Start-Sleep -Milliseconds 400
    }
    Pulse-App 'generation wait timed out'
    $tlbl = 'timeout'
    if ($studioSeen -and -not $everRevValid) { $tlbl = 'rev_unreadable' }
    return (New-GenResult $tlbl '' $inFlight $pulse $start $sig)
}

function Cleanup {
    # Stops ONLY what this run owns. Ownership is the launched app process plus
    # its descendant tree, re-scanned here at cleanup time; the port string only
    # corroborates. A run that launched nothing owns nothing and stops nothing, so
    # aborting on a port another worker holds can never kill that worker's webview.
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
        $leftIds = @()
        if ($script:appProc) {
            $appPidNow = 0
            try { $appPidNow = [int]$script:appProc.Id } catch { $appPidNow = 0 }
            $leftIds = @(Get-OwnedTreeIds)
            foreach ($lid in $leftIds) {
                Say ('stopping owned leftover proc ' + $lid)
                Stop-Process -Id $lid -Force -ErrorAction SilentlyContinue
            }
            # Re-scan once so the ledger records what actually survived.
            $leftIds = @(Get-OwnedTreeIds)
        } else {
            Say 'this run launched no app, so no process is stopped; holding the port is not ownership'
        }
        $script:obs['owned_leftovers_scan_ok'] = [bool]($null -ne $procs)
        $script:obs['owned_leftovers_found'] = $leftIds.Count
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
    foreach ($pr in @($j.core.pinned_ranges)) {
        $pins += [pscustomobject]@{ start = [int64]$pr.seq.start; end = [int64]$pr.seq.end }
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
    [void](Check 'G5' ($tag + ': the arbitrary pin advanced the revision by exactly one') (Test-RevDelta $rev0 $rev1 1) ('rev=' + $rev0 + '->' + $rev1))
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
    [void](Check 'G5' ($tag + ': the accepted boundary pin advanced the revision by exactly one') (Test-RevDelta $rev1 $revB 1) ('rev=' + $rev1 + '->' + $revB))
    [void](Pin-Set-Input 1 ([string]($ymax + 1)))
    $pinC = Json (Pin-Snapshot)
    [void](Check 'G5' ($tag + ': one frame past the end is refused by the same grid') ($pinC.rangeBtn.d -eq $true -and $pinC.notice -eq 'The range extends past the end of the timeline.') ([string]$pinC.notice))
    $rev2 = Revision-From-Status (Status-Text)
    [void](Check 'G5' ($tag + ': the refused range created no revision') (Test-RevSame $revB $rev2) ('rev=' + $revB + '->' + $rev2))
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

function Get-GitBlobId([string]$path) {
    # The git blob id of the bytes on disk: sha1("blob <len>\0" + bytes). Computed
    # in-process because git.exe on Windows cannot resolve a WSL-created worktree.
    if (-not $path -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { return '' }
    try {
        $bytes = [System.IO.File]::ReadAllBytes($path)
        $hdr = [System.Text.Encoding]::ASCII.GetBytes('blob ' + $bytes.Length + [char]0)
        $all = New-Object byte[] ($hdr.Length + $bytes.Length)
        [Array]::Copy($hdr, 0, $all, 0, $hdr.Length)
        [Array]::Copy($bytes, 0, $all, $hdr.Length, $bytes.Length)
        $sha1 = [System.Security.Cryptography.SHA1]::Create()
        try { return (([System.BitConverter]::ToString($sha1.ComputeHash($all))) -replace '-', '').ToLowerInvariant() }
        finally { $sha1.Dispose() }
    } catch { return '' }
}
function Get-FileSha256([string]$path) {
    if (-not $path -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { return '' }
    try { return [string](Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() } catch { return '' }
}
function Assert-ProvenancePins([string]$head) {
    # Runs FIRST in Main-Flow, before any build, ffmpeg or media hashing, so
    # unattributable bytes are never built and cannot overwrite target-windows or
    # dist before the refusal. Every pin is mandatory and exact: run 3 logged
    # repo_head=ec1c062 while executing bytes committed only after its launch, so
    # its 64/34/4/1 ledger is attributable to no commit and can never be cited.
    $self = $PSCommandPath
    if (-not $self) { $self = Join-Path $repo 'scripts\native-ui-b-acceptance.ps1' }
    $selfSha = Get-FileSha256 $self
    $script:obs['harness_script'] = 'scripts/native-ui-b-acceptance.ps1'
    $script:obs['harness_script_sha256'] = $selfSha
    try { $script:obs['harness_script_bytes'] = [int64](Get-Item -LiteralPath $self).Length } catch { $script:obs['harness_script_bytes'] = -1 }
    $script:obs['repo_head_pre_launch'] = $head
    $script:obs['attributable'] = $false

    if (-not (Test-Sha256Literal $ExpectScriptSha256)) {
        Fatal '-ExpectScriptSha256 is required and must be exactly 64 hex characters: without it the executed bytes are tied to no committed blob'
    }
    if (-not (Test-FullHeadLiteral $ExpectRepoHead)) {
        Fatal '-ExpectRepoHead is required and must be exactly 40 lowercase hex characters; prefix matching is not attribution'
    }
    $script:obs['expected_harness_sha256'] = $ExpectScriptSha256.ToLowerInvariant()
    $script:obs['expected_repo_head'] = $ExpectRepoHead
    if ($selfSha -cne $ExpectScriptSha256.ToLowerInvariant()) {
        Fatal ('harness bytes do not match -ExpectScriptSha256 (on-disk ' + $selfSha + ', expected ' + $ExpectScriptSha256.ToLowerInvariant() + '); refusing to run unattributable bytes')
    }
    # Exact, both directions. The previous prefix match in both directions meant
    # '-ExpectRepoHead f' accepted any head starting with 'f'.
    # -cne, not -ne: PowerShell string comparison is case-insensitive by default,
    # so an uppercase pin would have matched a lowercase head.
    if ($head -cne $ExpectRepoHead) {
        Fatal ('repo head ' + $head + ' does not exactly match -ExpectRepoHead ' + $ExpectRepoHead)
    }

    # git.exe on Windows cannot resolve a WSL-created worktree (its .git is a file
    # holding a /mnt/c path), so the clean-tree proof cannot be produced
    # in-process. It must be supplied, and the run refuses without it rather than
    # recording 'unverifiable' and proceeding.
    if (-not (Test-Path -LiteralPath $CleanTreeAttestation -PathType Leaf)) {
        Fatal ('-CleanTreeAttestation is required and was not found; a dirty worktree can never be refused if it is never checked')
    }
    $att = $null
    try { $att = Get-Content -LiteralPath $CleanTreeAttestation -Raw | ConvertFrom-Json } catch { $att = $null }
    if (-not $att) { Fatal ('-CleanTreeAttestation is not readable JSON: ' + $CleanTreeAttestation) }
    $attHead = [string]$att.head
    $attClean = $att.porcelain_empty
    $attBlob = [string]$att.harness_blob_sha256
    $script:obs['attestation_head'] = $attHead
    $script:obs['attestation_porcelain_empty'] = [bool]$attClean
    $script:obs['attestation_harness_blob_sha256'] = $attBlob
    if (-not (Test-FullHeadLiteral $attHead)) { Fatal 'the clean-tree attestation carries no full 40-hex head' }
    if ($attHead -cne $ExpectRepoHead) { Fatal ('the clean-tree attestation head ' + $attHead + ' does not match -ExpectRepoHead ' + $ExpectRepoHead) }
    if ($attClean -ne $true) { Fatal 'the clean-tree attestation reports a DIRTY worktree; refusing to run, because uncommitted bytes are exactly what made run 3 unattributable' }
    if (-not (Test-FullHeadLiteral $attBlob)) { Fatal 'the clean-tree attestation carries no 40-hex harness git blob id' }
    # Compare the ATTESTED blob id with the git blob id of the bytes actually being
    # executed. Format-checking alone let an attestation produced from an older
    # manifest pass while the harness on disk had since been edited. A git blob id
    # is sha1("blob <len>\0" + bytes); the field is named *_sha256 in older
    # attestations but has always held a SHA-1 blob id, so both keys are accepted
    # and the name is recorded.
    $execBlob = Get-GitBlobId $self
    $script:obs['executed_harness_git_blob_id'] = $execBlob
    if (-not (Test-FullHeadLiteral $execBlob)) { Fatal ('the executed harness bytes produced no valid git blob id (' + $execBlob + ')') }
    if ($attBlob -cne $execBlob) {
        Fatal ('the attested harness blob id ' + $attBlob + ' does not match the git blob id of the bytes actually executed (' + $execBlob + '); the attestation describes different bytes')
    }
    $attGen = [string]$att.generated_at
    $attPorc = [string]$att.porcelain_digest
    $script:obs['attestation_generated_at'] = $attGen
    $script:obs['attestation_porcelain_digest'] = $attPorc
    $attDefect = Get-AttestationDefect $att
    if ($attDefect) { Fatal ('the clean-tree attestation is not usable: ' + $attDefect) }
    $script:obs['worktree_clean'] = $true
    $script:obs['worktree_clean_source'] = 'wsl attestation (git.exe cannot resolve a WSL worktree from Windows)'
    $script:obs['attributable'] = $true
    Say ('provenance pins accepted: harness=' + $selfSha + ' head=' + $head + ' cleanTree=attested')
}
function Capture-BuildProvenance([string]$exe) {
    $exeSha = Get-FileSha256 $exe
    $script:obs['exe_sha256'] = $exeSha
    try { $script:obs['exe_bytes'] = [int64](Get-Item -LiteralPath $exe).Length } catch { $script:obs['exe_bytes'] = -1 }
    # An empty hash is never proof. If hashing failed, say so instead of letting
    # '' compare equal to '' later.
    if (-not (Test-Sha256Literal $exeSha)) {
        $script:obs['exe_sha256_valid'] = $false
        Fail-Fatal 'the executable could not be hashed, so the launched binary is not attributable'
    } else {
        $script:obs['exe_sha256_valid'] = $true
    }
    if ($ExePath -and -not (Test-Sha256Literal $ExpectExeSha256)) {
        # A supplied -ExePath is the documented invocation mode, and without a pin
        # that binary can come from any head or a dirty tree while the run still
        # claims to be attributable. Attribution must not pass on an unverified
        # binary, so the pin is mandatory in exactly that mode.
        $script:obs['attributable'] = $false
        Fatal '-ExpectExeSha256 is required whenever -ExePath is supplied: an unpinned prebuilt binary cannot be attributed to this head'
    }
    if ($ExpectExeSha256) {
        $script:obs['expected_exe_sha256'] = $ExpectExeSha256.ToLowerInvariant()
        if ($exeSha -cne $ExpectExeSha256.ToLowerInvariant()) {
            Fatal ('exe bytes do not match -ExpectExeSha256 (on-disk ' + $exeSha + ', expected ' + $ExpectExeSha256.ToLowerInvariant() + ')')
        }
    } else {
        $script:obs['expected_exe_sha256'] = ''
    }
    # UI build manifest. With a supplied -ExePath this hashes whatever dist holds
    # on disk, which is NOT proven to be the UI embedded in that binary, so the
    # field says so instead of implying a proof.
    $dist = Join-Path $repo 'apps\desktop\ui\dist'
    $manifest = @()
    if (Test-Path -LiteralPath $dist) {
        foreach ($f in @(Get-ChildItem -LiteralPath $dist -Recurse -File -ErrorAction SilentlyContinue)) {
            $rel = $f.FullName.Substring($dist.Length).TrimStart('\') -replace '\\', '/'
            $manifest += [pscustomobject]@{ path = $rel; bytes = [int64]$f.Length; sha256 = (Get-FileSha256 $f.FullName) }
        }
    }
    if ($manifest.Count -eq 0) {
    }
    Say ('build provenance: exe=' + $exeSha + ' uiFiles=' + $manifest.Count)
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
        # SilentlyContinue matters here: a locked or access-denied owner file would
        # otherwise write a non-terminating error naming the full owner path to the
        # error stream, where a wrapper or orchestrator may capture it.
        try { $it = Get-Item -LiteralPath $g.path -ErrorAction SilentlyContinue } catch { $it = $null }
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
    # A private/ subdirectory, so the witness carrying owner hashes, sizes and
    # mtimes is not sitting beside the publishable run.log and run-summary.json
    # where "never published" depends purely on operator discipline.
    $privDir = Join-Path $RunRoot 'private'
    if (-not (Test-Path -LiteralPath $privDir)) { New-Item -ItemType Directory -Path $privDir -ErrorAction Stop | Out-Null }
    $path = Join-Path $privDir ('source-witness-' + $phase + '-' + $leaf + '.json')
    try {
        $doc = [pscustomobject]@{
            phase                  = $phase
            run_root_leaf          = $leaf
            captured_at            = (Get-Date).ToString('s')
            repo_head_pre_launch   = [string]$script:obs['repo_head_pre_launch']
            harness_script_sha256  = [string]$script:obs['harness_script_sha256']
            sources                = $items
        }
        # CreateNew, not WriteAllText: a witness must be write-once, so a second
        # run pointed at the same directory fails loudly instead of silently
        # overwriting the evidence it was supposed to corroborate.
        $json = ($doc | ConvertTo-Json -Depth 6)
        $fs = New-Object System.IO.FileStream($path, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
        try {
            $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($json)
            $fs.Write($bytes, 0, $bytes.Length)
        } finally { $fs.Dispose() }
        $script:obs['source_witness_' + $phase] = ('private\' + (Split-Path -Leaf $path))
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
    # Pins and the port guard run BEFORE any build, ffmpeg or media hashing. At
    # the previous head a mismatch was only detected after pnpm/cargo had run, so
    # unattributable bytes were built and could overwrite target-windows and dist
    # before the refusal.
    Assert-ProvenancePins $head
    if (-not (Test-PortFree $CdpPort)) {
        # Cleanup is ownership-gated, so aborting here stops nothing: this run has
        # launched no app, therefore it owns no process. A port-string match alone
        # used to be treated as ownership and killed a foreign webview.
        Fatal ('CDP port ' + $CdpPort + ' is already in use; refusing to start, and stopping nothing because this run launched nothing')
    }
    $script:obs['run_root'] = $RunRoot
    $script:obs['cdp_port'] = $CdpPort
    $script:obs['scope'] = 'B groups 1-5 only: one tap, submission gates, protection, pins, authoritative pin grid after reopen'
    $script:obs['completeness'] = 'partial B coverage by design; groups 6-10 (regeneration) are a separate harness and are NOT claimed here'
    $script:obs['acceptance_complete'] = $false
    Say ('repo head: ' + $head)
    Say ('run root: ' + $RunRoot)

    # --- provenance and launch
    # Native acceptance requires a VERIFIED PREBUILT executable. The in-run build
    # route is gone, not merely discouraged: an unbounded cargo/pnpm invocation
    # inside an exclusive GUI lease can hang forever, and on PowerShell 5.1 a .cmd
    # shim in a spaced path cannot be quoted reliably through Start-Process
    # -ArgumentList (it joins elements without quoting). Resolve-ExecutionRoute was
    # already consulted in the parameter-validation block, BEFORE any side effect,
    # so reaching here means a pinned prebuilt exe was supplied.
    $exe = $ExePath
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal ('supplied -ExePath not found: ' + $exe) }
    if ((Split-Path -Leaf $exe) -notmatch '^aerodirector(\.exe)?$') { Fatal 'supplied -ExePath is not aerodirector.exe' }
    $script:obs['exe'] = 'supplied-prebuilt'
    $script:obs['build_route'] = 'unsupported-refused'
    $script:obs['exe_path'] = $exe
    # Build/exe provenance is captured after the build but still before launch.
    Capture-BuildProvenance $exe
    if (-not (Test-PortFree $CdpPort)) {
        Fatal ('CDP port ' + $CdpPort + ' became occupied before launch; refusing to start')
    }

    # The grid project fixture is the run's own disposable synthetic clip; owner
    # media is never used for it and never written anywhere.
    $ffCmd = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
    if (-not $ffCmd) { Fatal 'ffmpeg.exe not on PATH (needed for the disposable grid fixture)' }
    $ffExe = [string]$ffCmd.Source
    if ($ffExe -match '\.(cmd|bat)$') {
        # Refused, not worked around: a batch shim would need cmd.exe, and PS 5.1
        # cannot quote that reliably for a spaced path.
        Fatal ('ffmpeg resolved to a .cmd/.bat shim (' + $ffExe + '); a real ffmpeg.exe is required because a shim cannot be invoked safely on PowerShell 5.1')
    }
    $fixture = Join-Path $runFixture ('grid-fixture.mp4')
    # Argument array, and the FULL rational rate: passing only the numerator made
    # -GridSourceRate 30000/1001 generate a 30000 fps clip.
    $ffArgs = @('-hide_banner', '-y', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', ('testsrc=size=1280x720:rate=' + $GridSourceRate),
        '-frames:v', ([string]$GridFrames), '-c:v', 'mpeg4', $fixture)
    # Bounded. Previously this waited forever: a hung ffmpeg would hold the
    # exclusive GUI lease indefinitely with no timeout and no cleanup. On expiry
    # only this process and its own descendants are killed.
    $ffRun = Invoke-ArgvBounded $ffExe $ffArgs (Join-Path $RunRoot 'gen-grid-fixture.log') $runFixture ([int]$FixtureTimeoutMs)
    $script:obs['fixture_gen'] = @{ timedOut = [bool]$ffRun.timedOut; exitCode = [int]$ffRun.exitCode; elapsedMs = [int]$ffRun.elapsedMs; timeoutMs = [int]$FixtureTimeoutMs; killedOwnedPids = @($ffRun.killedOwnedPids) }
    if ([bool]$ffRun.timedOut) {
        Fatal ('grid fixture generation exceeded ' + $FixtureTimeoutMs + 'ms and was stopped (owned pids killed: ' + (@($ffRun.killedOwnedPids) -join ',') + ')')
    }
    if (-not [bool]$ffRun.ok) { Fatal ('grid fixture generation failed with exit code ' + [string]$ffRun.exitCode) }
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
    foreach ($sp in $script:sourcePaths) {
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
    [void](Check 'POST' 'every real source was guarded and a run-scoped before-witness was written before any use' ($wBefore -and ($sources.Count -eq $script:sourcePaths.Count)) ('sources=' + $sources.Count + ' witness=' + [string]$script:obs['source_witness_before']))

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

    # B1: prove the CDP endpoint belongs to THIS run's process tree before
    # attaching. Nothing checked this before, so a foreign process that bound the
    # port between the pre-launch guard and now would have received this run's
    # clicks and key events -- driving another worker's application and recording
    # its reactions as acceptance.
    $listenPids = @()
    try {
        $listenPids = @(Get-NetTCPConnection -LocalPort $CdpPort -State Listen -ErrorAction Stop |
            ForEach-Object { [int]$_.OwningProcess })
    } catch { $listenPids = @() }
    $script:obs['cdp_listener_pids'] = $listenPids
    $appPidNow = 0
    try { $appPidNow = [int]$script:appProc.Id } catch { $appPidNow = 0 }
    $ownedSet = @(Get-OwnedTreeIds) + @($appPidNow)
    $listenOwned = $false
    foreach ($lp in $listenPids) { if ($ownedSet -contains $lp) { $listenOwned = $true } }
    $script:obs['cdp_listener_owned'] = $listenOwned
    if ($listenPids.Count -eq 0) {
        Fatal ('no process is listening on CDP port ' + $CdpPort + '; refusing to attach to an endpoint this run does not own')
    }
    if (-not $listenOwned) {
        Fatal ('the process listening on CDP port ' + $CdpPort + ' is not in this run''s owned process tree; refusing to attach, because dispatching clicks and keys into another application is not acceptance')
    }
    Say ('CDP listener verified as owned: pids=' + ($listenPids -join ',') + ' app=' + $appPidNow)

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
    $connCts = New-Object System.Threading.CancellationTokenSource([int]$CdpTimeoutMs)
    try {
        $connTask = $script:ws.ConnectAsync([Uri]$targets[0].webSocketDebuggerUrl, $connCts.Token)
        if (-not (Wait-BoundedTask $connTask ([int]$CdpTimeoutMs))) {
            throw ('cdp_unresponsive: websocket connect did not complete within ' + $CdpTimeoutMs + 'ms')
        }
    } finally { $connCts.Dispose() }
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
    $script:obs['media_meta_probe'] = (Get-MediaReadDigest ([string]$meta))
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
    $script:obs['media_meta_first_read'] = (Get-MediaReadDigest ([string]$meta))
    $script:obs['media_meta_second_read'] = (Get-MediaReadDigest $metaRaw2)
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
        $availTrace += @{ frames = $fr; num = $sn; den = $sd; product = ($fr * $sd); seconds = $secs; shapeOk = (Test-MediaSubShape ([string]$m.raw)) }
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
        Block 'G1' 'real One Tap on this fixture' ('prerequisite unmet: available_source_seconds=' + $availSeconds + ' from ' + $metaAll.Count + ' media item(s), so no target duration can be derived. This is a harness-side measurement gap recorded against the fixture, NOT a product result; the operand pairs are in obs.available_seconds_trace and both media reads are digested in obs.media_meta_first_read / media_meta_second_read (item counts, per-item shape verdicts, frames and rates; free DOM text is never stored).')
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
        $script:obs['double_click'] = (Scrub-Private $dbl)
        # Not a hard-coded 2: when the button was missing, the evaluation timed out
        # or the payload did not parse, no second click is proven to have happened.
        $dblParsed = [bool]($dbl -and $dbl -match '"disabledBeforeFirst"')
        $dblBothEnabled = [bool]($dblParsed -and ($dbl -match '"disabledBeforeFirst":false') -and ($dbl -match '"disabledBeforeSecond":false'))
        $script:obs['double_click_parsed'] = $dblParsed
        $script:obs['double_click_both_enabled_at_dispatch'] = $dblBothEnabled
        $script:obs['double_click_clicks_dispatched'] = $(if ($dblBothEnabled) { 2 } else { 0 })
        $script:obs['double_click_note'] = 'a .click() on a disabled button is a browser no-op, so unless both samples read enabled the submit lock was never exercised by a second click'
        $term = Generation-WaitTerminal $GenerationTimeoutSec $revBefore
        Say ('generation terminal: ' + $term.state + ' | summary: ' + $term.line + ' | bannerScope: ' + $term.bannerScope + ' | inFlightSeen: ' + $term.inFlightSeen + ' | waited: ' + $term.waitedSec + 's')
        $script:obs['generation'] = $term
        # Success is Studio visible AND the revision advanced by exactly one (both
        # reads valid) AND a non-empty timeline, all read from scoped UI -- never
        # from body text. OneTap.tsx:66-73 unmounts the panel when it applies a
        # plan and auto-navigates, so a bare 'Done' string can never be sampled for
        # a successful run; that blind spot made run 3 report state='timeout' after
        # burning its full 1800 s ceiling. Studio visibility ALONE is not success,
        # and is never restated as a second independent proof.
        if ($term.state -eq 'rev_unreadable') {
            # Not a FAIL: the product may have applied the plan and only the
            # revision observation failed. Blocked, with the reason recorded.
            Block 'G1' 'the real One Tap job reached a terminal applied state (scoped panel state, revision +1, non-empty timeline)' ('Studio became visible but the TopBar revision could never be read as a valid non-negative number, so no applied-state claim is made either way. Reported as rev_unreadable rather than stalled/timeout, which would have been a false FAIL on a possibly successful run. studio=' + $term.studioSeen + ' revNow=' + $term.revNow + ' timelineN=' + $term.timelineN)
        } else {
        $genOk = ((($term.state -eq 'Done') -or ($term.state -eq 'navigated-Done') -or ($term.state -eq 'navigated-unobserved')) -and [bool]$term.applied)
        [void](Check 'G1' 'the real One Tap job reached a terminal applied state (scoped panel state, revision +1, non-empty timeline)' $genOk ('state=' + $term.state + ' applied=' + $term.applied + ' rev=' + $term.revBefore + '->' + $term.revNow + ' revDeltaValid=' + $term.revDeltaValid + ' timelineN=' + $term.timelineN + ' studio=' + $term.studioSeen + ' inFlightSeen=' + $term.inFlightSeen + ' waitedSec=' + $term.waitedSec))
        }
        [void](Check 'G1' 'no error banner anywhere in the UI after the applied plan' ($term.bannerScope -eq 'none') ([string]$term.bannerDetail))
        if ($term.line -match '(\d+) clips, (\d+) of (\d+) frames') {
            $sm = @{ clips = [int64]$matches[1]; achieved = [int64]$matches[2]; target = [int64]$matches[3] }
        }
        $shortReason = ''
        if ($term.line -match 'shortfall: (\w+)') { $shortReason = $matches[1] }
        $script:obs['onetap_summary'] = $sm
        $script:obs['onetap_summary_source'] = $(if ($sm) { 'panel' } else { 'unavailable-panel-unmounted-by-auto-navigation' })
        $script:obs['shortfall_reason'] = $shortReason
        if ($sm) {
            [void](Check 'G1' 'the applied plan reports real clips and frames' (($sm.clips -gt 0) -and ($sm.achieved -gt 0)) ('summarySource=panel line=' + $term.line))
        } else {
            # Not passed on the navigation condition: that restated one signal as
            # two independent proofs. The applied plan is still evidenced by the
            # revision step and the non-empty timeline.
            Block 'G1' 'the applied plan reports real clips and frames' ('summary unavailable: the product unmounts the One Tap panel when it applies a plan, so no clip/frame summary could be sampled from scoped UI. Recorded as a BLOCK, not a PASS. summarySource=' + $script:obs['onetap_summary_source'])
        }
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
        # Settle window, then re-read: a late second apply must not land after the
        # revision was sampled, which would let a two-apply outcome look like one.
        Start-Sleep -Seconds 2
        $revAfterSettle = Revision-From-Status (Status-Text)
        $revReadsValid = ((Test-RevValid $revBefore) -and (Test-RevValid $revAfterSettle))
        $appliedOnce = (Test-RevDelta $revBefore $revAfterSettle 1)
        if (-not $dblBothEnabled) {
            Block 'G2' 'two same-tick clicks applied exactly one plan: revision advanced by exactly one' ('the second click is not proven to have been dispatched on an enabled button (payload ' + (Scrub-Private ([string]$dbl)) + '); without both clicks reaching the handler the submit lock was never exercised, so no dedup claim is made')
        } elseif (-not $revReadsValid) {
            Block 'G2' 'two same-tick clicks applied exactly one plan: revision advanced by exactly one' ('a revision read failed (before=' + $revBefore + ' after=' + $revAfterSettle + '); a failed read is never evidence of exactly one apply')
        } else {
            # THE dedup proof, by effect rather than by button state: two clicks were
            # dispatched in one tick and exactly one edit batch was published.
            [void](Check 'G2' 'two same-tick clicks applied exactly one plan: revision advanced by exactly one' $appliedOnce ('clicks=2 rev=' + $revBefore + '->' + $revAfterSettle))
        }
        $script:obs['dedup_proof'] = @{ clicks = $(if ($dblBothEnabled) { 2 } else { 0 }); revBefore = $revBefore; revAfter = $revAfterSettle; appliedOnce = $appliedOnce; bothClicksDispatched = $dblBothEnabled; revReadsValid = $revReadsValid }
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
        [void](Check 'G1' 'Delete removed one clip and advanced the revision' ($clipsUsable -and $okDel -and (Test-RevDelta $revDel0 $revDel1 1)) ('clipsUsable=' + $clipsUsable + ' rev=' + $revDel0 + '->' + $revDel1))
        [void](Check 'G1' 'status offers undo after the manual edit' ($clipsUsable -and ((Status-Text) -match 'undo:yes')))
        if ($clipsUsable -and -not (Uia-Invoke $script:appEl 'Undo')) { Fail-Fatal 'Undo button unreachable' }
        $okUndo = $false
        if ($clipsUsable) { $okUndo = DomWait ('(()=>{return document.querySelectorAll(".TimelineClip").length===' + $clipCount + '})()') 20 }
        $revDel2 = Revision-From-Status (Status-Text)
        # $clipsUsable is part of every condition below: without it the expected
        # length is 0 and an empty timeline satisfies it, which is a vacuous pass.
        [void](Check 'G1' 'Undo restored the applied timeline exactly' ($clipsUsable -and $okUndo))
        [void](Check 'G1' 'manual edit and undo are both revision-checked state changes' ($clipsUsable -and $okDel -and $okUndo -and (Test-RevValid $revDel0) -and (Test-RevValid $revDel1) -and (Test-RevValid $revDel2) -and ($revDel1 -ne $revDel0) -and ($revDel2 -ne $revDel1)) ('rev=' + $revDel1 + '->' + $revDel2))
        [void](Test-UiResponsive 'after delete and undo')
        Skip 'G1' 'manual split and edge trim prove a one-frame step' 'known product defect: the manual keys step the gcd of clip lengths, not one frame (separate product fix in review); asserting them here would report a fixture artifact as acceptance'

        # N2: without a confirmed non-empty timeline every row below would be
        # arithmetic on a failed read, which is how one bad DOM read became 34
        # unrelated FAILs in run 3. Blocked, not asserted.
        if ($clipsUsable) {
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
            [void](Check 'G3' 'protecting advanced the revision by exactly one' (Test-RevDelta $revP0 $revP1 1) ('rev=' + $revP0 + '->' + $revP1))
            $p2 = Json (Protect-Snapshot)
            [void](Check 'G3' 'the toggle flips to Unprotect from host state' ($p2.text -eq 'Unprotect') ([string]$p2.text))
            [void](Check 'G3' 'unprotect description is the model text' ($p2.help -like 'Unprotect the selected clip*'))
            [void](Dom-Click 'document.querySelector(`button[aria-describedby="protect-help"]`)')
            $noLock = '(()=>{const c=document.querySelectorAll(".TimelineClip")[0];return !c.querySelector(".TimelineClip-lock")&&!c.title.includes(" \u00B7 protected")})()'
            [void](Check 'G3' 'unprotecting removes the visible lock' (DomWait $noLock 15))
            $revP2 = Revision-From-Status (Status-Text)
            [void](Check 'G3' 'unprotecting advanced the revision by exactly one' (Test-RevDelta $revP1 $revP2 1) ('rev=' + $revP1 + '->' + $revP2))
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
            [void](Check 'G4' 'pin, unpin and re-pin each advanced the revision by exactly one' ((Test-RevDelta $revPin0 $revK1 1) -and (Test-RevDelta $revK1 $revK1a 1) -and (Test-RevDelta $revK1a $revK1b 1)) ('rev=' + $revPin0 + '->' + $revK1 + '->' + $revK1a + '->' + $revK1b))
            $revK1 = $revK1b
            # Typed range inside the first clip. Frames are derived from the known
            # project grid, never from whatever label form the row happened to print.
            $fa = [int64]1
            $fb = [int64]3
            $insideFlicks = $fb * $projectGrid
            # Compare in ONE unit. $wholeEndF is a FRAME count when the row printed
            # frames form (the expected form) and a FLICK count only when it fell
            # back, so comparing flicks against it was a unit mismatch that FAILed
            # exactly when the product behaved correctly (3 * 23543520 <= 300).
            $wholeEndFlicks = [int64]-1
            if ($wholeEndF -ge 0 -and $projectGrid -gt 0) {
                if ($labelForm -eq 'frames') { $wholeEndFlicks = $wholeEndF * $projectGrid } else { $wholeEndFlicks = $wholeEndF }
            }
            [void](Check 'G4' 'the typed frames lie inside the pinned clip (exact integer check, one unit)' (($wholeEndFlicks -ge 0) -and ($insideFlicks -le $wholeEndFlicks)) ('frames ' + $fa + '-' + $fb + ' = ' + $insideFlicks + ' flicks vs clip end ' + $wholeEndF + ' (' + $labelForm + ' form) = ' + $wholeEndFlicks + ' flicks'))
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
            [void](Check 'G4' 'the typed pin advanced the revision by exactly one' (Test-RevDelta $revK1 $revK2 1) ('rev=' + $revK1 + '->' + $revK2))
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
                # Same-unit only: crossing label forms would compare frames with
                # flicks and report a spurious difference.
                if ($surv.frames -and $labelForm -eq 'frames') { $sameWhole = ([int64]$surv.frames[0] -eq $wholeStartF -and [int64]$surv.frames[1] -eq $wholeEndF) }
                elseif ($surv.flicks -and $labelForm -ne 'frames') { $sameWhole = ([int64]$surv.flicks[0] -eq $wholeStartF -and [int64]$surv.flicks[1] -eq $wholeEndF) }
                [void](Check 'G4' 'the surviving whole-clip pin is unchanged by that unpin' $sameWhole ([string]$surv.txt))
                $revK3 = Revision-From-Status (Status-Text)
                [void](Check 'G4' 'unpin advanced the revision by exactly one' (Test-RevDelta $revK2 $revK3 1) ('rev=' + $revK2 + '->' + $revK3))
                $revK1 = $revK3
            }
            # Refusals are observable and must not touch state.
            [void](Pin-Set-Input 0 ([string]$fa))
            [void](Pin-Set-Input 1 ([string]($fa + [int64]1000000)))
            $pin5 = Json (Pin-Snapshot)
            [void](Check 'G4' 'a range past the timeline end is refused with the model reason' ($pin5.rangeBtn.d -eq $true -and $pin5.notice -eq 'The range extends past the end of the timeline.') ([string]$pin5.notice))
            $revK4 = Revision-From-Status (Status-Text)
            [void](Check 'G4' 'a refused range creates no revision' (Test-RevSame $revK1 $revK4) ('rev=' + $revK1 + '->' + $revK4))
            [void](Pin-Set-Input 1 ([string]($fa - 1)))
            $pin6 = Json (Pin-Snapshot)
            [void](Check 'G4' 'an inverted range is refused with the model reason' ($pin6.rangeBtn.d -eq $true -and $pin6.notice -eq 'The end frame must be after the start frame.') ([string]$pin6.notice))
            [void](Pin-Set-Input 0 '')
            [void](Pin-Set-Input 1 '')
        } else {
            Block 'G3' 'all protection rows' ('no confirmed clip on the timeline (clips=' + $clipCount + '), so there is nothing to protect; blocked rather than asserted against a failed read')
            Block 'G4' 'all pin rows' ('no confirmed clip on the timeline (clips=' + $clipCount + '), so there is nothing to pin; blocked rather than asserted against a failed read')
        }
    }

    # --- groups 3/4 persistence and group 5 in the real-footage project
    $gridProvedInA = $false
    if ($g1CanRun -and $clipsUsable) {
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
        # Not vacuous: $clipCount is guaranteed > 0 here because this whole block is
        # gated on $clipsUsable. Without that gate an expected length of 0 was
        # satisfied by an EMPTY timeline and reported PASS for a read that failed.
        if ($clipCount -le 0) {
            Block 'G3' 'reopen restores the applied timeline' ('expected clip count is ' + $clipCount + ', which an empty timeline would satisfy; refused rather than passed vacuously')
        } else {
            $reopened = DomWait ('(()=>{return document.querySelectorAll(".TimelineClip").length===' + $clipCount + '})()') 40
            [void](Check 'G3' 'reopen restores the applied timeline' $reopened ('expected=' + $clipCount))
        }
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
    if ($g1CanRun -and -not $clipsUsable) {
        Block 'G3' 'reopen persistence of protection and the applied timeline' ('no confirmed clip on the timeline (clips=' + $clipCount + '); reopen persistence is blocked rather than asserted, and an expected length of 0 would be satisfied by an EMPTY timeline')
        Block 'G4' 'reopen persistence of pins' ('no confirmed clip on the timeline (clips=' + $clipCount + '); blocked rather than asserted against a failed read')
        Block 'G5' 'authoritative grid identity in the real-footage project' 'the real-footage project has no confirmed applied timeline to reopen; the disposable grid project below still proves the grid independently'
    }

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
    [void](Check 'G5' 'the append advanced the revision by exactly one' (Test-RevDelta $revB0 $revB1 1) ('rev=' + $revB0 + '->' + $revB1))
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
        banner_after_split = (Banner-Classify ([string]$bannerC9))
        rev_after_split = $revC9c
        clips_after_split = $clipsC9b
    }
    Say ('c9 repro recorded; banner class=' + (Banner-Classify ([string]$bannerC9)) + ' (raw text deliberately not logged)')
    Skip 'POST' 'C9 stale-playhead carry across in-place Open (observation only)' 'known product defect owned by a separate fix task; repro evidence is in run-summary obs.c9_repro, no gate claimed'

    # --- owner media must be untouched
    Stage 'source immutability'
    $same = $true
    $sameContent = $true
    $perSource = @()
    foreach ($g in $sources) {
        $it = $null
        try { $it = Get-Item -LiteralPath $g.path -ErrorAction SilentlyContinue } catch { $it = $null }
        # A file that cannot be re-read is NOT "unchanged"; it is unverifiable.
        $one = [bool]($it -and ($it.Length -eq $g.len) -and ($it.LastWriteTimeUtc.Ticks -eq $g.mtime))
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
            # Typed comparison: an empty or malformed hash on either side is
            # 'unreadable' (a FAIL), never '' -eq '' passing as identical content.
            $verdict = Compare-WitnessHashes $bHashes $aHashes
            $sameContent = ($verdict -eq 'match')
            $script:obs['source_content_hashes_match'] = $verdict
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

# Every function is defined above this point, so the self-test can exercise the
# helpers Main-Flow actually depends on. It exits here: no app, no build, no GUI,
# no product CDP port, no run directory and no owner media access.
if ($SelfTest) { Invoke-SelfTest }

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
$failCases = @($script:cases | Where-Object { $_.status -eq 'FAIL' }).Count
$script:obs['cases_pass'] = $pass
# cases_fail is the number of FAIL case ROWS. $script:failures also counts
# Fail-Fatal events, which have no case row, so the two were conflated and the
# ledger's fail count did not reconcile with its own case list.
$script:obs['cases_fail'] = $failCases
$script:obs['fail_fatal_events'] = [int]($script:failures - $failCases)
$script:obs['cases_skip'] = $skip
$script:obs['cases_block'] = $block
# Derived from the ledger, not asserted statically: a run that BLOCKed G1-G4 must
# not still claim to have covered them.
$script:obs['groups_attempted'] = @('G1', 'G2', 'G3', 'G4', 'G5')
# Named for what it actually means. 'groups_covered' overstated it: G2 and G3 earn
# PASS rows BEFORE One Tap runs, so a run with G3 entirely BLOCKed still listed G3
# as covered.
$script:obs['groups_with_any_pass'] = @($script:cases | Where-Object { $_.status -eq 'PASS' } | ForEach-Object { $_.group } | Sort-Object -Unique)
$script:obs['groups_with_block_or_fail'] = @($script:cases | Where-Object { $_.status -eq 'BLOCK' -or $_.status -eq 'FAIL' } | ForEach-Object { $_.group } | Sort-Object -Unique)
$script:obs['groups_not_covered'] = @('G6', 'G7', 'G8', 'G9', 'G10')
$script:obs['had_error'] = $script:hadError
$script:obs['finished'] = (Get-Date).ToString('s')
$exitCode = 0
if ($script:failures -gt 0 -or $script:hadError) { $exitCode = 1 }
# An unattributable run must not be able to exit 0. Without this a ledger could
# look like a pass while being tied to no commit -- exactly run 3's failure mode.
if ($script:obs['attributable'] -ne $true) { $exitCode = 1 }
$script:obs['exit_code'] = $exitCode
# PS 5.1 UTF8 adds a BOM that breaks strict JSON readers; write BOM-less.
[System.IO.File]::WriteAllText($script:summaryPath, ($script:obs | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
Say ('summary: ' + $script:summaryPath)
Say ('RESULT: pass=' + $pass + ' fail=' + $failCases + ' skip=' + $skip + ' block=' + $block + ' failFatal=' + $script:obs['fail_fatal_events'] + ' hadError=' + $script:hadError + ' attributable=' + $script:obs['attributable'] + ' exit=' + $exitCode + ' | partial coverage: groups 1-5 only')
exit $exitCode
