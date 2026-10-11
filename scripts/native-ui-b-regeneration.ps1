# Native Windows GUI acceptance for B tail regeneration (groups 6-10).
#
# Drives the real Tauri AeroDirector shell the way a user does, exactly like the
# accepted A0 harness (scripts/native-ui-smoke.ps1): UI Automation presses the
# app buttons and the native Win32 file dialogs, the WebView2 CDP endpoint reads
# the live DOM and dispatches real DOM events into the real React handlers.
# This script never invokes a backend command, never pokes store internals and
# never mutates project state except through clicks and keystrokes.
#
# Proof contract: see docs/native-ui-b-regeneration.md. Assertions are effect
# based (a scoped post-state read plus the revision delta), never a scan of
# document.body.innerText for a message, because .visually-hidden is clip-based
# and therefore every explainer is permanently present in innerText.
#
# Rows this script cannot reach without a product test seam are recorded BLOCK
# or SKIP and stay acceptance gaps; a blocked row is never reported as a pass.
# A run that never executed a row is recorded NOT_RUN, which also keeps the
# ledger from ever reading as acceptance.
# Windows PowerShell 5.1; no new dependencies; the file stays pure ASCII.
[CmdletBinding()]
param(
    # Prebuilt aerodirector.exe; when empty the script builds this worktree.
    [string]$ExePath = '',
    # WebView2 CDP port for this run. Must be free and unique per worker: the
    # launched app carries it in its webview command line and Cleanup stops only
    # processes that carry this exact port. Default 9361 (A0 uses 9359).
    [int]$CdpPort = 9361,
    # Evidence root; a unique timestamped run directory under -RunBase by default.
    [string]$RunRoot = '',
    [string]$RunBase = 'C:\dev\aerodirector-reviews\b-gui-regeneration\runs',
    # Cargo target dir, unique to this worktree; never shared with another task.
    [string]$TargetDir = '',
    # Real read-only source footage, at least two files. Names, sizes and paths
    # never enter any log or summary: sources appear as source-1, source-2, ...
    # The first two build the fixture; any further file is one cancellation
    # attempt, because a cancel needs media whose analysis report is still cold
    # (a cached report returns instantly, so there is no window to cancel).
    [string[]]$SourcePath = @(),
    # Project sequence rate, created through the New Project modal. It MUST
    # equal the footage rate: the planner lattice step becomes larger than the
    # analyzer's 8 s ceiling when a drop-frame source lands in an integer-rate
    # project, so every candidate dies (one_tap_no_candidates /
    # regen_no_candidates). That is a fixture error, not a product result.
    # Empty means "derive it from the sources" (read-only ffprobe of
    # r_frame_rate before anything launches), which is the compatible-rate
    # default; an explicit rate that disagrees with the footage BLOCKs groups
    # 6-10 instead of clicking through a zero-candidate plan.
    [string]$SequenceRate = '',
    # Target durations driven through the real form (seconds). In the matched
    # regime every clip is exactly the style cap long (Highlight 3 s, Cinematic
    # 8 s), so the target also decides the tail clip count a row needs: <= 25 for
    # the no-op (reproducing n clips needs n <= 50 - n) and 26..49 for the
    # clip-limit shortfall. The shortfall does NOT land the tail on 50: with no
    # anchor the whole tail is replaced, so nAfter = added = max_adds = 50 - n.
    # The refusals are driven by manual appends instead (uncapped), at exactly 50
    # and at 51, with a 49-clip control that proves the count is what refused.
    [int]$InitialTargetSeconds = 30,
    [int]$ShortageTargetSeconds = 1800,
    [int]$GrowTargetSeconds = 90,
    [int]$BatchLimitTargetSeconds = 150,
    [int]$PrefixTargetSeconds = 120,
    # Longer than the prefix run, so the partial-pin row starts from a tail
    # that can still grow past the pinned range.
    [int]$PartialTargetSeconds = 180,
    # Bound for one generation (4K analysis decodes take minutes on this host).
    [int]$GenerationTimeoutSec = 1800,
    [int]$ImportTimeoutSec = 1800,
    # Each cancellation attempt needs one more freshly imported source: only a
    # media whose analysis report is still cold gives FFmpeg time to run.
    [int]$MaxCancelAttempts = 3,
    # Target for the cancellation submit; it only has to be long enough that a
    # real plan would change the tail if the cancel loses the race.
    [int]$CancelTargetSeconds = 120,
    # Pins, validated before any side effect. A GUI run refuses to start without
    # them, because acceptance has to be attributable to the reviewed bytes rather
    # than to whatever the worktree happened to hold when the run started. Both are
    # full-length lowercase hex: 40 characters for the commit, 64 for the SHA-256
    # of this script. A short or ambiguous value is rejected, not interpreted.
    [string]$ExpectedHead = '',
    [string]$ExpectedScriptSha256 = '',
    # Mandatory whenever -ExePath is supplied: without it the pins attest to the
    # script and the checkout while the application under test could be an older
    # build, another branch or an unreviewed local change, and acceptance would
    # attribute a result to bytes nobody reviewed.
    [string]$ExpectedExeSha256 = '',
    # Fallback provenance for the tracked-tree check, used ONLY when a real git
    # invocation cannot verify this worktree (Windows git.exe cannot resolve a .git
    # file whose gitdir is a WSL path). It is verified, not trusted: the head and
    # the script hash must equal the pins and the live file, the recorded porcelain
    # must be empty with the digest of the empty string, the git exit code must be 0,
    # and the issue time must be recent. There is no silent fallback.
    [string]$TreeAttestation = '',
    [int]$AttestationMaxAgeMinutes = 240,
    # Bound for a single build step. cargo waits indefinitely on another worker's
    # build-directory file lock and pnpm can stall on the network, so an unbounded
    # step can hang the run before it starts.
    [int]$BuildTimeoutSec = 2400,
    # Overall wall-clock budget. On expiry the remaining rows are BLOCKed with the
    # reason instead of cascading through twenty 30-minute generation timeouts.
    [int]$MaxRunMinutes = 360,
    # Delete this run's own synthetic output after the run (logs and summaries
    # are kept). Read-only bits are cleared first, always.
    [switch]$CleanRunDir,
    # Run only the harness's own pure checks against a disposable directory and
    # exit. Never launches the application, never opens CDP, never reads media.
    [switch]$SelfCheck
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
// Only the harness self-check calls this, on a file this run created inside its
// own run root. It demonstrates one Win32 primitive (MoveFileExW with
// REPLACE_EXISTING|WRITE_THROUGH, the documented shape of a replacing rename) on
// this host. It does NOT claim that the pinned toolchain's std::fs::rename issues
// this exact call: aero-api replace_file is fs::rename, and which Win32 route Rust
// 1.99.0 takes is not asserted here. The applied-but-unsaved row is effect-based,
// so a rename that did not refuse would fail that row rather than pass it falsely.
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true, CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern bool MoveFileExW(string from, string to, uint flags);
public static int LastWin32Error() { return System.Runtime.InteropServices.Marshal.GetLastWin32Error(); }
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
if (-not $RunRoot) { $RunRoot = Join-Path $RunBase ("run-$stamp-$PID") }
# -File passes one string; allow a ';'-separated list.
$SourcePath = @($SourcePath | ForEach-Object { $_ -split ';' } | Where-Object { $_ })
if ($RunRoot -match ' ' -or $RunBase -match ' ' -or $ExePath -match ' ' -or $TargetDir -match ' ' -or $repo -match ' ') {
    # The cmd.exe wrappers below do not quote paths; keep run paths flat.
    Write-Host 'paths with spaces are not supported by this harness'
    exit 2
}
# A run root is this run's own disposable output. If the caller names one that
# already holds files, the trap, the sweep and -CleanRunDir could overwrite or
# delete someone else's evidence, so the run refuses to start instead.
if (Test-Path -LiteralPath $RunRoot) {
    $existing = @(Get-ChildItem -LiteralPath $RunRoot -Force -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) {
        Write-Host ('refusing to use a non-empty run root (' + $existing.Count + ' existing entries); pass a fresh -RunRoot/-RunBase')
        exit 2
    }
}
$runProject = Join-Path $RunRoot 'project'
$projectJson = Join-Path $runProject 'project.json'
$script:logPath = Join-Path $RunRoot 'run.log'
$script:summaryPath = Join-Path $RunRoot 'run-summary.json'
$script:selfCheckPath = Join-Path $RunRoot 'selfcheck-summary.json'
$script:livenessPath = Join-Path $RunRoot 'app-liveness.log'
$script:failures = 0
$script:hadError = $false
$script:obs = [ordered]@{}
$script:ledgerRows = [ordered]@{}
$script:appProc = $null
$script:appQueryHandle = [IntPtr]::Zero
$script:appOutFile = ''
$script:appErrFile = ''
$script:appLaunchTime = $null
$script:appExitRecorded = $false
$script:ownedPids = @()
$script:ws = $null
$script:tok = [System.Threading.CancellationToken]::None
$script:cdpMid = 0
$script:groupRow = ''
$script:groupFailBase = 0
$script:groupBlocked = $false
$script:groupSkipped = $false
$script:groupNotes = New-Object System.Collections.Generic.List[string]
$script:trapArmed = $false
$script:sourceGuard = @()
$script:readOnlyFoundInSweep = -1
$script:aborted = $false
# Set when a row is known to have acted on a view the host rejected (for example a
# stale revision across the close/reopen cycle). Its remaining assertions are then
# not evaluated at all: they would measure the harness's own race instead of the
# product, and counting them as failures would mislabel the row. The row stays
# BLOCK, which already precludes acceptance.
$script:rowInvalidated = $false
# Messages the self-check provokes on purpose (the trap refusing to arm outside the
# run root). They print as expected negatives and are asserted separately, so an
# honest refusal is not misread as a harness failure - and a real failure cannot hide
# behind the label, because the list is exact and emptied right after the step.
$script:expectedNegatives = @()
$script:cdpDead = $false
$script:runDeadline = $null
$script:deadlineHit = $false
$script:submitCalls = 0
$script:runtimeErrorTotal = 0
$script:runtimeErrorHard = 0
$script:runtimeErrorExpectedFatal = 0
# Messages this run threw on purpose through Fatal. Each is already a counted
# failure and sets hadError, so its error record is classified rather than reported
# a second time as an unexpected runtime error. The match is against this run's own
# recorded messages - never a text pattern list.
$script:fatalMessages = New-Object System.Collections.Generic.List[string]
$script:runtimeErrorMessages = New-Object System.Collections.Generic.List[string]
$script:keptPaths = @()
$script:keptForRedaction = @()
$script:pinHead = ''
$script:pinScriptSha = ''
$script:pinWorktreeClean = $null
$script:pinExeSha = ''
$script:pinBlob = ''
$script:pinTreeVerifiedBy = ''
$script:sourceWitnessOk = $false
$script:sourceWitnessPerformed = $false
# There is deliberately NO global list of forgiven error text. A record is expected
# only at the exact call that provokes it, and only that call may consume it:
# Invoke-ExpectedProbe removes precisely the records its own probe added and stores
# them in the summary, so nothing is hidden and nothing else is excused. Everywhere
# else - a missing helper, a conversion failure, a null index, a division by zero -
# a record fails the row or the run, because under $ErrorActionPreference 'Continue'
# an error inside an Assert's argument silently deletes that assertion while the row
# still reads PASS.
# Every row B acceptance of groups 6-10 needs, seeded NOT_RUN so a run that
# stopped early can never read as a pass for a row it did not execute.
$script:ledgerRequired = [ordered]@{
    'fixture-rate-prerequisite'   = $true
    'g6-prefix-freeze'            = $true
    'g6b-partial-pin-freeze'      = $true
    'g6-s-pinned-tail'            = $true
    'g7a-noop'                    = $true
    'g7b-shortage-footage'        = $true
    'g7c-shortage-batchlimit'     = $true
    'g7d-batchlimit-refusal'     = $true
    'g7e-below-anchor'            = $true
    'g8-cancel-analysis'          = $true
    'g8-cancel-onetap'            = $true
    'g9-applied-unsaved'          = $true
    'g9-retry-refresh'            = $true
    'g10a-undo-redo-generation'   = $true
    'g10a-inflight-lock'          = $true
    'g10b-undo-redo-protection'   = $true
    'g10c-undo-redo-pin'          = $true
}
foreach ($r in $script:ledgerRequired.Keys) {
    $script:ledgerRows[$r] = [ordered]@{ state = 'NOT_RUN'; note = 'the run never reached this row' }
}

function Redact-Text([string]$s) {
    # Nothing that reaches run.log or run-summary.json keeps an owner path. Product
    # strings can carry one (an io error names the file it failed on, a proxy or
    # cache path can appear in a banner, and the Import screen is not covered by the
    # path-free jobs.rs error table), so:
    #   1. every known source path and file name becomes its source-N label;
    #   2. drive paths (both slash styles), UNC paths and file:/// URLs become
    #      <abs-path>, unless they are inside a kept tree of this run;
    #   3. a token ending in a media extension becomes <media-name>, which catches
    #      the tail of a path that contains spaces.
    # Kept trees are matched on a separator boundary, and a kept prefix that is just
    # a drive root is ignored rather than disabling redaction for everything.
    if (-not $s) { return $s }
    $out = [string]$s
    $n = 0
    foreach ($g in $script:sourceGuard) {
        $n++
        $out = $out.Replace([string]$g.path, ('<source-' + $n + '>'))
        $fwd = ([string]$g.path).Replace('\', '/')
        if ($fwd -ne [string]$g.path) { $out = $out.Replace($fwd, ('<source-' + $n + '>')) }
        $leaf = Split-Path -Leaf ([string]$g.path)
        if ($leaf) { $out = $out.Replace($leaf, ('<source-' + $n + '-name>')) }
    }
    $kept = @()
    foreach ($k in @($script:keptPaths)) {
        if (-not $k) { continue }
        $kt = [string]$k
        # A drive root (or anything shorter than a real directory) would exempt
        # every path on the volume, so it is not honoured as a kept tree.
        if ($kt -match '^[A-Za-z]:[\\/]?$') { continue }
        if (-not ($kt.EndsWith('\') -or $kt.EndsWith('/'))) { $kt = $kt + '\' }
        $kept += $kt
        $kept += ($kt.Replace('\', '/'))
    }
    $script:keptForRedaction = $kept
    $evaluator = [System.Text.RegularExpressions.MatchEvaluator]{
        param($m)
        $v = $m.Value
        foreach ($k in @($script:keptForRedaction)) {
            if ($v.StartsWith($k, [System.StringComparison]::OrdinalIgnoreCase)) { return $v }
        }
        return '<abs-path>'
    }
    $out = [regex]::Replace($out, 'file:///[^\s"'';,\)\]]*', $evaluator)
    $out = [regex]::Replace($out, '\\\\[^\s"'';,\)\]]+', $evaluator)
    $out = [regex]::Replace($out, '[A-Za-z]:[\\/][^\s"'';,\)\]]*', $evaluator)
    $mediaEval = [System.Text.RegularExpressions.MatchEvaluator]{
        param($m)
        $v = $m.Value
        foreach ($k in @($script:keptForRedaction)) {
            if ($v.StartsWith($k, [System.StringComparison]::OrdinalIgnoreCase)) { return $v }
        }
        return '<media-name>'
    }
    $out = [regex]::Replace($out, '[^\s"'';,\)\]]+\.(?i:mp4|mov|mkv|avi|webm|m4v|srt)(?-i)', $mediaEval)
    return $out
}
function Say($m) {
    $line = Redact-Text ([string]$m)
    Write-Host $line
    if ($script:logPath) { Add-Content -LiteralPath $script:logPath -Value $line -Encoding UTF8 }
}
function Fail($msg) {
    if ($script:rowInvalidated) { Say ("SKIPPED ASSERT (row already blocked on a rejected view): " + $msg); return }
    if (@($script:expectedNegatives) -contains $msg) {
        Say ("EXPECTED NEGATIVE (provoked by the self-check, asserted separately): " + $msg)
        return
    }
    $script:failures++
    Say ("FAIL: " + $msg)
}
function Assert($cond, $name) {
    if ($script:rowInvalidated) { Say ("SKIPPED ASSERT (row already blocked on a rejected view): " + $name); return $false }
    if ($cond) { Say ("PASS: " + $name) } else { Fail $name }
    return [bool]$cond
}
function Test-Full-Hex([string]$value, [int]$len) {
    # Pins are matched as full-length lowercase hex. A short SHA is ambiguous in a
    # repository this size and is refused rather than resolved.
    # -cmatch, not -match: PowerShell's -match is case-insensitive, which would
    # accept an uppercase pin that no git or Get-FileHash output ever produces.
    return [bool]($value -cmatch ('^[0-9a-f]{' + $len + '}$'))
}
function Test-Port-Value([int]$port) { return ($port -ge 1024 -and $port -le 65535) }
function Test-Seconds-Arg([int]$v) { return ($v -ge 1 -and $v -le 86400) }
function Test-Timeout-Arg([int]$v) { return ($v -ge 60 -and $v -le 86400) }
function Test-Path-Arg([string]$v) {
    # A whitelist, not a blacklist. These paths end up inside a cmd.exe /d /c line,
    # so every shell metacharacter is rejected outright: & | < > ^ % " ' ` and any
    # parenthesis or space. Drive-qualified, backslash separated, alnum/._- only.
    return [bool]($v -cmatch '^[A-Za-z]:\\[A-Za-z0-9._\\-]*$')
}
function Validate-RunInputs {
    # Every argument is checked before anything is created, built, launched or
    # imported: an out-of-range port, a non-positive target or a relative run root
    # used to surface only after a build and an app start.
    $bad = @()
    if (-not (Test-Port-Value $CdpPort)) { $bad += ('-CdpPort must be 1024..65535 (got ' + $CdpPort + ')') }
    $nums = @(
        @('InitialTargetSeconds', $InitialTargetSeconds), @('ShortageTargetSeconds', $ShortageTargetSeconds),
        @('GrowTargetSeconds', $GrowTargetSeconds), @('BatchLimitTargetSeconds', $BatchLimitTargetSeconds),
        @('PrefixTargetSeconds', $PrefixTargetSeconds), @('PartialTargetSeconds', $PartialTargetSeconds),
        @('CancelTargetSeconds', $CancelTargetSeconds)
    )
    foreach ($n in $nums) { if (-not (Test-Seconds-Arg ([int]$n[1]))) { $bad += ('-' + $n[0] + ' must be 1..86400 seconds (got ' + $n[1] + ')') } }
    $touts = @(
        @('GenerationTimeoutSec', $GenerationTimeoutSec), @('ImportTimeoutSec', $ImportTimeoutSec),
        @('BuildTimeoutSec', $BuildTimeoutSec)
    )
    foreach ($t in $touts) { if (-not (Test-Timeout-Arg ([int]$t[1]))) { $bad += ('-' + $t[0] + ' must be 60..86400 seconds (got ' + $t[1] + ')') } }
    if ($MaxCancelAttempts -lt 1 -or $MaxCancelAttempts -gt 20) { $bad += ('-MaxCancelAttempts must be 1..20 (got ' + $MaxCancelAttempts + ')') }
    if ($MaxRunMinutes -lt 5 -or $MaxRunMinutes -gt 2880) { $bad += ('-MaxRunMinutes must be 5..2880 (got ' + $MaxRunMinutes + ')') }
    if (-not (Test-Path-Arg $RunBase)) { $bad += ('-RunBase must be an absolute Windows path without redirection characters') }
    if ($RunRoot -and -not (Test-Path-Arg $RunRoot)) { $bad += ('-RunRoot must be an absolute Windows path without redirection characters') }
    if ($TargetDir -and -not (Test-Path-Arg $TargetDir)) { $bad += ('-TargetDir must be an absolute Windows path without redirection characters') }
    if ($SequenceRate -and $SequenceRate -notmatch '^\d+/\d+$') { $bad += ('-SequenceRate must be num/den (got ' + $SequenceRate + ')') }
    if (-not $SelfCheck) {
        if ($SourcePath.Count -lt 2) { $bad += 'at least two -SourcePath files are required (regeneration needs a real plan)' }
        $idx = 0
        foreach ($sp in $SourcePath) {
            $idx++
            if (-not (Test-Path -LiteralPath $sp -PathType Leaf)) { $bad += ('source-' + $idx + ' is missing or is not a file') }
        }
        if ($ExePath -and (-not (Test-Path -LiteralPath $ExePath -PathType Leaf))) { $bad += '-ExePath does not point at a file' }
        if ($ExePath -and ((Split-Path -Leaf $ExePath) -notmatch '^aerodirector(\.exe)?$')) { $bad += '-ExePath is not aerodirector.exe' }
    }
    foreach ($b in $bad) { Write-Host ('INPUT REFUSED: ' + $b) }
    return ($bad.Count -eq 0)
}
function Resolve-Git-Dir {
    # This worktree's .git is a FILE whose gitdir is a WSL path, which Windows
    # git.exe resolves as C:\mnt\c\... and fails on. Translate it the same way
    # Get-RepoHead does so the real git can be invoked. Returns $null when there is
    # no resolvable git directory - which is a refusal, never a clean tree.
    $dot = Join-Path $repo '.git'
    if (Test-Path -LiteralPath $dot -PathType Container) { return $dot }
    if (Test-Path -LiteralPath $dot -PathType Leaf) {
        $gd = ((Get-Content -LiteralPath $dot -Raw) -replace '^gitdir:\s*', '').Trim()
        if ($gd -match '^/mnt/([a-zA-Z])/') {
            # /mnt/c/dev/x -> C:\dev\x. Substring(5) would keep the drive letter in
            # the remainder and produce C:c\dev\x, which does not exist, so the
            # whole /mnt/<drive>/ prefix is stripped and the rest re-separated.
            $drive = $matches[1].ToUpperInvariant()
            $rest = (($gd -replace '^/mnt/[a-zA-Z]/', '') -replace '/', '\')
            $gd = ($drive + ':\' + $rest)
        } elseif ($gd -match '^/') {
            return $null
        } elseif ($gd -notmatch '^[A-Za-z]:\\') {
            $gd = [System.IO.Path]::GetFullPath((Join-Path $repo ($gd -replace '/', '\')))
        }
        if (Test-Path -LiteralPath $gd) { return $gd }
    }
    return $null
}
function Invoke-Git([string[]]$gitArgs, [int]$timeoutSec = 30) {
    # Real git with an argument array and no shell, returning the exit code and
    # stderr instead of discarding them. An empty stdout with a nonzero exit is a
    # FAILURE, not a clean tree: that is exactly what "fatal: not a git repository"
    # looks like, and treating it as clean would let a modified product tree build,
    # run and carry acceptance.
    $gitExe = Invoke-ExpectedProbe { (Get-Command git -ErrorAction SilentlyContinue).Source } 'git-lookup'
    if (-not $gitExe) { return @{ ok = $false; exit = -1; out = ''; err = 'git executable not found' } }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $gitExe
    $psi.Arguments = ((Format-ToolArgs $gitArgs) -join ' ')
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    # NOTE: PowerShell 5.1 has a race condition with async event handlers (BeginOutputReadLine/
    # BeginErrorReadLine) where the second WaitForExit() call hangs indefinitely. Use synchronous
    # reads (ReadToEnd) instead, which are simpler and more reliable.
    try {
        [void]$p.Start()
        $p.StandardInput.Close()
        $outStr = $p.StandardOutput.ReadToEnd()
        $errStr = $p.StandardError.ReadToEnd()
    } catch {
        return @{ ok = $false; exit = -1; out = ''; err = ('start failed: ' + $_.Exception.GetType().Name) }
    }
    if (-not $p.WaitForExit($timeoutSec * 1000)) {
        try { [void]$p.Kill() } catch {}
        try { $p.Dispose() } catch {}
        return @{ ok = $false; exit = -1; out = $outStr.Trim(); err = ('timed out after ' + $timeoutSec + ' s') }
    }
    $code = $p.ExitCode
    try { $p.Dispose() } catch {}
    return @{ ok = ($code -eq 0 -and $errStr.Trim() -eq ''); exit = $code; out = $outStr.Trim(); err = $errStr.Trim() }
}
function Test-HashPin([string]$actual, [string]$pin) {
    # Exact and case-sensitive. An empty actual hash - a file that could not be read
    # - never matches, and an uppercase pin never matches the lowercase hex that git
    # and Get-FileHash produce. This is the whole of the pin comparison, so it is a
    # function the self-check can exercise instead of a hope.
    if (-not $actual -or -not $pin) { return $false }
    return [bool]($actual -ceq $pin.ToLowerInvariant())
}
function Validate-Pins {
    # Acceptance has to be attributable to reviewed bytes, so the head, this
    # script's own hash and a clean tracked tree are all verified BEFORE any build,
    # launch or import - and again in the acceptance computation at the end.
    $bad = @()
    if (-not (Test-Full-Hex $ExpectedHead 40)) { $bad += '-ExpectedHead is mandatory for a GUI run and must be exactly 40 lowercase hex characters' }
    if (-not (Test-Full-Hex $ExpectedScriptSha256 64)) { $bad += '-ExpectedScriptSha256 is mandatory for a GUI run and must be exactly 64 lowercase hex characters' }
    if ($ExePath -and -not (Test-Full-Hex $ExpectedExeSha256 64)) { $bad += '-ExpectedExeSha256 is mandatory whenever -ExePath is supplied: an unpinned binary cannot carry acceptance' }
    if ($bad.Count -gt 0) {
        foreach ($b in $bad) { Write-Host ('PIN REFUSED: ' + $b) }
        return $false
    }
    $wantHead = $ExpectedHead.ToLowerInvariant()
    $wantScript = $ExpectedScriptSha256.ToLowerInvariant()
    # 1. the bytes this run would execute
    $sha = Invoke-ExpectedProbe { (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant() } 'script-hash'
    if (-not $sha) { $bad += 'this script could not be hashed, so its bytes cannot be pinned' }
    elseif (-not (Test-HashPin $sha $wantScript)) { $bad += ('this script hashes to ' + $sha + ', not the pinned ' + $wantScript) }
    # 2. the binary under test, when it is supplied rather than built here
    if ($ExePath) {
        $exeSha = Invoke-ExpectedProbe { (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant() } 'exe-hash'
        if (-not $exeSha) { $bad += 'the supplied -ExePath could not be hashed, so the application under test cannot be pinned' }
        elseif (-not (Test-HashPin $exeSha $ExpectedExeSha256)) { $bad += ('the supplied executable hashes to ' + $exeSha + ', not the pinned ' + $ExpectedExeSha256.ToLowerInvariant()) }
        else { $script:pinExeSha = $exeSha }
    }
    # 3. head and tracked-tree state, verified by a real git invocation
    $head = ''
    $blob = ''
    $clean = $false
    $verifiedBy = ''
    $gd = Resolve-Git-Dir
    if (-not $gd) {
        $bad += 'no resolvable .git for this worktree, so head and cleanliness cannot be verified'
    } else {
        $gitBase = @('--git-dir', $gd, '--work-tree', $repo, '--no-optional-locks')
        $rHead = Invoke-Git ($gitBase + @('rev-parse', 'HEAD'))
        $rStat = Invoke-Git ($gitBase + @('status', '--porcelain', '--untracked-files=no'))
        # Absolute path: this process's working directory is not the repository, and
        # a relative one silently yields no blob.
        $rBlob = Invoke-Git ($gitBase + @('hash-object', '--', $PSCommandPath))
        if ($rHead.ok -and $rStat.ok) {
            $head = $rHead.out
            $blob = $rBlob.out
            $clean = ($rStat.out -eq '')
            $verifiedBy = 'git'
            if (-not $clean) { $bad += ('the tracked tree is dirty, so the bytes under review are not the bytes that would run: ' + (($rStat.out -split "`n" | Select-Object -First 5) -join '; ')) }
        } else {
            $bad += ('git could not verify this worktree (rev-parse exit ' + $rHead.exit + ' stderr "' + $rHead.err + '"; status exit ' + $rStat.exit + ' stderr "' + $rStat.err + '"); an unverifiable tree is never treated as clean')
        }
    }
    # 4. cross-check with the git-free read of the same worktree
    $fileHead = Get-RepoHead
    if ($fileHead -ne 'unknown' -and $head -and ($fileHead -cne $head)) {
        $bad += ('the two head reads disagree: git says ' + $head + ', the .git file says ' + $fileHead)
    }
    if (-not $head -and $fileHead -ne 'unknown') { $head = $fileHead }
    if ($verifiedBy -ne 'git') {
        $bad += 'tree provenance could not be established: git could not verify the tree'
    }
    if ($head -cne $wantHead) { $bad += ('the worktree head ' + $head + ' is not the pinned ' + $wantHead) }
    $script:pinHead = $head
    $script:pinScriptSha = $sha
    $script:pinBlob = $blob
    $script:pinWorktreeClean = [bool]$clean
    $script:pinTreeVerifiedBy = $verifiedBy
    $script:obs['tree_verified_by'] = $verifiedBy
    foreach ($b in $bad) { Write-Host ('PIN REFUSED: ' + $b) }
    return ($bad.Count -eq 0)
}
function Invoke-ExpectedProbe([scriptblock]$probe, [string]$what) {
    # Runs one call that is allowed to fail - a free-port TCP connect, a CDP target
    # discovery retry, a Get-Command/Get-FileHash probe - and removes exactly the
    # error records that call added, storing them in the summary. The forgiveness is
    # scoped to this call site: no text pattern is matched, so an unrelated record
    # that happens to arrive at the same moment is still judged.
    $before = @($Error).Count
    $result = $null
    try { $result = & $probe } catch { $result = $null }
    $after = @($Error)
    $added = $after.Count - $before
    if ($added -gt 0) {
        $seen = @()
        for ($i = 0; $i -lt $added; $i++) {
            $seen += (Redact-Text ([string]$after[$i]))
            $Error.RemoveAt(0)
        }
        $script:obs['probe_error_' + $what] = ($seen -join ' || ')
    }
    return $result
}
function Note-Row-Errors([string]$row) {
    # Every error record raised while a row was open - or, for the 'phase' variant,
    # while no row was open - is judged here, so a silently deleted assertion costs
    # the row or the run that lost it and not only the exit code at the end. Nothing
    # is cleared before it has been judged, and nothing is excused by pattern.
    $errs = @($Error)
    if ($errs.Count -eq 0) { return 0 }
    $msgs = @()
    foreach ($e in $errs) {
        $m = Redact-Text ([string]$e)
        $msgs += $m
        if (Test-Expected-Fatal ([string]$e)) { $script:runtimeErrorExpectedFatal++; continue }
        $script:runtimeErrorHard++
        Fail ($row + ': unexpected runtime error record: ' + $m)
    }
    $script:runtimeErrorTotal += $errs.Count
    foreach ($m in $msgs) { $script:runtimeErrorMessages.Add($m) }
    if ($row) { $script:obs['error_records_' + $row] = $errs.Count }
    $Error.Clear()
    return $msgs.Count
}
function Start-Run-Budget([int]$minutes) {
    if ($minutes -gt 0) { $script:runDeadline = (Get-Date).AddMinutes($minutes) }
}
function Test-Run-Budget([string]$where) {
    # One overall deadline for the whole run. Without it a lost channel or a hung job
    # cascades through twenty generation timeouts (about sixteen hours as written),
    # so on expiry the open row is BLOCKed, every untouched row is BLOCKed by
    # Block-Remaining, and no further assertion is counted.
    if (-not $script:runDeadline) { return $true }
    if ((Get-Date) -lt $script:runDeadline) { return $true }
    if (-not $script:deadlineHit) {
        $script:deadlineHit = $true
        $reason = ('the overall run deadline of ' + $MaxRunMinutes + ' minutes expired at ' + $where)
        if ($script:groupRow) {
            # Suppressing assertions is only correct inside the row that lost them;
            # outside a row it would also silence the source-immutability witness.
            $script:rowInvalidated = $true
            Blocked $script:groupRow $reason
        }
        Block-Remaining $reason
        Say ('RUN DEADLINE EXPIRED at ' + $where + ': remaining rows are BLOCK, not FAIL')
    }
    return $false
}
function Submit-Staged-Generation($staged, [string]$style, [int]$seconds, [string]$row) {
    # The only way a row submits. With no staged baseline there is nothing to compare
    # against, so the submit is refused instead of mutating the project on an
    # unrecorded state. Staging can fail AFTER the close/reopen cycle, which leaves a
    # live form on screen - exactly the case that must not submit.
    if ($null -eq $staged) {
        Blocked $row 'no staged baseline, so nothing was submitted and no mutation was made'
        return $false
    }
    return (Submit-Generation $style $seconds)
}
function Copy-Ledger {
    # Windows PowerShell 5.1's OrderedDictionary has no Clone() method, and a
    # reference copy would let a test rewrite the very rows it must restore, so the
    # snapshot is rebuilt row by row (state and note, both strings).
    $copy = [ordered]@{}
    foreach ($k in @($script:ledgerRows.Keys)) {
        $v = $script:ledgerRows[$k]
        $copy[[string]$k] = [ordered]@{ state = [string]$v['state']; note = [string]$v['note'] }
    }
    return $copy
}
function Restore-Ledger($copy) {
    $script:ledgerRows = [ordered]@{}
    foreach ($k in @($copy.Keys)) {
        $v = $copy[$k]
        $script:ledgerRows[[string]$k] = [ordered]@{ state = [string]$v['state']; note = [string]$v['note'] }
    }
}
function Snapshot-RunState {
    # Everything the ledger tests mutate, so a self-check leaves no trace: rows and
    # their notes, the counters, the abort flag, the open-group state, and the
    # observation keys added while testing.
    return @{
        ledger         = (Copy-Ledger)
        failures       = $script:failures
        hadError       = $script:hadError
        aborted        = $script:aborted
        groupRow       = $script:groupRow
        groupBlocked   = $script:groupBlocked
        groupSkipped   = $script:groupSkipped
        groupNotes     = @($script:groupNotes)
        rowInvalidated = $script:rowInvalidated
        obsKeys        = @($script:obs.Keys)
        errTotal       = $script:runtimeErrorTotal
        errHard        = $script:runtimeErrorHard
    }
}
function Restore-RunState($snap) {
    Restore-Ledger $snap['ledger']
    $script:failures = $snap['failures']
    $script:hadError = $snap['hadError']
    $script:aborted = $snap['aborted']
    $script:groupRow = $snap['groupRow']
    $script:groupBlocked = $snap['groupBlocked']
    $script:groupSkipped = $snap['groupSkipped']
    $script:rowInvalidated = $snap['rowInvalidated']
    $script:runtimeErrorTotal = $snap['errTotal']
    $script:runtimeErrorHard = $snap['errHard']
    $script:groupNotes = New-Object System.Collections.Generic.List[string]
    foreach ($n in $snap['groupNotes']) { $script:groupNotes.Add([string]$n) }
    foreach ($k in @($script:obs.Keys)) {
        if (@($snap['obsKeys']) -notcontains $k) { $script:obs.Remove($k) }
    }
}
function Witness-Source-Immutability {
    # Read-only use of real owner footage is a promise, so it is witnessed on EVERY
    # exit path from the bootstrap finally block, and a witness that could not be
    # performed is never reported as a pass. Idempotent: the first call decides.
    if ($script:sourceWitnessPerformed) { return $script:sourceWitnessOk }
    $script:sourceWitnessPerformed = $true
    # Assertion suppression belongs to a row that lost its baseline; the witness is
    # not part of any row and must never be silenced by a deadline.
    $script:rowInvalidated = $false
    if ($script:sourceGuard.Count -eq 0) {
        $script:sourceWitnessOk = $false
        $script:obs['source_witness'] = 'not performed: no source was registered before the run ended'
        return $false
    }
    $same = $true
    $per = @()
    $n = 0
    foreach ($g in $script:sourceGuard) {
        $n++
        $item = Invoke-ExpectedProbe { Get-Item -LiteralPath $g.path -ErrorAction Stop } ('source-witness-' + $n)
        if ($null -eq $item) {
            # An unreadable source is not an unchanged source.
            $same = $false
            $per += $false
            continue
        }
        $one = ($item.Length -eq $g.len -and $item.LastWriteTimeUtc.Ticks -eq $g.mtime)
        if (-not $one) { $same = $false }
        $per += $one
    }
    $script:obs['source_immutable_each'] = $per
    $script:sourceWitnessOk = [bool]$same
    if ($same) { $script:obs['source_witness'] = 'every supplied source is unchanged (length and mtime)' }
    else { $script:obs['source_witness'] = 'AT LEAST ONE SOURCE CHANGED OR COULD NOT BE RE-READ' }
    if (-not $same) { Fail 'real source media changed or could not be re-read after the run (length and mtime)' }
    return $script:sourceWitnessOk
}
function Note-Runtime-Errors([string]$phase) {
    # A non-terminating runtime error is a harness defect even when every assertion
    # passed: an earlier head proved it (an OrderedDictionary.Clone call that does not
    # exist in PS 5.1 wrote a stderr record while the assertion count stayed green).
    # EVERY record fails the run except one this run threw through Fatal itself, which
    # is already counted; all of them are written to the summary so a reviewer sees
    # what the run would otherwise have swallowed.
    $errs = @($Error)
    $script:obs['runtime_error_records_' + $phase] = $errs.Count
    if ($errs.Count -eq 0) { return 0 }
    $msgs = @()
    $hard = 0
    foreach ($e in $errs) {
        $m = Redact-Text ([string]$e)
        $msgs += $m
        $script:runtimeErrorTotal++
        $script:runtimeErrorMessages.Add($m)
        # No pattern is forgiven here. The only excused records are the ones a probe
        # consumed at its own call site (they never reach this list) and this run's
        # own Fatal throws, which are already counted failures.
        if (Test-Expected-Fatal ([string]$e)) { $script:runtimeErrorExpectedFatal++; continue }
        $hard++
        $script:runtimeErrorHard++
        Fail ('unexpected runtime error in ' + $phase + ': ' + $m)
    }
    $script:obs['runtime_errors_' + $phase] = ($msgs -join ' || ')
    $Error.Clear()
    return $hard
}
function Row-State([string]$row, [string]$state, [string]$why) {
    # One named ledger row, one observed state, written only from what the run
    # actually did. A recorded FAIL is never downgraded: a real assertion failure
    # outranks a fixture limitation, so a row cannot be relabelled BLOCK or SKIP
    # after it failed and read as a smaller problem than it is.
    $prev = $script:ledgerRows[$row]
    # FAIL outranks everything and BLOCK outranks a later PASS or SKIP: a row that
    # was blocked (by a prerequisite, a rejected view or the run deadline) cannot be
    # re-scored as passing by whatever runs afterwards.
    if ($prev -and $prev['state'] -eq 'FAIL' -and $state -ne 'FAIL') {
        $script:ledgerRows[$row] = [ordered]@{ state = 'FAIL'; note = ([string]$prev['note'] + ' | then ' + $state + ': ' + $why) }
        return
    }
    if ($prev -and $prev['state'] -eq 'BLOCK' -and ($state -eq 'PASS' -or $state -eq 'SKIP')) {
        $script:ledgerRows[$row] = [ordered]@{ state = 'BLOCK'; note = ([string]$prev['note'] + ' | later ' + $state + ': ' + $why) }
        return
    }
    $script:ledgerRows[$row] = [ordered]@{ state = $state; note = $why }
}
function Blocked($name, $why) {
    # A row this run cannot execute. Recorded, never counted as a product result
    # and never reported as a pass.
    Say ("BLOCK: " + $name + " -- " + $why)
    $script:obs['block_' + $name] = $why
    if ($script:groupRow -and $name -eq $script:groupRow) {
        $script:groupBlocked = $true
        $script:groupNotes.Add($why)
    } else {
        Row-State $name 'BLOCK' $why
    }
}
function Skipped($name, $why) {
    Say ("SKIP: " + $name + " -- " + $why)
    $script:obs['skip_' + $name] = $why
    if ($script:groupRow -and $name -eq $script:groupRow) {
        $script:groupSkipped = $true
        $script:groupNotes.Add('skipped: ' + $why)
    } else {
        Row-State $name 'SKIP' $why
    }
}
function Block-Remaining($why) {
    # A prerequisite failed: every row that still needs it is BLOCK, not silently
    # absent, and the run stops instead of clicking a fixture that cannot plan.
    $script:aborted = $true
    Say ("BLOCK REMAINING: " + $why)
    $script:obs['abort_reason'] = $why
    foreach ($r in @($script:ledgerRows.Keys)) {
        if ($script:ledgerRows[$r]['state'] -eq 'NOT_RUN') { Row-State $r 'BLOCK' $why }
    }
}
function Fatal($msg) {
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ('fatal: ' + $msg) }
    Fail ("FATAL: " + $msg)
    $script:fatalMessages.Add([string]$msg)
    throw $msg
}
function Test-Expected-Fatal([string]$msg) {
    # True only for a record whose text is one this run threw through Fatal itself.
    foreach ($f in $script:fatalMessages) {
        if ($f -and $msg.StartsWith($f, [System.StringComparison]::Ordinal)) { return $true }
    }
    return $false
}
function Begin-Group([string]$row) {
    $script:rowInvalidated = $false
    # Records raised since the last row closed belong to the span between rows -
    # launch, setup, imports, the initial plan, a staging cycle. They are judged
    # here and attributed to that span; clearing them unjudged is how a deleted
    # prerequisite assertion used to disappear.
    [void](Note-Row-Errors ('between-rows -> ' + $row))
    $script:groupRow = $row
    $script:groupFailBase = $script:failures
    $script:groupBlocked = $false
    $script:groupSkipped = $false
    $script:groupNotes = New-Object System.Collections.Generic.List[string]
    Say ("=== " + $row + " ===")
}
function End-Group() {
    # Judge this row's own error records first, so a silently deleted assertion
    # costs the row that lost it and not only the exit code.
    [void](Note-Row-Errors $script:groupRow)
    # Precedence FAIL > BLOCK > SKIP > PASS, and every reason stays in the note.
    $st = 'PASS'
    if ($script:groupSkipped) { $st = 'SKIP' }
    if ($script:groupBlocked) { $st = 'BLOCK' }
    if ($script:failures -gt $script:groupFailBase) { $st = 'FAIL' }
    $note = ($script:groupNotes -join ' | ')
    if (-not $note) {
        if ($st -eq 'PASS') { $note = 'every assertion passed' } else { $note = 'no reason recorded' }
    }
    Row-State $script:groupRow $st $note
    Say ("--- " + $script:groupRow + ": " + $st + ' (' + $note + ')')
    $script:rowInvalidated = $false
    # Closing the row is what makes a later Blocked/Skipped write its own ledger
    # entry instead of vanishing into a group that has already been scored.
    $script:groupRow = ''
    $script:groupBlocked = $false
    $script:groupSkipped = $false
    $script:groupNotes = New-Object System.Collections.Generic.List[string]
}

# --- Application liveness --------------------------------------------------
# A missing button and a dead application look identical through UIA and CDP
# (both stop answering). These helpers name the two cases apart.
function App-Alive {
    if (-not $script:appProc) { return $false }
    if ($script:appQueryHandle -ne [IntPtr]::Zero) {
        $code = [uint32]0
        if ([Ad.Win]::GetExitCodeProcess($script:appQueryHandle, [ref]$code)) { return ($code -eq 259) }
    }
    try { $script:appProc.Refresh(); return -not $script:appProc.HasExited } catch { return $false }
}
function Get-AppExitCode {
    if ($script:appQueryHandle -ne [IntPtr]::Zero) {
        $code = [uint32]0
        if ([Ad.Win]::GetExitCodeProcess($script:appQueryHandle, [ref]$code)) {
            if ($code -eq 259) { return $null }
            return [int]$code
        }
    }
    try { $script:appProc.Refresh(); return [int]$script:appProc.ExitCode } catch { return $null }
}
function Get-AppOutputStats {
    $o = @{ stdout_bytes = -1; stderr_bytes = -1; stderr_mentions_panic = $null }
    if ($script:appOutFile -and (Test-Path -LiteralPath $script:appOutFile)) { $o['stdout_bytes'] = (Get-Item -LiteralPath $script:appOutFile).Length }
    if ($script:appErrFile -and (Test-Path -LiteralPath $script:appErrFile)) {
        $o['stderr_bytes'] = (Get-Item -LiteralPath $script:appErrFile).Length
        $t = ''
        try { $t = Get-Content -LiteralPath $script:appErrFile -Raw -ErrorAction SilentlyContinue } catch {}
        $o['stderr_mentions_panic'] = ($t -match 'panic')
    }
    return $o
}
function Pulse-App([string]$note) {
    if (-not $script:livenessPath) { return }
    $alive = 'n/a'
    if ($script:appProc) { $alive = $(if (App-Alive) { 'alive' } else { 'GONE' }) }
    Add-Content -LiteralPath $script:livenessPath -Value ((Get-Date).ToString('s') + ' [' + $alive + '] ' + $note) -Encoding UTF8
}
function Note-AppExit([string]$stage) {
    if ($script:appExitRecorded) { return }
    $script:appExitRecorded = $true
    $c = Get-AppExitCode
    $io = Get-AppOutputStats
    Say ("APP EXIT during " + $stage + ": exit_code=" + $c + " stdout_bytes=" + $io['stdout_bytes'] + " stderr_bytes=" + $io['stderr_bytes'] + " stderr_panic=" + $io['stderr_mentions_panic'])
    $script:obs['app_exit_stage'] = $stage
    $script:obs['app_exit_code'] = $c
    $script:obs['app_exit_stderr_bytes'] = $io['stderr_bytes']
    $script:obs['app_exit_stderr_panic'] = $io['stderr_mentions_panic']
    Pulse-App ('app exit at ' + $stage)
}
function Guard-AppAlive([string]$stage) {
    if ($script:appProc -and -not (App-Alive)) {
        Note-AppExit $stage
        throw ("application exited before/during " + $stage)
    }
}
function Test-UiResponsive([string]$stage) {
    # A DOM round trip that must answer; proves the webview is still serving.
    $v = Dom "1+1"
    if ($v -ne 2) {
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit $stage }
        return (Assert $false ('UI responsive after ' + $stage))
    }
    return $true
}
function Stage([string]$name) {
    [void](Guard-AppAlive $name)
    Pulse-App ('stage: ' + $name)
}

function Select-Own-From-Snapshot($candidates, [int]$rootPid, [string]$portPattern) {
    # Ownership computed from one process snapshot: a candidate must carry this
    # run's port marker AND be the launched process or a descendant of it, walking
    # parent links inside the same snapshot. Pure, so the self-check can exercise a
    # late-spawned child and a foreign process on the same port without a process.
    $own = @()
    if ($rootPid -le 0) { return ,$own }
    $all = @($candidates)
    $queue = New-Object 'System.Collections.Generic.Queue[int]'
    $queue.Enqueue($rootPid)
    $tree = @($rootPid)
    while ($queue.Count -gt 0) {
        $cur = $queue.Dequeue()
        foreach ($c in $all) {
            $cp = [int]$c.ParentProcessId
            if ($cp -eq $cur -and ($tree -notcontains [int]$c.ProcessId)) {
                $tree += [int]$c.ProcessId
                $queue.Enqueue([int]$c.ProcessId)
            }
        }
    }
    foreach ($c in $all) {
        if ($tree -notcontains [int]$c.ProcessId) { continue }
        if ($portPattern -and ([string]$c.CommandLine -notmatch $portPattern)) { continue }
        $own += $c
    }
    return ,$own
}
function Select-Own-Cleanup($candidates, $ownedPids, [int]$appPid) {
    # The ownership rule as a pure function, so the self-check can exercise it
    # without a process: a candidate is stopped only when it belongs to the tree
    # this run launched. Matching the CDP port is necessary but not sufficient -
    # another worker may hold the same port, and stopping its webview would destroy
    # the evidence of the run that made this one abort.
    $own = @()
    if ($appPid -le 0) { return ,$own }
    foreach ($c in @($candidates)) {
        $cand2 = [int]$c.ProcessId
        if ($cand2 -eq $appPid -or @($ownedPids) -contains $cand2) { $own += $c }
    }
    return ,$own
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
    # The refused connect IS the answer here, so its record is consumed at this call
    # site and nowhere else.
    $r = Invoke-ExpectedProbe {
        $c = New-Object System.Net.Sockets.TcpClient
        try { $c.Connect('127.0.0.1', $port); return $false }
        catch { return $true }
        finally { $c.Dispose() }
    } 'port-free'
    return [bool]$r
}
function Stop-Process-Tree([int]$rootPid) {
    # Kills only descendants of a process this run started, so a timed-out build
    # step cannot take another worker's cargo or the app with it.
    $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
    $queue = New-Object 'System.Collections.Generic.Queue[int]'
    $queue.Enqueue($rootPid)
    $seen = @()
    while ($queue.Count -gt 0) {
        $cur = $queue.Dequeue()
        if ($seen -contains $cur) { continue }
        $seen += $cur
        foreach ($c in $all) { if ([int]$c.ParentProcessId -eq $cur) { $queue.Enqueue([int]$c.ProcessId) } }
    }
    foreach ($k in $seen) { Stop-Process -Id $k -Force -ErrorAction SilentlyContinue }
    return $seen.Count
}
function Invoke-Cmd([string]$commandLine, [string]$logFile, [int]$timeoutSec = 0) {
    # External tools run through cmd.exe with full redirection so cargo and pnpm
    # stderr never trip PowerShell error handling. Paths must not contain spaces.
    # Bounded when a timeout is given: the child and its own tree are stopped and
    # -1 is returned, which callers treat as a failed step rather than waiting for
    # a lock or a network stall that may never end.
    $full = $commandLine + ' > ' + $logFile + ' 2>&1'
    # Defence in depth for the shell line: % expands a variable, ^ escapes and a
    # backtick quotes, none of which a build command needs. && is the harness's own
    # separator and is allowed; every path in the line was whitelisted by
    # Test-Path-Arg before the run started.
    if ($full -match '[%\^\x60]') {
        Say '  refused to run a command line containing cmd metacharacters (% ^ or backtick)'
        return -2
    }
    if ($timeoutSec -le 0) {
        cmd.exe /d /c $full | Out-Null
        return $LASTEXITCODE
    }
    # [Process]::Start rather than Start-Process -PassThru: in Windows PowerShell
    # 5.1 the object Start-Process hands back reports an EMPTY ExitCode even after
    # WaitForExit, so a failed build step would have read as success. A ProcessStartInfo
    # start keeps full handle access and the real code.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'cmd.exe'
    $psi.Arguments = '/d /c ' + $full
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    if (-not $p.WaitForExit($timeoutSec * 1000)) {
        Say ('  step timed out after ' + $timeoutSec + ' s; stopping its own process tree')
        $n = Stop-Process-Tree $p.Id
        Say ('  stopped ' + $n + ' process(es) belonging to the timed-out step')
        try { $p.Dispose() } catch {}
        return -1
    }
    $code = $p.ExitCode
    try { $p.Dispose() } catch {}
    return $code
}

# --- UI Automation: app buttons and native file dialogs --------------------
function Uia-Cond($prop, $val) {
    return New-Object System.Windows.Automation.PropertyCondition($prop, $val)
}
function Uia-WebRoot {
    # Scope button lookups to the WebView2 document so same-named title-bar
    # caption buttons (e.g. Close) are never pressed by mistake.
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
function Test-Uia-Retry-Allowed([string]$name) {
    # Retry policy as a pure decision, so it is testable offline. UIA can throw
    # AFTER the click was delivered, so retrying a mutating press can double-press
    # it: a second Undo, Redo, Save or Close changes the revision arithmetic the
    # rows assert. Only idempotent navigation presses may be retried; everything
    # that mutates state is invoked exactly once, after a read-only wait for the
    # control to exist and be enabled.
    $nav = @('Home', 'Studio', 'One Tap', 'Import Footage', 'Choose Files', 'Done', 'Back')
    return [bool]($nav -contains $name)
}
function Uia-Invoke($root, $name, [int]$timeoutSec = 20) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    $last = 'not found'
    $retry = Test-Uia-Retry-Allowed $name
    while ((Get-Date) -lt $deadline) {
        $e = Uia-ByName (Uia-WebRoot) $name
        if ($e) {
            if ($e.Current.IsEnabled) {
                try {
                    $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                    Say ("uia invoke: " + $name)
                    return $true
                } catch {
                    $last = [string]$_
                    if (-not $retry) {
                        # The press may have been delivered before the throw, so it
                        # is never repeated: the caller's effect check decides.
                        Say ("uia invoke threw after a possibly delivered press (not retried): " + $name)
                        break
                    }
                }
            } else { $last = 'disabled' }
        }
        Start-Sleep -Milliseconds 400
    }
    if ($script:appProc -and -not (App-Alive)) { Note-AppExit ("uia invoke '" + $name + "'") }
    Fail ("UIA invoke failed: '" + $name + "' (" + $last + ")")
    return $false
}
function Uia-IsEnabled($root, $name) {
    $e = Uia-ByName (Uia-WebRoot) $name
    if (-not $e) { return $null }
    return [bool]$e.Current.IsEnabled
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
function Dlg-FileEdit($dlg) {
    # Localization-independent: the filename field is the control with
    # AutomationId 1001 (Save) or 1148 (Open) and class Edit.
    foreach ($fid in @('1001', '1148')) {
        $and = New-Object System.Windows.Automation.AndCondition(
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) $fid),
            (Uia-Cond ([System.Windows.Automation.AutomationElement]::ClassNameProperty) 'Edit'))
        $hit = $dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $and)
        if ($hit) { return $hit }
    }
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
    return [Ad.Win]::GetText($h)
}
function Dlg-SetEdit($edit, $path, $dlg) {
    # ValuePattern when offered; otherwise real keyboard input (WM_CHAR) into the
    # focused filename field. Verified by WM_GETTEXT readback; bounded retries.
    $leaf = Split-Path -Leaf $path
    $p = $null
    if ($edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) {
        for ($i = 1; $i -le 3; $i++) {
            try { $p.SetValue($path) } catch { Say ("  SetValue attempt " + $i + " failed: " + $_.Exception.GetType().Name) }
            if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
            Start-Sleep -Milliseconds 400
        }
    }
    $h = [IntPtr]$edit.Current.NativeWindowHandle
    if ($h -eq [IntPtr]::Zero) { return $false }
    for ($i = 1; $i -le 3; $i++) {
        try {
            [void][Ad.Win]::Msg($h, 0x00B1, 0, -1)   # EM_SETSEL all
            [void][Ad.Win]::Msg($h, 0x0102, 8, 0)    # WM_CHAR backspace
            foreach ($ch in $path.ToCharArray()) { [void][Ad.Win]::Msg($h, 0x0102, [int]$ch, 0) }
        } catch { Say ("  typing attempt " + $i + " failed: " + $_.Exception.GetType().Name) }
        Start-Sleep -Milliseconds 400
        if ((Dlg-ReadEdit $edit) -like ('*' + $leaf + '*')) { return $true }
    }
    return $false
}
function Pick-File([string]$path, [string]$kind) {
    # kind: 'open', 'save' or 'cancel'. Returns $true only when the native dialog
    # was engaged by UIA and is fully closed afterwards.
    $dlg = Dlg-WaitOpen 25
    if (-not $dlg) { Fail 'native file dialog did not open'; return $false }
    if ($kind -ne 'cancel') {
        $edit = Dlg-FileEdit $dlg
        if (-not $edit) {
            Fail 'native dialog filename edit not found'
            [void](Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')
            [void](Dlg-WaitGone 15)
            return $false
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
            $m = $null
            foreach ($w in (Dlg-All)) { if (Dlg-IsMessageBox $w) { $m = $w; break } }
            if ($m) {
                Say '  nested OS confirm dialog detected'
                $yes = $m.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
                    (Uia-Cond ([System.Windows.Automation.AutomationElement]::AutomationIdProperty) 'CommandButton_6'))
                if (-not $yes) { Fail 'nested confirm button (CommandButton_6) not found'; break }
                $ok = $false
                try { $ok = Dlg-Press $yes } catch {}
                if (-not $ok) {
                    Add-Type -AssemblyName System.Windows.Forms
                    try { $m.SetFocus() } catch {}
                    [System.Windows.Forms.SendKeys]::SendWait('y')
                }
                break
            }
            if (-not (Dlg-Window)) { break }
            Start-Sleep -Milliseconds 300
        }
    } else {
        if (-not (Dlg-InvokeButton $dlg '^(Zru|Cancel|Storno)')) { return $false }
    }
    $gone = Dlg-WaitGone 15
    return (Assert $gone 'native file dialog closed')
}

# --- WebView2 CDP helpers --------------------------------------------------
function Cdp-Send($obj) {
    if ($script:cdpDead) { throw 'cdp channel failure: the observation channel was already lost' }
    $j = $obj | ConvertTo-Json -Compress -Depth 6
    $b = [Text.Encoding]::UTF8.GetBytes($j)
    $s = New-Object ArraySegment[byte](,$b)
    $cts = New-Object System.Threading.CancellationTokenSource(15000)
    try {
        $t = $script:ws.SendAsync($s, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $cts.Token)
        if (-not $t.Wait(20000)) {
            $script:cdpDead = $true
            throw 'cdp channel failure: send did not complete in 20 s'
        }
    } catch {
        $script:cdpDead = $true
        throw ('cdp channel failure on send: ' + $_.Exception.GetType().Name)
    } finally {
        $cts.Dispose()
    }
}
function Cdp-Recv($wantId) {
    # Bounded per receive, not just per call: a webview that stops answering must
    # produce a named failure instead of a hung harness. Cancelling a receive
    # aborts the socket, which is correct here - the channel is unusable and the
    # run cannot keep observing the app through it.
    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $leftMs = [int][Math]::Max(500, ($deadline - (Get-Date)).TotalMilliseconds)
        $cts = New-Object System.Threading.CancellationTokenSource($leftMs)
        $sb = New-Object Text.StringBuilder
        try {
            do {
                $buf = New-Object byte[] 262144
                $seg = New-Object ArraySegment[byte](,$buf)
                $t = $script:ws.ReceiveAsync($seg, $cts.Token)
                $t.Wait() | Out-Null
                $null = $sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $t.Result.Count))
            } while (-not $t.Result.EndOfMessage)
        } catch {
            $script:cdpDead = $true
            throw ("cdp channel failure waiting for id " + $wantId + ": " + $_.Exception.GetType().Name)
        } finally {
            $cts.Dispose()
        }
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
        $msg = [string]$_
        if ($msg -match 'cdp (timeout|channel failure)') {
            # A dead observation channel is not a DOM failure: every later read
            # would return null and look like a missing control, so the run stops
            # with the reason recorded instead of reporting phantom failures.
            Say ("js eval failed (observation channel): " + $msg)
            $script:cdpDead = $true
            $script:obs['cdp_channel_failure'] = $msg
            if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'cdp channel failure' }
            throw
        }
        Say ("js eval failed: " + $msg)
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'dom observation' }
        return $null
    }
}
function DomWait($jsBool, [int]$timeoutSec, [int]$intervalMs = 500) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Test-Run-Budget 'DomWait')) { return $false }
        if ($script:cdpDead) { throw 'cdp channel failure: the observation channel was already lost' }
        try { $v = Eval $jsBool } catch {
            if ($script:cdpDead) { throw }
            $v = $false
            if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'dom wait'; return $false }
        }
        if ($v -eq $true) { return $true }
        Start-Sleep -Milliseconds $intervalMs
    }
    return $false
}
function Fill-Args([string]$js, [hashtable]$vars) {
    # JS templates are single-quoted constants with __NAME__ holes, so no
    # PowerShell interpolation ever touches the JavaScript source.
    foreach ($k in $vars.Keys) { $js = $js.Replace('__' + $k + '__', [string]$vars[$k]) }
    return $js
}
function DomArgs([string]$js, [hashtable]$vars) {
    # Exactly one Runtime.evaluate per action, and its result is returned raw.
    # Passing the substitution to Dom() as a second evaluate would send the
    # returned token back to the page as JavaScript: 'clicked' and 'missing'
    # throw, and a rate string such as 30000/1001 silently becomes 29.97, so a
    # click that worked would read back as a failure.
    return (Dom (Fill-Args $js $vars))
}

$jsHome = @'
(()=>{const h=document.querySelector('.Home');if(!h)return 'none';const h1=h.querySelector('h1');if(h1)return 'Home';const h2=h.querySelector('h2');return h2?h2.textContent.trim():'Home-anon'})()
'@
$jsStudio = @'
!!(document.querySelector('.Studio .Studio-main')&&document.querySelector('.Studio .Timeline'))
'@
$jsStatus = @'
(()=>{const s=document.querySelector('.TopBar-status');return s?s.textContent:''})()
'@
$jsJobLine = @'
(()=>{const d=[...document.querySelectorAll('.Home div')].filter(x=>x.children.length===0&&/^(One Tap|Regenerate): /.test(x.textContent.trim()));return d.length?d[0].textContent.trim():''})()
'@
$jsPercent = @'
(()=>{const b=[...document.querySelectorAll('.Home div')].filter(d=>d.children.length===0&&/%$/.test(d.style.width||''));return b.length?parseFloat(b[b.length-1].style.width):-1})()
'@
$jsBanners = @'
JSON.stringify([...document.querySelectorAll('.Home .ErrorBanner span')].map(s=>s.textContent.replace(/[\u2013\u2014]/g,'-')))
'@
$jsStoreBanners = @'
(()=>{const s=document.querySelector('.Screen');return JSON.stringify([...document.querySelectorAll('.ErrorBanner span')].filter(x=>!s||!s.contains(x)).map(x=>x.textContent.replace(/[\u2013\u2014]/g,'-')))})()
'@
$jsRegen = @'
(()=>{const s=document.querySelector('.Home [role=status]');if(!s)return '';const o={headline:'',lines:[]};o.headline=(s.querySelector('strong')||{textContent:''}).textContent;[...s.querySelectorAll('div')].forEach(d=>o.lines.push(d.textContent.replace(/[\u2013\u2014]/g,'-')));return JSON.stringify(o)})()
'@
$jsOneTapSummary = @'
(()=>{const d=[...document.querySelectorAll('.Home div')].filter(x=>x.children.length===0&&/ clips, /.test(x.textContent));return d.length?d[0].textContent.trim():''})()
'@
$jsCancelNote = @'
(()=>{const d=[...document.querySelectorAll('.Home div')].filter(x=>x.children.length===0&&/^Cancel was requested/.test(x.textContent.trim()));return d.length?d[0].textContent.trim():''})()
'@
$jsClips = @'
(()=>JSON.stringify([...document.querySelectorAll('.TimelineClip')].map((el,i)=>{const t=(el.getAttribute('title')||'').split('\u00b7').map(x=>x.trim());return{i:i,id:t[0]||'',media:t[1]||'',w:el.style.width,lock:!!el.querySelector('.TimelineClip-lock')}})))()
'@
$jsPins = @'
(()=>{const l=document.querySelector('.Studio-bottom ul[aria-label="Pinned ranges list"]');if(!l)return '[]';return JSON.stringify([...l.querySelectorAll('li span.StatusMono')].map(s=>s.textContent.replace(/^[^A-Za-z0-9]+/,'').replace(/[\u2013\u2014]/g,'-').trim()))})()
'@
$jsPartialNote = @'
(()=>{const s=document.querySelector('.Studio-bottom section[aria-label="Pinned ranges"]');return !!(s&&[...s.querySelectorAll('div')].some(d=>d.textContent.indexOf('freeze every clip a pinned range touches')>=0))})()
'@
$jsMediaMeta = @'
JSON.stringify([...document.querySelectorAll('.MediaItem')].map(m=>{const s=(m.querySelector('.MediaItem-sub')||{textContent:''}).textContent;const x=s.match(/(\d+) frames . (\d+)\/(\d+) fps/);return x?{frames:Number(x[1]),num:Number(x[2]),den:Number(x[3])}:null}))
'@
$jsHomeButtons = @'
(()=>JSON.stringify([...document.querySelectorAll('.Home .Button')].map(b=>({t:b.textContent.replace(/^[^A-Za-z]+/,'').trim(),d:b.disabled}))))()
'@
$jsHomeClick = @'
(()=>{const b=[...document.querySelectorAll('.Home .Button')].find(x=>x.textContent.replace(/^[^A-Za-z]+/,'').trim()==='__TEXT__');if(!b)return 'missing';if(b.disabled)return 'disabled';b.click();return 'clicked'})()
'@
$jsStudioClick = @'
(()=>{const b=[...document.querySelectorAll('.Studio-bottom .Button')].find(x=>x.textContent.replace(/^[^A-Za-z]+/,'').trim()==='__TEXT__');if(!b)return 'missing';if(b.disabled)return 'disabled';b.click();return 'clicked'})()
'@
$jsClickMedia = @'
(()=>{const i=[...document.querySelectorAll('.MediaItem')][__IDX__];if(!i)return 'missing';i.click();return 'clicked'})()
'@
$jsAppendKey = @'
(()=>{window.dispatchEvent(new KeyboardEvent('keydown',{key:'e',code:'KeyE',bubbles:true}));return 'sent'})()
'@
$jsRippleDeleteKey = @'
(()=>{window.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',code:'Delete',shiftKey:true,bubbles:true}));return 'sent'})()
'@
$jsImportJob = @'
(()=>{const d=[...document.querySelectorAll('.Home div')].filter(x=>x.children.length===0&&/^Import Job \d+ - /.test(x.textContent.trim()));return d.length?d[d.length-1].textContent.trim():''})()
'@
$jsMonitorReady = @'
(()=>{const m=document.querySelectorAll('.Studio-center .Monitor');return !!(m.length&&m[0].innerText.indexOf('frame 0 /')>=0)})()
'@
$jsHomeRadios = @'
(()=>JSON.stringify([...document.querySelectorAll('.Home input[type=radio]')].map(r=>r.checked)))()
'@
$jsHomeRadioClick = @'
(()=>{const r=[...document.querySelectorAll('.Home input[type=radio]')][__IDX__];if(!r)return 'missing';r.click();return 'clicked'})()
'@
$jsInputSet = @'
(()=>{const el=[...document.querySelectorAll('__SEL__')][__IDX__];if(!el)return 'missing';if(el.disabled)return 'disabled';const st=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;st.call(el,'__VAL__');el.dispatchEvent(new Event('input',{bubbles:true}));return el.value})()
'@
$jsInputGet = @'
(()=>{const el=[...document.querySelectorAll('__SEL__')][__IDX__];return el?(el.disabled?'disabled':String(el.value)):'missing'})()
'@
$jsInputState = @'
(()=>JSON.stringify([...document.querySelectorAll('__SEL__')].map(i=>({v:i.value,d:i.disabled}))))()
'@
$jsSelectSet = @'
(()=>{const el=document.querySelector('__SCOPE__ select');if(!el)return 'missing';const st=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value').set;st.call(el,'__VAL__');el.dispatchEvent(new Event('change',{bubbles:true}));return el.value})()
'@
$jsPinClickNth = @'
(()=>{const b=[...document.querySelectorAll('.Studio-bottom ul[aria-label="Pinned ranges list"] li button')][__IDX__];if(!b)return 'missing';if(b.disabled)return 'disabled';b.click();return 'clicked'})()
'@
$jsArmCapture = @'
(()=>{if(window.__adCapObs){try{window.__adCapObs.disconnect()}catch(e){}}
window.__adCap={line:'',state:'',kind:'',banners:[],storeBanners:[],regen:null,summary:'',note:'',navigated:false};
const grab=()=>{const c=window.__adCap;const home=document.querySelector('.Home');if(!home){c.navigated=true;return;}
const d=[...home.querySelectorAll('div')].filter(x=>x.children.length===0&&/^(One Tap|Regenerate): /.test(x.textContent.trim()));
if(d.length){const line=d[0].textContent.trim();c.line=line;const m=line.match(/^(One Tap|Regenerate): (\w+)$/);if(m){c.kind=m[1];c.state=m[2];}}
const b=[...home.querySelectorAll('.ErrorBanner span')].map(x=>x.textContent.replace(/[\u2013\u2014]/g,'-'));if(b.length){c.banners=b;}
const scr=document.querySelector('.Screen');const db=[...document.querySelectorAll('.ErrorBanner span')].filter(x=>!scr||!scr.contains(x)).map(x=>x.textContent.replace(/[\u2013\u2014]/g,'-'));if(db.length){c.storeBanners=db;}
const st=home.querySelector('[role=status]');
if(st){c.regen={headline:(st.querySelector('strong')||{textContent:''}).textContent,lines:[...st.querySelectorAll('div')].map(x=>x.textContent.replace(/[\u2013\u2014]/g,'-'))};}
const sm=[...home.querySelectorAll('div')].filter(x=>x.children.length===0&&/ clips, /.test(x.textContent));if(sm.length){c.summary=sm[0].textContent.trim();}
const nt=[...home.querySelectorAll('div')].filter(x=>x.children.length===0&&/^Cancel was requested/.test(x.textContent.trim()));if(nt.length){c.note=nt[0].textContent.trim();}};
const obs=new MutationObserver(grab);
obs.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true});
window.__adCapObs=obs;grab();return 'armed'})()
'@
$jsReadCapture = @'
(()=>JSON.stringify(window.__adCap||null))()
'@
$jsDisarmCapture = @'
(()=>{if(window.__adCapObs){try{window.__adCapObs.disconnect()}catch(e){}window.__adCapObs=null;}return window.__adCap?'kept':'none'})()
'@
$jsTopActions = @'
(()=>JSON.stringify([...document.querySelectorAll('.TopBar-actions .Button')].map(b=>({name:b.textContent.trim(),disabled:b.disabled}))))()
'@

function Current-Screen { return (Dom $jsHome) }
function Status-Text { return (Dom $jsStatus) }
function Get-Rev {
    $t = Status-Text
    if ($t -match 'rev (\d+)') { return [int64]$matches[1] }
    return -1
}
function Get-Dirty {
    $t = Status-Text
    return ($t -match 'unsaved changes')
}
function Job-Line { return (Dom $jsJobLine) }
function Job-State {
    $l = Job-Line
    if ($l -match ': (\w+)$') { return $matches[1] }
    return ''
}
function Job-Percent { $v = Dom $jsPercent; if ($null -eq $v) { return -1 } return [double]$v }
function Clip-Fingerprint {
    # V1 is magnetic and gap-free, so DOM order is timeline order. The tuple is
    # everything the product actually exposes per clip: its persisted identity
    # (the title carries clip_id, so an identical-looking replacement is still
    # detected), its source media, its exact duration (the inline width is
    # duration/1e7 flicks, written back verbatim, no zoom state exists in the UI,
    # and the 100 px CSS min-width only flattens clips under about 1.42 s, whose
    # persisted ids still tell them apart) and its protection lock.
    # A real empty timeline reads '[]'. A null read means the observation failed,
    # and turning that into a zero count is how a cascade of arithmetic on nothing
    # starts, so it is reported instead.
    $j = Dom $jsClips
    if ($null -eq $j -or $j -eq '') {
        Fail 'the timeline read failed; that is not the same as an empty timeline'
        return $null
    }
    return $j
}
function Clip-Rows([string]$json) {
    $rows = @()
    if ($null -eq $json -or $json -eq '') { return ,$rows }
    try {
        foreach ($c in (ConvertFrom-Json $json)) {
            $key = '{0}|{1}|{2}|{3}' -f $c.id, $c.media, $c.w, $c.lock
            $rows += ,@($key, [bool]$c.lock, [string]$c.id, [string]$c.media)
        }
    } catch { Say ('  clip fingerprint parse failed: ' + $_) }
    return ,$rows
}
function Prefix-Identical($beforeRows, $afterRows, [int]$count) {
    # A negative count is a missing baseline, never a vacuously identical prefix,
    # and a missing read on either side is never "identical" either.
    if ($null -eq $beforeRows -or $null -eq $afterRows) { return $false }
    if ($count -lt 0) { return $false }
    if ($beforeRows.Count -lt $count -or $afterRows.Count -lt $count) { return $false }
    for ($i = 0; $i -lt $count; $i++) {
        if ($beforeRows[$i][0] -ne $afterRows[$i][0]) { return $false }
    }
    return $true
}
function Suffix-Changed($beforeRows, $afterRows, [int]$count) {
    # True when every clip after the prefix differs, i.e. the tail really was
    # replanned rather than left in place.
    if ($beforeRows.Count -le $count -and $afterRows.Count -le $count) { return $false }
    $n = [Math]::Min($beforeRows.Count, $afterRows.Count)
    for ($i = $count; $i -lt $n; $i++) {
        if ($beforeRows[$i][0] -eq $afterRows[$i][0]) { return $false }
    }
    return $true
}

# --- Time / planner arithmetic (pure, no product call) ---------------------
$script:FlicksPerSecond = [int64]705600000
function Div-Floor([int64]$a, [int64]$b) {
    # PowerShell's / promotes to double and an [int] cast rounds, so a floor
    # division has to be written out. Every frame count here must match the Rust
    # integer division it models (frames_for_seconds floors s*num/den), or the
    # harness plans against a clip length the product will never produce.
    if ($b -eq 0) { return -1 }
    $q = [Math]::Floor($a / $b)
    return [int64]$q
}
function Gcd64([int64]$a, [int64]$b) {
    $x = [Math]::Abs($a); $y = [Math]::Abs($b)
    while ($y -ne 0) { $t = $x % $y; $x = $y; $y = $t }
    return $x
}
function Frame-Flicks([string]$rate) {
    # Exact flicks per frame for a supported rate; -1 when it has no integer grid.
    $m = [regex]::Match($rate, '^(\d+)/(\d+)$')
    if (-not $m.Success) { return -1 }
    $num = [int64]$m.Groups[1].Value
    $den = [int64]$m.Groups[2].Value
    if ($num -le 0 -or $den -le 0) { return -1 }
    $f = ($script:FlicksPerSecond * $den) / $num
    if ([Math]::Floor($f) -ne $f) { return -1 }
    return [int64]$f
}
function Lattice-Step([string]$src, [string]$seq) {
    # M source frames per planner lattice step, exactly as aero-planner derives
    # it: a = src_den*seq_num, b = src_num*seq_den, M = b / gcd(a, b).
    $x = [regex]::Match($src, '^(\d+)/(\d+)$'); $y = [regex]::Match($seq, '^(\d+)/(\d+)$')
    if (-not $x.Success -or -not $y.Success) { return -1 }
    $sNum = [int64]$x.Groups[1].Value; $sDen = [int64]$x.Groups[2].Value
    $qNum = [int64]$y.Groups[1].Value; $qDen = [int64]$y.Groups[2].Value
    $a = $sDen * $qNum
    $b = $sNum * $qDen
    $g = Gcd64 $a $b
    if ($g -eq 0) { return -1 }
    return (Div-Floor $b $g)
}
function Zero-Candidates([string]$src, [string]$seq) {
    # The analyzer only ever proposes 3, 5 and 8 second windows, so a lattice
    # step above 8 seconds of source kills every candidate.
    $m = Lattice-Step $src $seq
    if ($m -lt 0) { return $null }
    $x = [regex]::Match($src, '^(\d+)/(\d+)$')
    $sNum = [int64]$x.Groups[1].Value; $sDen = [int64]$x.Groups[2].Value
    $maxWindow = Div-Floor (8 * $sNum) $sDen
    return ($m -gt $maxWindow)
}
function Expected-Plan([int]$prefixClips, [int]$tailClips, [int64]$budgetFrames, [int64]$capFrames, [int]$poolClips) {
    # The one rule every row predicts from, taken straight from the planner:
    #   tail      = the clips after the frozen prefix          (regen.rs:270-273)
    #   max_adds  = MAX_BATCH_COMMANDS - tail.len()            (regen.rs:280)
    #   tail > 50            -> refused, nothing changes       (regen.rs:274-278)
    #   tail == 50, budget>0 -> refused, nothing changes       (regen.rs:280-286)
    #   budget <= 0          -> the tail is replaced by nothing
    #   otherwise added = min(pool, max_adds, budget/cap)      (select(), lib.rs:344-397)
    #   removed = tail, nAfter = prefix + added
    #   reason  = reached | batch-limit (added == max_adds and frames left)
    #             | footage (the pool ran out first) | no-candidates
    # poolClips < 0 means "unknown but plentiful", which is what a real run knows.
    $r = @{ refused = ''; maxAdds = 0; added = 0; removed = $tailClips; nAfter = $prefixClips; reason = '' }
    if ($tailClips -gt 50) { $r['refused'] = 'over-cap'; return $r }
    $maxAdds = 50 - $tailClips
    $r['maxAdds'] = $maxAdds
    if ($budgetFrames -gt 0 -and $maxAdds -eq 0) { $r['refused'] = 'at-cap'; return $r }
    if ($budgetFrames -le 0) { $r['added'] = 0; $r['nAfter'] = $prefixClips; $r['reason'] = 'reached'; return $r }
    $byBudget = $budgetFrames
    if ($capFrames -gt 0) { $byBudget = Div-Floor $budgetFrames $capFrames }
    $added = $byBudget
    if ($maxAdds -lt $added) { $added = $maxAdds }
    if ($poolClips -ge 0 -and $poolClips -lt $added) { $added = $poolClips }
    if ($added -le 0) { $r['reason'] = 'no-candidates'; return $r }
    $r['added'] = $added
    $r['nAfter'] = $prefixClips + $added
    $framesUsed = $added * $capFrames
    if ($framesUsed -ge $budgetFrames) { $r['reason'] = 'reached' }
    elseif ($added -eq $maxAdds) { $r['reason'] = 'batch-limit' }
    else { $r['reason'] = 'footage' }
    return $r
}
function Batch-Row([int]$n) {
    # Which group-7 row the observed tail clip count can drive, per the
    # planner's max_adds = MAX_BATCH_COMMANDS - tail.len() arithmetic
    # (crates/aero-planner/src/regen.rs:274-286 and 328-338).
    #   n <= 25        a repeat of the same style and target is reproducible
    #   26 <= n <= 49  a longer target needs more clips than max_adds allows,
    #                  so the run lands on exactly 50 with a BatchLimit shortfall
    #   n == 50        max_adds is 0, so any longer target is the hard error
    #   n  > 50        no generated plan can produce this (apply_initial_plan caps
    #                  a plan at 50 and a regeneration caps at max_adds), but
    #                  manual appends are uncapped, so a user CAN reach it - and
    #                  then every regeneration is refused by the over-cap branch.
    if ($n -le 25) { return 'noop-and-shortage' }
    if ($n -ge 26 -and $n -le 49) { return 'batchlimit-shortfall' }
    if ($n -eq 50) { return 'batchlimit-refusal-at-cap' }
    return 'batchlimit-refusal-over-cap-manual-append-only'
}
function Cancel-Percent-Threshold([int]$mediaCount) {
    # jobs.rs sets percent = (n+1)*90/media.len() after each media. Reaching the
    # value emitted after media count-1 proves the LAST media's FFmpeg runs now.
    if ($mediaCount -lt 2) { return -1 }
    return (Div-Floor (($mediaCount - 1) * 90) $mediaCount)
}
# The rates the New Project modal offers and pinModel SUPPORTED_RATES accepts;
# outside this set there is no exact frame grid, so frame pins stay disabled and
# a typed-range row cannot run.
$script:SupportedRates = @('24000/1001','24/1','25/1','30000/1001','30/1','48/1','50/1',
    '60000/1001','60/1','100/1','120000/1001','120/1','240/1')
function Test-Supported-Rate([string]$rate) {
    return [bool]($script:SupportedRates -contains $rate)
}
function Style-Cap-Frames([string]$style, [string]$rate) {
    # The analyzer only proposes exact 3/5/8 s windows and the planner never
    # lengthens a window, so in the matched regime every clip is exactly
    # min(window, style cap) = the style cap in frames, floored at the rate.
    $m = [regex]::Match($rate, '^(\d+)/(\d+)$')
    if (-not $m.Success) { return -1 }
    $num = [int64]$m.Groups[1].Value; $den = [int64]$m.Groups[2].Value
    $cap = 3
    if ($style -eq 'Cinematic') { $cap = 8 }
    return (Div-Floor ($cap * $num) $den)
}
function Expected-Clip-Count([string]$style, [int]$seconds, [string]$rate) {
    # Expected tail size for a target, capped by MAX_BATCH_COMMANDS. It is only
    # a planning aid logged next to the observed count: every row reads the real
    # DOM number, because the candidate pool can be smaller than the target.
    $capFrames = Style-Cap-Frames $style $rate
    if ($capFrames -le 0) { return -1 }
    $m = [regex]::Match($rate, '^(\d+)/(\d+)$')
    $num = [int64]$m.Groups[1].Value; $den = [int64]$m.Groups[2].Value
    $targetFrames = Div-Floor ([int64]$seconds * $num) $den
    $n = Div-Floor $targetFrames $capFrames
    if ($n -gt 50) { $n = 50 }
    return [int]$n
}
function Frames-For-Seconds([int]$seconds, [string]$rate) {
    $m = [regex]::Match($rate, '^(\d+)/(\d+)$')
    if (-not $m.Success) { return -1 }
    return Div-Floor ([int64]$seconds * [int64]$m.Groups[1].Value) ([int64]$m.Groups[2].Value)
}

# --- Owned disposable output: the applied-but-unsaved write trap ----------
function Test-InsideRunRoot([string]$path) {
    $full = [System.IO.Path]::GetFullPath($path)
    $root = [System.IO.Path]::GetFullPath($RunRoot)
    return $full.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)
}
function File-State([string]$path) {
    # This run's own output only, as a hash, a size and a write time, so an
    # applied-but-unsaved failure can be proven to have written nothing.
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    $it = Get-Item -LiteralPath $path -Force
    $h = ''
    try { $h = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash } catch {}
    return @{ sha256 = $h; bytes = [int64]$it.Length; mtime = $it.LastWriteTimeUtc.Ticks; readonly = [bool]$it.IsReadOnly }
}
function Temp-Siblings([string]$path) {
    # aero-api writes .{name}.{pid}.{n}.tmp next to the destination and removes
    # it on failure, so a leftover here would mean the cleanup path did not run.
    $dir = Split-Path -Parent $path
    $leaf = Split-Path -Leaf $path
    if (-not (Test-Path -LiteralPath $dir)) { return -1 }
    $pattern = '.' + $leaf + '.*.tmp'
    return @((Get-ChildItem -LiteralPath $dir -Force -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -like $pattern }).Count)
}
function Set-RunReadOnly([string]$path, [bool]$on) {
    # Refuses anything outside this run's own directory: the trap may only ever
    # arm on output this run created, never on user media.
    if (-not (Test-InsideRunRoot $path)) { Fail 'refused to arm the write trap outside the run root'; return $false }
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { Fail 'write trap target missing'; return $false }
    $it = Get-Item -LiteralPath $path -Force
    $it.IsReadOnly = [bool]$on
    $it.Refresh()
    $now = (Get-Item -LiteralPath $path -Force).IsReadOnly
    Say ('  trap ' + $(if ($on) { 'armed' } else { 'disarmed' }) + ': IsReadOnly=' + $now)
    $script:obs['trap_' + $(if ($on) { 'armed' } else { 'disarmed' })] = $now
    if (-not $on) { $script:trapArmed = $false } else { $script:trapArmed = $true }
    return [bool](($now -eq [bool]$on))
}
function Sweep-RunReadOnly {
    # Invariant: the run must never leave a read-only bit inside its own root,
    # and it must never have touched anything outside it.
    $hits = @()
    if (Test-Path -LiteralPath $RunRoot) {
        $hits = @(Get-ChildItem -LiteralPath $RunRoot -Recurse -Force -File -ErrorAction SilentlyContinue |
            Where-Object { $_.IsReadOnly } | ForEach-Object { $_.FullName })
        foreach ($h in $hits) {
            try { $i = Get-Item -LiteralPath $h -Force; $i.IsReadOnly = $false } catch { Say ('  could not clear read-only: ' + $h) }
        }
    }
    $script:readOnlyFoundInSweep = $hits.Count
    $script:obs['read_only_bits_cleared'] = $hits.Count
    if ($hits.Count -gt 0) { Say ('  swept ' + $hits.Count + ' read-only bit(s) from the run root') }
    return $hits.Count
}

# --- Harness self-check (pure, disposable, never launches the app) --------
function Run-SelfCheck {
    # These checks validate THIS SCRIPT: its rate arithmetic, its row selection,
    # its result parsers and its own file handling, against a disposable file
    # this run owns. They assert nothing about the application. The write trap is
    # re-demonstrated on this host only so a reviewer can see the harness arms,
    # disarms and refuses to touch anything outside its own run root; the
    # product-side applied-but-unsaved behaviour still needs a real run.
    # Every line is prefixed SELFCHECK so it can never be read as a B group pass.
    $script:selfCheckFailures = 0
    $script:selfCheckAssertions = 0
    # Strict gate: any error record this run produces - including a non-terminating
    # one that no assertion would notice - fails the self-check. Cleared first, so
    # only this run's own records are judged.
    $Error.Clear()
    $sc = {
        param($name, $cond)
        $script:selfCheckAssertions++
        if ([bool]$cond) { Write-Host ("SELFCHECK PASS: " + $name) }
        else { Write-Host ("SELFCHECK FAIL: " + $name); $script:selfCheckFailures++ }
    }
    foreach ($d in @($RunRoot, $runProject)) {
        New-Item -ItemType Directory -Force -Path $d | Out-Null
    }
    $fake = $projectJson
    Set-Content -LiteralPath $fake -Value 'OLD-CONTENT' -Encoding ASCII -NoNewline

    # 1. The rate lattice prerequisite, derived from aero-planner's own formula.
    & $sc 'lattice 30000/1001 on 30000/1001 is one frame (M=1)' ((Lattice-Step '30000/1001' '30000/1001') -eq 1)
    & $sc 'lattice 30000/1001 on 48/1 is 625 source frames' ((Lattice-Step '30000/1001' '48/1') -eq 625)
    & $sc 'zero candidates for 29.97 source in a 48/1 project' ([bool](Zero-Candidates '30000/1001' '48/1'))
    & $sc 'candidates survive 25/1 source in a 25/1 project' (-not [bool](Zero-Candidates '25/1' '25/1'))
    & $sc 'zero candidates for 30000/1001 source in a 30/1 project' ([bool](Zero-Candidates '30000/1001' '30/1'))
    & $sc 'partial pair 240/1 with 29.97 source keeps the 5 s and 8 s windows' (-not [bool](Zero-Candidates '30000/1001' '240/1'))
    & $sc 'frame flicks 30000/1001 is 23543520' ((Frame-Flicks '30000/1001') -eq 23543520)
    & $sc 'frame flicks 25/1 differs from the hardcoded timeline fallback' (((Frame-Flicks '25/1') -eq 28224000) -and ((Frame-Flicks '25/1') -ne (Frame-Flicks '30000/1001')))
    & $sc 'every rate this harness accepts is one the modal offers' ([bool](Test-Supported-Rate '30000/1001') -and [bool](Test-Supported-Rate '25/1') -and -not [bool](Test-Supported-Rate '29970/1000'))

    # 2. Clip-size arithmetic the rows are planned with (matched regime only).
    & $sc 'Highlight cap at 29.97 is 89 frames' ((Style-Cap-Frames 'Highlight' '30000/1001') -eq 89)
    & $sc 'Cinematic cap at 29.97 is 239 frames' ((Style-Cap-Frames 'Cinematic' '30000/1001') -eq 239)
    & $sc 'a 30 s Highlight target plans about 10 clips' ((Expected-Clip-Count 'Highlight' 30 '30000/1001') -eq 10)
    & $sc 'a 90 s Highlight target plans about 30 clips' ((Expected-Clip-Count 'Highlight' 90 '30000/1001') -eq 30)
    & $sc 'a 150 s Highlight target is capped at 50 clips' ((Expected-Clip-Count 'Highlight' 150 '30000/1001') -eq 50)
    & $sc 'an over-long target never plans more than the batch limit' ((Expected-Clip-Count 'Highlight' 1800 '30000/1001') -eq 50)

    # 3. Group-7 row selection from the OBSERVED tail clip count. The at-cap
    #    refusal needs exactly 50; the clip-limit shortfall needs 26..49; the
    #    no-op needs <= 25. A tail over 50 is not "unreachable": no GENERATED plan
    #    can produce one, but manual appends are uncapped, and g7d drives 51 on
    #    purpose. The old wording certified a claim this harness contradicts.
    & $sc 'N=10 drives the no-op and shortage rows' ((Batch-Row 10) -eq 'noop-and-shortage')
    & $sc 'N=25 still drives the no-op row' ((Batch-Row 25) -eq 'noop-and-shortage')
    & $sc 'N=26 drives the BatchLimit shortfall row' ((Batch-Row 26) -eq 'batchlimit-shortfall')
    & $sc 'N=49 still drives the BatchLimit shortfall row' ((Batch-Row 49) -eq 'batchlimit-shortfall')
    & $sc 'N=50 drives the at-cap refusal row' ((Batch-Row 50) -eq 'batchlimit-refusal-at-cap')
    & $sc 'N=51 is reachable only by manual append, and no generated plan exceeds the cap' (((Batch-Row 51) -eq 'batchlimit-refusal-over-cap-manual-append-only') -and ((Expected-Plan 0 0 999999 89 -1).added -le 50))

    # 4. Cancellation milestone maths (jobs.rs percent = (n+1)*90/media.len()).
    & $sc 'percent threshold with 3 media is 60' ((Cancel-Percent-Threshold 3) -eq 60)
    & $sc 'percent threshold with 2 media is 45' ((Cancel-Percent-Threshold 2) -eq 45)
    & $sc 'percent threshold with 1 media refuses a cancel window' ((Cancel-Percent-Threshold 1) -eq -1)

    # 5. The result parsers, against the exact shapes the product renders.
    $noop = @{ regen = '{"headline":"The tail already matches the plan. Nothing was changed.","lines":["Kept unchanged: 0 frames (00:00:00:00) (protected and pin-touched clips and everything before them)."]}' }
    $pn = Regen-Parts $noop
    & $sc 'a noop headline classifies as tone noop' ($pn['tone'] -eq 'noop')
    & $sc 'a noop result still reports the frozen prefix' ($pn['anchor'] -eq 0)
    $short = @{ regen = '{"headline":"The tail was regenerated but is shorter than requested: 890 frames (00:00:29:20) short because the edit reached its per-run clip limit.","lines":["Kept unchanged: 356 frames (00:00:11:26) (protected and pin-touched clips and everything before them).","Changed: 20 tail clips removed, 20 clips added.","Timeline length: 4450 frames of the 5340 frames requested."]}' }
    $ps = Regen-Parts $short
    & $sc 'a shortfall headline classifies as tone short' ($ps['tone'] -eq 'short')
    & $sc 'the anchor frame count is parsed from the result line' ($ps['anchor'] -eq 356)
    & $sc 'removed and added clip counts are parsed' ($ps['removed'] -eq 20 -and $ps['added'] -eq 20)
    & $sc 'achieved and target frames are parsed' ($ps['achieved'] -eq 4450 -and $ps['target'] -eq 5340)
    & $sc 'the per-run clip limit reason is recognised' ((Shortfall-Kind $short) -eq 'clip-limit')
    $foot = @{ regen = '{"headline":"The tail was regenerated but is shorter than requested: 100 frames short because there was not enough usable footage.","lines":[]}' }
    & $sc 'the footage reason is recognised as distinct from the clip limit' ((Shortfall-Kind $foot) -eq 'footage')
    $reach = @{ regen = '{"headline":"The tail was regenerated.","lines":["Timeline length: 5340 frames of the 5340 frames requested."]}' }
    & $sc 'a reached target classifies as tone reached' (((Regen-Parts $reach)['tone']) -eq 'reached')
    & $sc 'a pinned-tail reason is recognised' ((Shortfall-Kind @{ regen = '{"headline":"x shorter than requested: 5 frames short because a pinned range ends the available room in the tail."}' }) -eq 'pinned-tail')

    # 6. Banner reading: the failed shape is "code: message", the applied but
    #    unsaved shape is a sentence with the code in parentheses. Both must be
    #    recognised without a whole-page innerText scan.
    $bFail = '["regen_failed: the plan was refused"]'
    $bUnsaved = '["Regenerate was applied to the timeline, but the project could not be saved (autosave_failed). Save the project manually."]'
    & $sc 'a leading error code is read' ((Error-Code $bFail) -eq 'regen_failed')
    & $sc 'the failed code is matched in the leading shape' ([bool](Banner-Has-Code $bFail 'regen_failed'))
    & $sc 'the failed code is matched inside the applied-unsaved sentence' ([bool](Banner-Has-Code $bUnsaved 'autosave_failed'))
    & $sc 'a code is never invented from an unrelated banner' (-not [bool](Banner-Has-Code $bUnsaved 'regen_no_candidates'))
    & $sc 'the clip-limit code is not confused with the footage code' (-not [bool](Banner-Has-Code $bFail 'regen_target_too_short'))
    $sum = @{ summary = '30 clips, 2670 of 53946 frames (shortfall: BatchLimit)' }
    $scSum = Summary-Clips $sum
    & $sc 'the plan summary line yields the clip count' ($scSum -and $scSum['clips'] -eq 30)
    # The over-cap refusal assertion depends on the exact host message, so its
    # reading is checked here instead of only inside a GUI run.
    $bCap = '["regen_failed: The tail could not be regenerated; the timeline is unchanged"]'
    & $sc 'the over-cap refusal code is read' ([bool](Banner-Has-Code $bCap 'regen_failed'))
    & $sc 'the over-cap refusal message promises an unchanged timeline' (@((ConvertFrom-Json $bCap) | Where-Object { $_ -match 'the timeline is unchanged' }).Count -eq 1)
    & $sc 'the no-candidate code is never confused with the cap refusal' (-not [bool](Banner-Has-Code $bCap 'regen_no_candidates'))

    # 7. Pin labels and clip fingerprints.
    $pinJson = '["frames 267-356","frames 89-178"]'
    $pr = Pin-Ranges $pinJson
    & $sc 'a pin label parses to its exact frame range' ($pr.Count -eq 2 -and $pr[0][0] -eq 267 -and $pr[0][1] -eq 356)
    & $sc 'a flick-labelled pin is not parsed as frames' ((Pin-Ranges '["1234-5678 flicks"]').Count -eq 0)
    $b = '[{"i":0,"id":"clip c1","media":"media m1","w":"211.68px","lock":false},' +
         '{"i":1,"id":"clip c2","media":"media m2","w":"211.68px","lock":true},' +
         '{"i":2,"id":"clip c3","media":"media m1","w":"211.68px","lock":false},' +
         '{"i":3,"id":"clip c4","media":"media m2","w":"211.68px","lock":false}]'
    $a = '[{"i":0,"id":"clip c1","media":"media m1","w":"211.68px","lock":false},' +
         '{"i":1,"id":"clip c2","media":"media m2","w":"211.68px","lock":true},' +
         '{"i":2,"id":"clip c3","media":"media m1","w":"211.68px","lock":false},' +
         '{"i":3,"id":"clip c9","media":"media m2","w":"282.24px","lock":false},' +
         '{"i":4,"id":"clip c8","media":"media m1","w":"211.68px","lock":false}]'
    $br = Clip-Rows $b
    $ar = Clip-Rows $a
    & $sc 'a four clip prefix compares identical' (Prefix-Identical $br $ar 3)
    & $sc 'a missing baseline is never a vacuously identical prefix' (-not (Prefix-Identical $br $ar -1))
    & $sc 'a changed fourth clip breaks the prefix' (-not (Prefix-Identical $br $ar 4))
    & $sc 'the tail after the anchor differs' (Suffix-Changed $br $ar 3)
    & $sc 'the protection lock is carried per clip' (($br[1][1] -eq $true) -and ($br[0][1] -eq $false))
    & $sc 'an identical list is not reported as changed' (-not (Suffix-Changed $br $br 0))

    # 8. The write trap on this run's own disposable output. This is the
    #    harness's plumbing plus an OS primitive, not the product's behaviour.
    $state0 = File-State $fake
    & $sc 'the state oracle reads hash, size and write time' ($state0.sha256.Length -eq 64 -and $state0.bytes -gt 0)
    # MOVEFILE_REPLACE_EXISTING (0x1) | MOVEFILE_WRITE_THROUGH (0x8), exactly the
    # flag pair Rust's std::fs::rename passes for a regular-file destination.
    # (0x4 is DELAY_UNTIL_REBOOT and fails with error 5 for an un-elevated caller
    # no matter what the destination's attributes are, so a wrong flag here would
    # "prove" the refusal for the wrong reason.)
    $moveFlags = [uint32]9
    $dir = Split-Path -Parent $fake
    $temp = Join-Path $dir ('.project.json.' + $PID + '.0.tmp')
    Set-Content -LiteralPath $temp -Value 'NEW-CONTENT' -Encoding ASCII -NoNewline
    & $sc 'a temp sibling is detected next to the target' ((Temp-Siblings $fake) -eq 1)
    [void](Set-RunReadOnly $fake $true)
    & $sc 'the trap arms on output this run owns' ((Get-Item -LiteralPath $fake -Force).IsReadOnly)
    $moved = [Ad.Win]::MoveFileExW($temp, $fake, $moveFlags)
    $err = [Ad.Win]::LastWin32Error()
    $stateArm = File-State $fake
    & $sc 'the replace rename onto the read-only destination is refused (err 5)' ((-not $moved) -and ($err -eq 5))
    & $sc 'the refused rename left the destination byte-identical' ($stateArm.sha256 -eq $state0.sha256 -and $stateArm.mtime -eq $state0.mtime)
    & $sc 'a refused rename leaves the temp behind for the caller to clean' (Test-Path -LiteralPath $temp)
    $del = (Get-Item -LiteralPath $temp -Force)
    [void]$del.Delete()
    & $sc 'the product-style temp cleanup works on the leftover' (-not (Test-Path -LiteralPath $temp))
    & $sc 'the trap disarms' ([bool](Set-RunReadOnly $fake $false))
    $temp2 = Join-Path $dir ('.project.json.' + $PID + '.1.tmp')
    Set-Content -LiteralPath $temp2 -Value 'NEW-CONTENT' -Encoding ASCII -NoNewline
    $moved2 = [Ad.Win]::MoveFileExW($temp2, $fake, $moveFlags)
    $err2 = [Ad.Win]::LastWin32Error()
    if (-not $moved2) {
        # A held handle on the destination makes the replace fail with a sharing
        # violation, so retry once after the state read below has settled.
        Start-Sleep -Milliseconds 400
        $moved2 = [Ad.Win]::MoveFileExW($temp2, $fake, $moveFlags)
        $err2 = [Ad.Win]::LastWin32Error()
    }
    Say ('  post-disarm rename: ok=' + [bool]$moved2 + ' win32=' + $err2)
    $state1 = File-State $fake
    & $sc 'after disarming the same replacement succeeds' ($moved2 -and $state1.sha256 -ne $state0.sha256)
    & $sc 'no read-only bit remains on the owned output' (-not (Get-Item -LiteralPath $fake -Force).IsReadOnly)

    # 9. The trap refuses to arm anywhere outside this run's own directory. The
    #    probe file is a sibling under -RunBase, never %TEMP%: this harness does
    #    not write outside the evidence tree it was given.
    $outsideDir = Join-Path $RunBase ('outside-probe-' + $PID)
    & $sc 'the outside-root probe is not inside this run root' (-not $outsideDir.StartsWith($RunRoot, [System.StringComparison]::OrdinalIgnoreCase))
    New-Item -ItemType Directory -Force -Path $outsideDir | Out-Null
    $outside = Join-Path $outsideDir ('aero-b-selfcheck-' + $PID + '.json')
    Set-Content -LiteralPath $outside -Value 'X' -Encoding ASCII -NoNewline
    $script:expectedNegatives = @('refused to arm the write trap outside the run root')
    [void](Set-RunReadOnly $outside $true)
    & $sc 'arming outside the run root is refused' (-not (Get-Item -LiteralPath $outside -Force).IsReadOnly)
    & $sc 'the provoked refusal was not counted as a harness failure' ($script:failures -eq 0)
    $script:expectedNegatives = @()
    Remove-Item -LiteralPath $outside -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $outsideDir -Force -Recurse -ErrorAction SilentlyContinue

    # 10. The end-of-run sweep guarantees no read-only bit survives.
    [void](Set-RunReadOnly $fake $true)
    $cleared = Sweep-RunReadOnly
    & $sc 'the sweep clears read-only bits inside the run root' ($cleared -ge 1 -and -not (Get-Item -LiteralPath $fake -Force).IsReadOnly)
    Remove-Item -LiteralPath $fake -Force -ErrorAction SilentlyContinue
    $swept = Sweep-RunReadOnly
    & $sc 'the run root ends with no read-only bit' ($swept -eq 0)


    # 11. The one plan rule every row predicts from (regen.rs max_adds and tail).
    $plan = Expected-Plan 0 10 899 89 -1
    # A 30 s target at 29.97 is 899 frames and a Highlight clip is 89, so ten
    # clips leave 9 frames over: the target is NOT exactly reached, and the honest
    # classification is a footage-limited plan (added < max_adds). Asserting
    # 'reached' here would have baked a wrong expectation into every row.
    & $sc 'a 10 clip tail with a 30 s Highlight target plans 10 clips with 9 frames left over' ($plan.added -eq 10 -and $plan.nAfter -eq 10 -and $plan.reason -eq 'footage')
    $planExact = Expected-Plan 0 10 890 89 -1
    & $sc 'a target that is exactly ten clips long is classified as reached' ($planExact.reason -eq 'reached')
    $plan2 = Expected-Plan 0 30 4495 89 -1
    & $sc 'a 30 clip tail is capped at max_adds 20 and lands on nAfter = 50 - n' ($plan2.maxAdds -eq 20 -and $plan2.added -eq 20 -and $plan2.nAfter -eq 20 -and $plan2.reason -eq 'batch-limit')
    $plan3 = Expected-Plan 0 50 899 89 -1
    & $sc 'a 50 clip tail with any budget is refused at the cap' ($plan3.refused -eq 'at-cap')
    $plan4 = Expected-Plan 0 51 899 89 -1
    & $sc 'a 51 clip tail is refused over the cap' ($plan4.refused -eq 'over-cap')
    $plan5 = Expected-Plan 1 49 0 89 -1
    & $sc 'a target equal to the anchor replaces the whole tail with nothing' ($plan5.added -eq 0 -and $plan5.nAfter -eq 1 -and $plan5.reason -eq 'reached')
    $plan6 = Expected-Plan 4 6 3585 239 -1
    & $sc 'an anchored run keeps the prefix and counts max_adds from the tail only' ($plan6.maxAdds -eq 44 -and $plan6.nAfter -eq (4 + $plan6.added))
    & $sc 'a short pool makes the footage the binding limit' ((Expected-Plan 0 10 53946 89 4).reason -eq 'footage')

    # 12. Classification from counts alone, because an applied result navigates
    #     away and its sentence may not be readable at all.
    & $sc 'added == max_adds below the budget classifies as the clip limit' ((Classify-Shortfall 30 20 4495 89)['kind'] -eq 'clip-limit')
    & $sc 'added below both limits classifies as footage' ((Classify-Shortfall 10 6 53946 89)['kind'] -eq 'footage')
    & $sc 'added equal to the budget clips classifies as reached' ((Classify-Shortfall 10 10 899 89)['kind'] -eq 'reached')
    & $sc 'nothing added classifies as none, never as a shortage' ((Classify-Shortfall 10 0 899 89)['kind'] -eq 'none')
    & $sc 'the 49 clip control is legal: max_adds is 1, not an error' ((Classify-Shortfall 49 1 899 89)['kind'] -eq 'clip-limit')

    # 13. Plan-Diff, the primary arithmetic of every applied row.
    $d1 = Plan-Diff $br $ar
    & $sc 'a four clip list whose fourth clip changed diffs to prefix 3' ($d1.ok -and $d1.prefix -eq 3)
    & $sc 'the diff counts the removed tail and the added clips' ($d1.removed -eq 1 -and $d1.added -eq 2)
    $d0 = Plan-Diff $br $br
    & $sc 'an unchanged list diffs to a full prefix and nothing added' ($d0.prefix -eq 4 -and $d0.added -eq 0 -and $d0.removed -eq 0)
    & $sc 'a failed read never diffs as identical' (-not (Plan-Diff $null $br).ok)

    # 14. Snapshot/restore, then the ledger state machine. The restore is tested
    #     against a real mutation first, so it cannot pass vacuously.
    $baseFail = $script:failures
    $snap = Snapshot-RunState
    Begin-Group 'g7a-noop'
    Blocked 'g7a-noop' 'self-check mutation probe'
    End-Group
    Row-State 'g8-cancel-onetap' 'PASS' 'self-check mutation that must not survive'
    Skipped 'g6-s-pinned-tail' 'self-check mutation of a note'
    $script:failures = $baseFail + 3
    $script:aborted = $true
    $script:rowInvalidated = $true
    $script:obs['block_selfcheck_mutation_probe'] = 'x'
    $mutated = (($script:ledgerRows['g7a-noop']['state'] -eq 'BLOCK') -and
        ($script:ledgerRows['g8-cancel-onetap']['state'] -eq 'PASS') -and
        ($script:ledgerRows['g6-s-pinned-tail']['note'] -eq 'self-check mutation of a note') -and
        ($script:failures -eq ($baseFail + 3)) -and $script:aborted -and $script:rowInvalidated -and
        $script:obs.Contains('block_selfcheck_mutation_probe'))
    & $sc 'the ledger and runtime flags really were mutated before the restore' $mutated
    Restore-RunState $snap
    & $sc 'restore returns every row to its seeded NOT_RUN state' ((@($script:ledgerRows.Keys | Where-Object { $script:ledgerRows[$_]['state'] -ne 'NOT_RUN' })).Count -eq 0)
    & $sc 'restore returns the seeded notes verbatim' ($script:ledgerRows['g6-s-pinned-tail']['note'] -eq 'the run never reached this row')
    & $sc 'restore keeps the full required row set' ((@($script:ledgerRows.Keys)).Count -eq (@($script:ledgerRequired.Keys)).Count)
    & $sc 'restore resets counters, abort and invalidation' (($script:failures -eq $baseFail) -and (-not $script:aborted) -and (-not $script:rowInvalidated) -and ($script:groupRow -eq ''))
    & $sc 'restore removes observation keys added after the snapshot' (-not $script:obs.Contains('block_selfcheck_mutation_probe'))

    $snap2 = Snapshot-RunState
    & $sc 'every required row starts as NOT_RUN' ((@($script:ledgerRows.Keys | Where-Object { $script:ledgerRows[$_]['state'] -ne 'NOT_RUN' })).Count -eq 0)
    Begin-Group 'g7a-noop'
    Blocked 'g7a-noop' 'self-check: fixture too small'
    End-Group
    & $sc 'an in-group BLOCK is written to the ledger' ($script:ledgerRows['g7a-noop']['state'] -eq 'BLOCK')
    & $sc 'End-Group clears the open row' ($script:groupRow -eq '')
    Blocked 'g9-retry-refresh' 'self-check: raised after the group closed'
    & $sc 'a BLOCK raised after End-Group still writes its own row' ($script:ledgerRows['g9-retry-refresh']['state'] -eq 'BLOCK')
    Begin-Group 'g7a-noop'
    Fail 'self-check: a real assertion failed'
    Blocked 'g7a-noop' 'self-check: and then the fixture turned out to be too small'
    End-Group
    & $sc 'FAIL outranks BLOCK inside one row' ($script:ledgerRows['g7a-noop']['state'] -eq 'FAIL')
    Row-State 'g7a-noop' 'BLOCK' 'self-check: a later block cannot downgrade a failure'
    & $sc 'a recorded FAIL is never downgraded later' ($script:ledgerRows['g7a-noop']['state'] -eq 'FAIL')
    & $sc 'the surviving note keeps both reasons' ($script:ledgerRows['g7a-noop']['note'] -match 'then BLOCK')
    $script:failures = $baseFail
    Block-Remaining 'self-check: prerequisite failed'
    & $sc 'a prerequisite failure marks every untouched row BLOCK' ((@($script:ledgerRows.Keys | Where-Object { $script:ledgerRows[$_]['state'] -eq 'NOT_RUN' })).Count -eq 0)
    & $sc 'a prerequisite failure stops the run instead of clicking on' ($script:aborted -eq $true)
    & $sc 'a prerequisite failure leaves an already-scored row alone' ($script:ledgerRows['g7a-noop']['state'] -eq 'FAIL')
    Begin-Group 'g6-prefix-freeze'
    Blocked 'g6-prefix-freeze' 'self-check: the host rejected the view'
    $script:rowInvalidated = $true
    $before = $script:failures
    [void](Assert $false 'self-check: this assertion must not be counted')
    Fail 'self-check: this failure must not be counted'
    & $sc 'a row blocked on a rejected view stops asserting' ($script:failures -eq $before)
    End-Group
    & $sc 'the invalidated row is scored BLOCK, not FAIL' ($script:ledgerRows['g6-prefix-freeze']['state'] -eq 'BLOCK')
    Restore-RunState $snap2
    & $sc 'the ledger is clean again after the state-machine test' ((@($script:ledgerRows.Keys | Where-Object { $script:ledgerRows[$_]['state'] -ne 'NOT_RUN' })).Count -eq 0)
    $script:failures = $baseFail

    # 15. The cleanup ownership rule (pure, no process is touched here).
    $cands = @(
        [pscustomobject]@{ ProcessId = 111; Name = 'aerodirector.exe' },
        [pscustomobject]@{ ProcessId = 222; Name = 'msedgewebview2.exe' },
        [pscustomobject]@{ ProcessId = 333; Name = 'msedgewebview2.exe' }
    )
    $own = Select-Own-Cleanup $cands @(222) 111
    & $sc 'cleanup selects the launched process and its own children' (@($own).Count -eq 2)
    & $sc 'a foreign process on the same port is never selected' (-not (@($own).ProcessId -contains 333))
    $none = Select-Own-Cleanup $cands @(222) 0
    & $sc 'a run that launched nothing selects nothing at all' (@($none).Count -eq 0)
    $forown = Select-Own-Cleanup @($cands[2]) @(222) 111
    & $sc 'a lone foreign process is never selected even when the port matches' (@($forown).Count -eq 0)

    # 16. Cancellation and job-kind labelling.
    & $sc 'the job kind is read from the line the product printed' ((Job-Kind-From-Line 'Regenerate: Cancelled') -eq 'Regenerate')
    & $sc 'a One Tap line is never relabelled as a Regenerate' ((Job-Kind-From-Line 'One Tap: Done') -eq 'One Tap')
    & $sc 'an unrecognised line yields no kind rather than a guess' ((Job-Kind-From-Line 'Import Job 3 - Done') -eq '')

    # 17. Static regressions against the defects this head fixes.
    $self = ''
    try { $self = [string](Get-Content -LiteralPath $PSCommandPath -Raw) } catch {}
    $dbl = 'Dom (Eval-' + 'Args'
    & $sc 'no call site re-evaluates a substituted template' (($self -ne '') -and ($self.IndexOf($dbl) -lt 0))
    $hasNew = 'function Dom' + 'Args'
    $hasOld = 'function Eval-' + 'Args'
    & $sc 'the single-evaluation helper replaced the old one' (($self.IndexOf($hasNew) -ge 0) -and ($self.IndexOf($hasOld) -lt 0))
    & $sc 'the result capture is armed around submits' (([regex]::Matches($self, 'Arm-Result-Capture')).Count -ge 2)
    & $sc 'applied rows settle on Studio and diff real clip lists' (($self.IndexOf('Settle-On-Studio') -ge 0) -and ($self.IndexOf('Plan-Diff') -ge 0))
    & $sc 'every generation row stages through the real reopen cycle' (([regex]::Matches($self, 'Stage-Generation')).Count -ge 10)
    & $sc 'no row waits on busy alone before a cycle' (($self.IndexOf('Wait-Project-Settled') -ge 0) -and ($self.IndexOf('Assert-Idle-Before-Cycle') -ge 0))

    # 18. The failure modes this head fixes, tested behaviourally rather than by
    #     counting names in the script text (a comment would satisfy a name count).
    $snap3 = Snapshot-RunState
    $subsBefore = $script:submitCalls
    $refused = Submit-Staged-Generation $null 'Highlight' 30 'g7a-noop'
    & $sc 'an unstaged row refuses to submit anything' (($refused -eq $false) -and ($script:submitCalls -eq $subsBefore))
    & $sc 'an unstaged row is BLOCKed instead of mutating the project' ($script:ledgerRows['g7a-noop']['state'] -eq 'BLOCK')
    Restore-RunState $snap3

    $snap4 = Snapshot-RunState
    $Error.Clear()
    Begin-Group 'g7a-noop'
    # Added to $Error directly: Write-Error would also print to stderr, and an
    # injected record is part of the test, not output a reviewer should see.
    [void]$Error.Add('self-check injected: Cannot convert value "x" to type "System.Int32"')
    End-Group
    & $sc 'an unexpected error record inside a row fails that row' ($script:ledgerRows['g7a-noop']['state'] -eq 'FAIL')
    & $sc 'the unexpected record is counted, not swallowed' ($script:runtimeErrorHard -ge 1)
    Restore-RunState $snap4
    $Error.Clear()

    # Forgiveness is scoped to the probe that provokes it, not to a text pattern.
    $snap5 = Snapshot-RunState
    $errBefore = @($Error).Count
    $probeResult = Invoke-ExpectedProbe { Get-Item -LiteralPath (Join-Path $RunRoot 'definitely-not-here.json') -ErrorAction Stop } 'selfcheck-probe'
    & $sc 'a probe that fails returns nothing instead of throwing' ($null -eq $probeResult)
    & $sc 'a probe consumes exactly its own error record' (@($Error).Count -eq $errBefore)
    & $sc 'a consumed probe record is still reported in the summary' ([bool]$script:obs['probe_error_selfcheck-probe'])
    $errBefore2 = @($Error).Count
    $kept = Invoke-ExpectedProbe { 'value' } 'selfcheck-probe-clean'
    & $sc 'a probe that succeeds passes its value through and adds nothing' (($kept -eq 'value') -and (@($Error).Count -eq $errBefore2))
    Restore-RunState $snap5
    $Error.Clear()

    # B18: a record raised BETWEEN rows must be judged by the next row, not cleared.
    $snap7 = Snapshot-RunState
    $hardBefore7 = $script:runtimeErrorHard
    $failBefore7 = $script:failures
    [void]$Error.Add('self-check injected between rows: Index operation failed; the array index evaluated to null')
    Begin-Group 'g7b-shortage-footage'
    & $sc 'a record raised between rows is judged when the next row opens' (($script:runtimeErrorHard -eq ($hardBefore7 + 1)) -and ($script:failures -eq ($failBefore7 + 1)))
    & $sc 'the judged record is attributed to the span that raised it' ([bool]$script:obs['error_records_between-rows -> g7b-shortage-footage'])
    End-Group
    # The record belongs to the span between rows, so the row that opened next is not
    # blamed for it - but it fails the RUN, which is what stops acceptance: failures
    # and unexpected records both force exit 1, and acceptance_complete requires
    # runtimeErrorHard to be zero.
    & $sc 'a between-rows record fails the run, so acceptance cannot be true' (($script:failures -gt $failBefore7) -and ($script:runtimeErrorHard -gt $hardBefore7))
    Restore-RunState $snap7
    $Error.Clear()

    $snap6 = Snapshot-RunState
    $failBefore6 = $script:failures
    $script:runDeadline = (Get-Date).AddMinutes(-1)
    Begin-Group 'g6-prefix-freeze'
    $budget = Test-Run-Budget 'self-check'
    # Suppression applies while the row is open, which is where the lost assertions
    # would otherwise be counted against the product.
    [void](Assert $false 'self-check: this assertion must not be counted after the deadline')
    & $sc 'the deadline suppresses assertion counting inside the row' ($script:failures -eq $failBefore6)
    End-Group
    & $sc 'an expired run deadline reports no budget left' ($budget -eq $false)
    & $sc 'the open row ends BLOCK on an expired deadline, not FAIL' ($script:ledgerRows['g6-prefix-freeze']['state'] -eq 'BLOCK')
    & $sc 'the deadline marks every untouched row BLOCK' ((@($script:ledgerRows.Keys | Where-Object { $script:ledgerRows[$_]['state'] -eq 'NOT_RUN' })).Count -eq 0)
    Restore-RunState $snap6
    $script:runDeadline = $null
    $script:deadlineHit = $false
    $Error.Clear()

    & $sc 'a mutating press is never retried after a possibly delivered invoke' ((-not (Test-Uia-Retry-Allowed 'Undo')) -and (-not (Test-Uia-Retry-Allowed 'Redo')) -and (-not (Test-Uia-Retry-Allowed 'Save')) -and (-not (Test-Uia-Retry-Allowed 'Save As')) -and (-not (Test-Uia-Retry-Allowed 'Close')) -and (-not (Test-Uia-Retry-Allowed 'Create')))
    & $sc 'idempotent navigation presses may still be retried' ((Test-Uia-Retry-Allowed 'Home') -and (Test-Uia-Retry-Allowed 'Studio') -and (Test-Uia-Retry-Allowed 'One Tap') -and (Test-Uia-Retry-Allowed 'Choose Files'))

    $guardSave = $script:sourceGuard
    $keptSave = $script:keptPaths
    $script:sourceGuard = @(@{ path = 'C:\owner\private\holiday flight.MP4'; len = 1; mtime = 1 })
    $script:keptPaths = @('C:\dev\aerodirector-reviews\b-gui-regeneration-resume-20261009')
    $red = Redact-Text 'io error on C:\owner\private\holiday flight.MP4 and C:\other\secret.json but C:\dev\aerodirector-reviews\b-gui-regeneration-resume-20261009\gates\x.log stays'
    & $sc 'a known source path becomes its label' ($red -like '*<source-1>*')
    & $sc 'a source file name never reaches the log' (-not ($red -like '*holiday flight.MP4*'))
    & $sc 'an unrelated absolute path is redacted' (-not ($red -like '*C:\other\secret.json*'))
    & $sc 'this run own evidence path stays readable' ($red -like '*b-gui-regeneration-resume-20261009\gates\x.log*')
    $script:sourceGuard = $guardSave
    $script:keptPaths = $keptSave

    & $sc 'a 40 hex head pin is accepted' (Test-Full-Hex ('a' * 40) 40)
    & $sc 'a short or uppercase head pin is refused' ((-not (Test-Full-Hex ('a' * 39) 40)) -and (-not (Test-Full-Hex ('A' * 40) 40)))
    & $sc 'a 64 hex script hash pin is accepted and a short one refused' ((Test-Full-Hex ('0' * 64) 64) -and (-not (Test-Full-Hex ('0' * 63) 64)))
    & $sc 'port 0 and out-of-range ports are refused before any probe' ((-not (Test-Port-Value 0)) -and (-not (Test-Port-Value 70000)) -and (Test-Port-Value 9361))
    & $sc 'a non-positive or absurd target is refused' ((-not (Test-Seconds-Arg 0)) -and (-not (Test-Seconds-Arg 90000)) -and (Test-Seconds-Arg 30))
    & $sc 'a too-small or absurd timeout is refused' ((-not (Test-Timeout-Arg 5)) -and (-not (Test-Timeout-Arg 90000)) -and (Test-Timeout-Arg 1800))
    & $sc 'a relative or redirection-bearing path is refused' ((-not (Test-Path-Arg 'runs\x')) -and (-not (Test-Path-Arg 'C:\a|b')) -and (Test-Path-Arg 'C:\dev\x'))

    $cmdLog = Join-Path $RunRoot 'selfcheck-cmd.log'
    $Error.Clear()
    $rc7 = Invoke-Cmd 'exit 7' $cmdLog 60
    & $sc 'the bounded runner returns the step exit code' ($rc7 -eq 7)
    & $sc 'the bounded runner leaves no error record behind' ($Error.Count -eq 0)
    $t0 = Get-Date
    $rc = Invoke-Cmd 'ping -n 8 127.0.0.1 > nul' $cmdLog 2
    $elapsed = ((Get-Date) - $t0).TotalSeconds
    & $sc 'the bounded runner stops a runaway step and reports -1' ($rc -eq -1)
    & $sc 'the runaway step was cut short instead of waited out' ($elapsed -lt 6)
    Remove-Item -LiteralPath $cmdLog -Force -ErrorAction SilentlyContinue
    $Error.Clear()

    # 19. B17: the tree and binary pins fail closed.
    & $sc 'a hash pin is matched exactly and case-sensitively' ((Test-HashPin 'abc123' 'ABC123') -and (-not (Test-HashPin '' 'ABC123')) -and (-not (Test-HashPin 'abc124' 'ABC123')))
    $gitExe = Invoke-ExpectedProbe { (Get-Command git -ErrorAction SilentlyContinue).Source } 'selfcheck-git'
    $gd = Resolve-Git-Dir
    & $sc 'the WSL gitdir file resolves to a real directory for this worktree' ([bool]$gd -and (Test-Path -LiteralPath $gd))
    # Track which branch executes so the final assertion count can be derived, not hardcoded.
    # The if-branch runs 2 assertions; the else-branch runs 1. The unconditional assertions
    # number 187, so the total is 187 + 2 = 189 when git is available, or 187 + 1 = 188 when not.
    $gitBranchAssertions = 0
    if ($gitExe -and $gd) {
        $rg = Invoke-Git @('--git-dir', $gd, '--work-tree', $repo, 'rev-parse', 'HEAD')
        & $sc 'real git verifies the head through the resolved gitdir' ($rg.ok -and ($rg.out -cmatch '^[0-9a-f]{40}$'))
        $rs = Invoke-Git @('--git-dir', $gd, '--work-tree', $repo, 'status', '--porcelain', '--untracked-files=no')
        & $sc 'real git reports the tracked-tree state with an exit code' ($rs.ok -and ($rs.exit -eq 0))
        $gitBranchAssertions = 2
    } else {
        & $sc 'git is unavailable, so the pin gate cannot be exercised here (documented, not passed)' $false
        $gitBranchAssertions = 1
    }
    $rn = Invoke-Git @('-C', $RunRoot, 'rev-parse', 'HEAD')
    & $sc 'a failing git is a failure, never an empty-stdout clean tree' ((-not $rn.ok) -and ($rn.exit -ne 0) -and ($rn.err -ne ''))
    $emptySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    $selfSha = Invoke-ExpectedProbe { (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant() } 'selfcheck-self-hash'
    $att = Join-Path $RunRoot 'selfcheck-attestation.json'
    $fakeHead = ('a' * 40)
    # Built fresh for every variant: OrderedDictionary has no Clone() in PS 5.1, and
    # a snapshot that silently fails is the exact defect this head's review punished.
    $mkAtt = {
        param($head, $sha, $digest, $empty, $issued)
        $o = [ordered]@{}
        $o['head'] = $head
        $o['script_sha256'] = $sha
        $o['script_blob'] = ('b' * 40)
        $o['git_exit'] = 0
        $o['porcelain_empty'] = $empty
        $o['porcelain_digest'] = $digest
        $o['issued_utc'] = $issued
        $o['issuer'] = 'self-check'
        $o['worktree'] = $repo
        return $o
    }
    $nowUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $oldUtc = (Get-Date).ToUniversalTime().AddDays(-2).ToString('yyyy-MM-ddTHH:mm:ssZ')
    (& $mkAtt $fakeHead $selfSha $emptySha $true $nowUtc | ConvertTo-Json -Depth 3) | Out-File -LiteralPath $att -Encoding ASCII
    & $sc 'a well-formed attestation bound to these script bytes is accepted' ((Test-Attestation $att $fakeHead $selfSha) -eq '')
    (& $mkAtt $fakeHead $selfSha ('c' * 64) $true $nowUtc | ConvertTo-Json -Depth 3) | Out-File -LiteralPath $att -Encoding ASCII
    & $sc 'an attestation whose porcelain digest is not the empty-porcelain digest is refused' ((Test-Attestation $att $fakeHead $selfSha) -ne '')
    (& $mkAtt $fakeHead $selfSha $emptySha $true $oldUtc | ConvertTo-Json -Depth 3) | Out-File -LiteralPath $att -Encoding ASCII
    & $sc 'a stale attestation is refused' ((Test-Attestation $att $fakeHead $selfSha) -ne '')
    (& $mkAtt ('d' * 40) $selfSha $emptySha $true $nowUtc | ConvertTo-Json -Depth 3) | Out-File -LiteralPath $att -Encoding ASCII
    & $sc 'an attestation for a different head is refused' ((Test-Attestation $att $fakeHead $selfSha) -ne '')
    (& $mkAtt $fakeHead ('e' * 64) $emptySha $true $nowUtc | ConvertTo-Json -Depth 3) | Out-File -LiteralPath $att -Encoding ASCII
    & $sc 'an attestation not bound to the executed script bytes is refused' ((Test-Attestation $att $fakeHead $selfSha) -ne '')
    (& $mkAtt $fakeHead $selfSha $emptySha $false $nowUtc | ConvertTo-Json -Depth 3) | Out-File -LiteralPath $att -Encoding ASCII
    & $sc 'an attestation that admits a dirty tree is refused' ((Test-Attestation $att $fakeHead $selfSha) -ne '')
    & $sc 'a missing attestation file is refused, not ignored' ((Test-Attestation (Join-Path $RunRoot 'nope.json') $fakeHead $selfSha) -ne '')
    & $sc 'no attestation at all is refused when git could not verify' ((Test-Attestation '' $fakeHead $selfSha) -ne '')
    Remove-Item -LiteralPath $att -Force -ErrorAction SilentlyContinue

    # 19b. A deliberate Fatal is already a counted failure, so its record is
    #      classified instead of being reported twice - while an unrelated record
    #      still fails. The classification matches this run's own thrown messages,
    #      not a text pattern, so it cannot excuse anything else.
    $snapF = Snapshot-RunState
    $hardBeforeF = $script:runtimeErrorHard
    $failBeforeF = $script:failures
    try { Fatal 'self-check deliberate fatal' } catch { }
    [void]$Error.Add('self-check deliberate fatal')
    Begin-Group 'g7e-below-anchor'
    [void]$Error.Add('self-check unrelated defect: Cannot convert value "x"')
    End-Group
    & $sc 'a deliberate Fatal record is classified, not double-counted as unexpected' ($script:runtimeErrorHard -eq ($hardBeforeF + 1))
    & $sc 'the unrelated record still fails its row' ($script:ledgerRows['g7e-below-anchor']['state'] -eq 'FAIL')
    & $sc 'the Fatal itself was counted as a failure' ($script:failures -ge ($failBeforeF + 2))
    & $sc 'an unrecorded message is never treated as an expected Fatal' (-not (Test-Expected-Fatal 'some other text'))
    & $sc 'the classified Fatal is reported separately in the summary' ($script:runtimeErrorExpectedFatal -ge 1)
    Restore-RunState $snapF
    $script:fatalMessages.Clear()
    $script:runtimeErrorExpectedFatal = 0
    $Error.Clear()

    # 20. N27: a BLOCK is never downgraded, and a deadline cannot create a PASS.
    $snap8 = Snapshot-RunState
    Row-State 'g7e-below-anchor' 'BLOCK' 'self-check: blocked by the deadline'
    Row-State 'g7e-below-anchor' 'PASS' 'self-check: a later pass attempt'
    & $sc 'a BLOCK is never downgraded to PASS' ($script:ledgerRows['g7e-below-anchor']['state'] -eq 'BLOCK')
    Row-State 'g7e-below-anchor' 'SKIP' 'self-check: a later skip attempt'
    & $sc 'a BLOCK is never downgraded to SKIP either' ($script:ledgerRows['g7e-below-anchor']['state'] -eq 'BLOCK')
    Row-State 'g7e-below-anchor' 'FAIL' 'self-check: a real failure outranks the block'
    & $sc 'a real FAIL still outranks a BLOCK' ($script:ledgerRows['g7e-below-anchor']['state'] -eq 'FAIL')
    Restore-RunState $snap8
    $script:failures = 0
    $Error.Clear()

    # 21. N31: ownership from one snapshot, including a late descendant.
    $snap9 = @(
        [pscustomobject]@{ ProcessId = 10; ParentProcessId = 1; Name = 'aerodirector.exe'; CommandLine = 'aerodirector --remote-debugging-port=9361' },
        [pscustomobject]@{ ProcessId = 20; ParentProcessId = 10; Name = 'msedgewebview2.exe'; CommandLine = 'x --remote-debugging-port=9361' },
        [pscustomobject]@{ ProcessId = 30; ParentProcessId = 20; Name = 'msedgewebview2.exe'; CommandLine = 'y --remote-debugging-port=9361' },
        [pscustomobject]@{ ProcessId = 40; ParentProcessId = 20; Name = 'msedgewebview2.exe'; CommandLine = 'z --remote-debugging-port=9999' },
        [pscustomobject]@{ ProcessId = 99; ParentProcessId = 1; Name = 'msedgewebview2.exe'; CommandLine = 'w --remote-debugging-port=9361' }
    )
    $own9 = Select-Own-From-Snapshot $snap9 10 'remote-debugging-port=9361(?!\d)'
    $ownIds = @($own9 | ForEach-Object { [int]$_.ProcessId } | Sort-Object)
    & $sc 'a late grandchild of the launched app is still owned' (($ownIds -contains 30) -and ($ownIds -contains 20) -and ($ownIds -contains 10))
    & $sc 'a descendant on another port is not swept' (-not ($ownIds -contains 40))
    & $sc 'a foreign process on the same port is never swept' (-not ($ownIds -contains 99))
    $own0 = Select-Own-From-Snapshot $snap9 0 'x'
    & $sc 'ownership with no launched app selects nothing' (@($own0).Count -eq 0)

    # 22. N29: redaction survives the shapes owner paths actually take.
    $guardSave = $script:sourceGuard
    $keptSave = $script:keptPaths
    $keep = 'C:\dev\aerodirector-reviews\b-gui-regeneration-resume-20261009'
    $script:sourceGuard = @(@{ path = ($keep + '\media\holiday flight.MP4'); len = 1; mtime = 1 })
    $script:keptPaths = @($keep)
    & $sc 'a known source path with a space becomes its label' ((Redact-Text ('failed on ' + $keep + '\media\holiday flight.MP4')) -like '*<source-1>*')
    & $sc 'no fragment of a spaced source name survives' (-not ((Redact-Text ('failed on ' + $keep + '\media\holiday flight.MP4')) -like '*flight.MP4*'))
    $r2 = Redact-Text 'cache at \\filehost\shares\aero\proxy\clip01.mp4 and C:/Users/Jane Doe/cache/x.mov plus file:///C:/owner/private/vid.mp4'
    & $sc 'a UNC path is redacted' (-not ($r2 -like '*filehost*'))
    & $sc 'a forward-slash path with a space is redacted' ((-not ($r2 -like '*C:/Users/Jane*')) -and (-not ($r2 -like '*Doe*')))
    & $sc 'a file URL is redacted' (-not ($r2 -like '*file:///C:*'))
    & $sc 'a bare media file name is redacted' (-not ($r2 -like '*clip01.mp4*'))
    $r3 = Redact-Text ('evidence in ' + $keep + '\gates\run.log')
    & $sc 'this run own evidence path stays readable' ($r3 -like '*b-gui-regeneration-resume-20261009\gates\run.log*')
    $script:keptPaths = @('C:\')
    & $sc 'a drive-root kept path does not disable redaction' ((Redact-Text 'x C:\owner\private.mp4') -notlike '*C:\owner*')
    $script:sourceGuard = $guardSave
    $script:keptPaths = $keptSave

    # 23. N30: shell metacharacters in paths and command lines are refused.
    & $sc 'cmd metacharacters in a path argument are refused' ((-not (Test-Path-Arg 'C:\a&b')) -and (-not (Test-Path-Arg 'C:\a^b')) -and (-not (Test-Path-Arg 'C:\a%b%')) -and (-not (Test-Path-Arg 'C:\a`b')) -and (-not (Test-Path-Arg 'C:\a b')) -and (-not (Test-Path-Arg 'C:\a''b')))
    & $sc 'an ordinary evidence path is accepted' ((Test-Path-Arg 'C:\dev\aerodirector-reviews\x\runs') -and (Test-Path-Arg 'C:\dev\x\'))
    $metaLog = Join-Path $RunRoot 'selfcheck-meta.log'
    & $sc 'a command line with cmd expansion is refused before it runs' ((Invoke-Cmd 'echo %COMSPEC%' $metaLog 30) -eq -2)
    & $sc 'the refused command line was not executed' (-not (Test-Path -LiteralPath $metaLog))
    if (Test-Path -LiteralPath $metaLog) { Remove-Item -LiteralPath $metaLog -Force -ErrorAction SilentlyContinue }

    # 24. N28: the source witness never passes when it cannot witness.
    $guardSave2 = $script:sourceGuard
    $witnessDone = $script:sourceWitnessPerformed
    $witnessOk = $script:sourceWitnessOk
    $failBase9 = $script:failures
    $script:sourceGuard = @()
    $script:sourceWitnessPerformed = $false
    $w1 = Witness-Source-Immutability
    & $sc 'no registered source means the witness was not performed' (($w1 -eq $false) -and ($script:obs['source_witness'] -like 'not performed*'))
    $witnessFile = Join-Path $RunRoot 'selfcheck-witness.bin'
    Set-Content -LiteralPath $witnessFile -Value 'WITNESS' -Encoding ASCII -NoNewline
    $wItem = Get-Item -LiteralPath $witnessFile
    $script:sourceGuard = @(@{ path = $witnessFile; len = $wItem.Length; mtime = $wItem.LastWriteTimeUtc.Ticks })
    $script:sourceWitnessPerformed = $false
    $script:failures = $failBase9
    $w2 = Witness-Source-Immutability
    & $sc 'an unchanged registered file witnesses as unchanged' (($w2 -eq $true) -and ($script:failures -eq $failBase9))
    $script:sourceWitnessPerformed = $false
    Remove-Item -LiteralPath $witnessFile -Force
    $script:failures = $failBase9
    $w3 = Witness-Source-Immutability
    & $sc 'a source that vanished is a failure, not a pass' (($w3 -eq $false) -and ($script:failures -gt $failBase9))
    & $sc 'the witness is idempotent within one run' ((Witness-Source-Immutability) -eq $false)
    $script:sourceGuard = $guardSave2
    $script:sourceWitnessPerformed = $witnessDone
    $script:sourceWitnessOk = $witnessOk
    $script:failures = $failBase9
    # The unconditional assertions number 187 (including this count check). The conditional
    # git block adds 2 when git is available, or 1 when it is not. The expected total is
    # 187 + $gitBranchAssertions - 1 (because this count check is the 187th unconditional,
    # and it compares the pre-increment count, which is 186 + $gitBranchAssertions).
    $expectedAssertions = 186 + $gitBranchAssertions
    & $sc 'the self-check executed all expected assertions' ($script:selfCheckAssertions -eq $expectedAssertions)

    # Verdict on this run's own error records: a green assertion count with a stderr
    # record is not a clean gate.
    $errs = @($Error)
    foreach ($e in $errs) {
        Write-Host ("SELFCHECK FAIL: unexpected runtime error record: " + $e)
        $script:selfCheckFailures++
    }
    # Helper Fail calls count too: sections that exercise the trap and the ledger
    # deliberately provoke refusals, and a provoked one is labelled, so anything
    # left in the counter is a real defect. Read before the summary is written, and
    # Get-RepoHead runs before the snapshot so its own errors are judged.
    $headNow = Get-RepoHead
    $helperFailures = [int]$script:failures
    $results = [ordered]@{}
    $results['harness_self_check_failures'] = $script:selfCheckFailures
    $results['helper_failures'] = $helperFailures
    $results['unexpected_runtime_error_records'] = $errs.Count
    $results['run_root'] = $RunRoot
    $results['head'] = $headNow
    $results['note'] = 'harness plumbing and OS primitive only; no application was launched, so nothing here proves a B group row'
    $results | ConvertTo-Json -Depth 4 | Out-File -LiteralPath $script:selfCheckPath -Encoding UTF8
    # Anything the summary write itself produced is judged as well, so the gate
    # cannot be closed by an error that arrives after the snapshot.
    $late = @($Error)
    foreach ($e in $late) {
        Write-Host ("SELFCHECK FAIL: error record after the summary snapshot: " + $e)
        $script:selfCheckFailures++
    }
    $total = $script:selfCheckFailures + $helperFailures
    Write-Host ("SELFCHK RESULT: failures=" + $total + " assertion_failures=" + $script:selfCheckFailures + " helper_failures=" + $helperFailures + " runtime_error_records=" + ($errs.Count + $late.Count) + " summary=" + $script:selfCheckPath)
    return $total
}

# --- Flow helpers ----------------------------------------------------------
$jsFormReady = @'
(()=>{const r=document.querySelectorAll('.Home input[type=radio]');return r.length===6})()
'@
function Goto-Home {
    # Home is reachable from the One Tap screen ('Back') and from the no-project
    # Studio state ('Home'). From Studio WITH a project open there is no Home
    # control at all (Studio.tsx only renders one in its state === null branch),
    # so this returns false instead of quietly closing the project: closing is a
    # decision the caller makes through Cycle-To-OneTap.
    for ($i = 0; $i -lt 6; $i++) {
        $s = Current-Screen
        if ($s -eq 'Home') { return $true }
        if ($s -eq 'One Tap' -or $s -eq 'Regenerate') { [void](DomArgs $jsHomeClick @{ TEXT = 'Back' }); continue }
        if ((Status-Text) -match 'No project open') {
            if (-not (Uia-Invoke $script:appEl 'Home')) { return $false }
            continue
        }
        Start-Sleep -Milliseconds 400
    }
    return (Assert ((Current-Screen) -eq 'Home') 'navigated to Home')
}
function Cycle-To-OneTap {
    # The only user path to a second generation. An applied result auto-navigates
    # to Studio, and Studio while a project is open has no route back, so a real
    # user closes the project, uses the no-project Home control, reopens the saved
    # file through the native dialog and picks One Tap again. Exactly that, with
    # the TopBar Close, the Home control, the Open dialog and the One Tap button.
    # It costs one dialog per generation and it means every row starts from the
    # state that is actually on disk, with a fresh session that has no pending
    # result to acknowledge.
    if ((Dom $jsStudio) -ne $true) { Fail 'the One Tap cycle needs Studio with a live project'; return $false }
    if (-not (Uia-Invoke $script:appEl 'Close')) { Fail 'Close unreachable for the One Tap cycle'; return $false }
    if (-not (DomWait "(()=>{const s=document.querySelector('.TopBar-status');return !!s&&/No project open/.test(s.textContent)})()" 20)) {
        Fail 'the project did not close for the One Tap cycle'
        return $false
    }
    if (-not (Uia-Invoke $script:appEl 'Home')) { Fail 'Home unreachable after closing'; return $false }
    if (-not (Assert ((Current-Screen) -eq 'Home') 'Home reached after closing')) { return $false }
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fail 'Open unreachable for the One Tap cycle'; return $false }
    if (-not (Pick-File $projectJson 'open')) { Fail 'the native Open dialog failed for the One Tap cycle'; return $false }
    if (-not (Wait-Project-Settled 40)) {
        Fail 'the saved project did not reach a committed reopened state'
        return $false
    }
    if (-not (Assert ((Current-Screen) -eq 'Home') 'still on Home after reopening, because Open does not navigate')) { return $false }
    if (-not (Uia-Invoke $script:appEl 'One Tap')) { Fail 'One Tap unreachable after reopening'; return $false }
    if (-not (Assert (DomWait "(()=>{const h=document.querySelector('.Home h2');return !!(h&&(h.textContent.trim()==='One Tap'||h.textContent.trim()==='Regenerate'))})()" 15) 'the One Tap screen is visible after the cycle')) { return $false }
    return (Assert ((Dom $jsFormReady) -eq $true) 'a fresh One Tap form is offered for the reopened project')
}
function Stage-Generation([string]$row) {
    # Puts the app on a fresh One Tap form and hands back the baselines the row
    # compares against. The timeline is fingerprinted on Studio BEFORE the cycle
    # (the One Tap screen has no Timeline mounted, and reading it there would
    # return an empty list that looks like zero clips), then the cycle reopens the
    # saved file, so the row also builds on state proven to be on disk. Revision,
    # status and file state are captured after the cycle, because a reopened
    # project restarts its revision at zero.
    if (-not (Goto-Studio)) { Say ('  ' + $row + ': Studio unreachable for staging'); return $null }
    if (-not (Assert-Idle-Before-Cycle $row)) { return $null }
    if (-not (Assert (Wait-Saved 40) ($row + ': the state to build on is saved'))) { return $null }
    $fp = Clip-Fingerprint
    if ($null -eq $fp) { Say ('  ' + $row + ': the timeline could not be read before staging'); return $null }
    $rows = Tail-Count
    if (-not (Cycle-To-OneTap)) { Say ('  ' + $row + ': the One Tap cycle failed'); return $null }
    # The reopen has to be the COMMITTED one: busy is a single shared flag and can
    # clear while an Open is still in flight, so the settled state is read from the
    # session-derived status line (path plus revision plus save state) instead.
    if (-not (Wait-Project-Settled 40)) {
        Fail ($row + ': the reopened project never reached a committed state, so no baseline can be trusted')
        return $null
    }
    if ((Dom $jsBanners) -match 'stale_revision|no_project|media_changed') {
        Fail ($row + ': a session rejection banner is showing after the reopen, so the correct project is not established')
        return $null
    }
    $b = @{}
    $b['fp'] = $fp
    $b['rows'] = $rows
    $b['rev'] = Get-Rev
    $b['file'] = File-State $projectJson
    $b['status'] = Status-Text
    Say ('  ' + $row + ': staged at ' + $rows + ' clips, rev ' + $b['rev'])
    return $b
}
function Goto-Studio {
    for ($i = 0; $i -lt 6; $i++) {
        if ((Dom $jsStudio) -eq $true) { return $true }
        if (-not (Goto-Home)) { return $false }
        if (-not (Uia-Invoke $script:appEl 'Studio')) { return $false }
    }
    return (Assert ((Dom $jsStudio) -eq $true) 'navigated to Studio')
}
function Acknowledge-Result {
    # 'Back to options' clears a finished result. Until it is pressed the screen
    # keeps showing that job and oneTapModel's submit gate stays closed ('Finish
    # or dismiss the current result first'), so the next submit would be refused.
    for ($i = 0; $i -lt 3; $i++) {
        $r = DomArgs $jsHomeClick @{ TEXT = 'Back to options' }
        if ($r -eq 'clicked') {
            if (DomWait $jsFormReady 12) { return $true }
        } elseif ($r -eq 'missing') {
            if (DomWait $jsFormReady 5) { return $true }
        }
        Start-Sleep -Milliseconds 400
    }
    return $false
}
function OneTap-Form {
    return (Dom "(()=>{const h=document.querySelector('.Home h2');return h?h.textContent.trim():''})()")
}
function Submit-Generation([string]$style, [int]$seconds) {
    # Drives the real form: the style radio, the target radio or the Custom
    # number input, then the submit button. Every value is read back from the DOM
    # before the click, so a scenario can never silently run at a preset it did
    # not choose (the Custom input only exists once its radio is selected, and a
    # plain el.value assignment would not reach React state at all).
    if (-not (Assert ((Dom $jsFormReady) -eq $true) 'the One Tap form is on screen (six radios, no result pending)')) { return $false }
    if ((Job-Line) -ne '') { Fail 'a previous result is still shown on the One Tap screen'; return $false }
    $styleIdx = 0
    if ($style -eq 'Cinematic') { $styleIdx = 1 }
    [void](DomArgs $jsHomeRadioClick @{ IDX = $styleIdx })
    $want = @($false, $false, $false, $false, $false, $false)
    $want[$styleIdx] = $true
    $presetIdx = -1
    if ($seconds -eq 30) { $presetIdx = 2 }
    elseif ($seconds -eq 60) { $presetIdx = 3 }
    elseif ($seconds -eq 90) { $presetIdx = 4 }
    if ($presetIdx -ge 0) {
        $want[$presetIdx] = $true
        [void](DomArgs $jsHomeRadioClick @{ IDX = $presetIdx })
    } else {
        $want[5] = $true
        [void](DomArgs $jsHomeRadioClick @{ IDX = 5 })
        if (-not (DomWait $jsFormReady 8)) { Fail 'the style and target radios did not settle'; return $false }
        $set = DomArgs $jsInputSet @{ SEL = '.Home input[type=number]'; IDX = 0; VAL = [string]$seconds }
        $back = DomArgs $jsInputGet @{ SEL = '.Home input[type=number]'; IDX = 0 }
        if ($set -ne [string]$seconds -or $back -ne [string]$seconds) {
            Fail ('custom target could not be set (set=' + $set + ' readback=' + $back + ')')
            return $false
        }
        Say ('  custom target input reads ' + $back + ' s')
    }
    $got = @()
    try { $got = @((ConvertFrom-Json (Dom $jsHomeRadios))) } catch { }
    $match = ($got.Count -eq 6)
    for ($i = 0; $i -lt 6 -and $match; $i++) {
        if ([bool]$got[$i] -ne $want[$i]) { $match = $false }
    }
    if (-not (Assert $match ('the form selects ' + $style + ' at ' + $seconds + ' s'))) {
        Say ('  radios read: ' + (Dom $jsHomeRadios))
        return $false
    }
    $kind = OneTap-Form
    $text = 'Generate'
    if ($kind -eq 'Regenerate') { $text = 'Regenerate tail' }
    Say ('  submitting on the ' + $kind + ' form (' + $text + ')')
    $script:submitCalls++
    if (-not (Assert (Arm-Result-Capture) 'the result capture is armed before the submit')) { return $false }
    $r = DomArgs $jsHomeClick @{ TEXT = $text }
    if (-not (Assert ($r -eq 'clicked') ('submit button ' + $text + ' clicked'))) {
        Say ('  submit result was: ' + $r + '; buttons: ' + (Dom $jsHomeButtons))
        return $false
    }
    if (-not (DomWait "(()=>{const d=[...document.querySelectorAll('.Home div')].filter(x=>x.children.length===0&&/^(One Tap|Regenerate): /.test(x.textContent.trim()));return d.length>0})()" 30)) {
        Fail 'the submission produced no job line (silently refused)'
        return $false
    }
    return $true
}
function Arm-Result-Capture {
    # An applied result navigates the app to Studio as soon as its refresh lands
    # (OneTap.tsx jumps when the job was watched in flight and is refreshed), so
    # the completion block is unmounted before a later read could see it. A
    # passive MutationObserver records the One Tap screen's own render at every
    # change; it reads the DOM and writes only to a window property of this page.
    # It never touches product state, never answers an IPC call and changes no
    # behaviour - it is a camera, not a stub.
    return ((Dom $jsArmCapture) -eq 'armed')
}
function Read-Result-Capture {
    $j = Dom $jsReadCapture
    if (-not $j -or $j -eq 'null') { return $null }
    try { return (ConvertFrom-Json $j) } catch { Say ('  result capture unreadable: ' + $_); return $null }
}
function Disarm-Result-Capture {
    return (Dom $jsDisarmCapture)
}
function Job-Kind-From-Line([string]$line) {
    # 'One Tap: Running' against 'Regenerate: Done' - the kind the product itself
    # printed, so a cancel row says which job it cancelled instead of assuming one
    # from the timeline shape.
    if ($line -match '^(One Tap|Regenerate):\s') { return $matches[1] }
    return ''
}
function Wait-JobTerminal([int]$timeoutSec) {
    # Returns the observed terminal state ('Done', 'Failed', 'Cancelled'), or
    # 'app_exited' / 'timeout'. The state and the job kind come from the captured
    # terminal render, with the live job line as a fallback when no capture is
    # armed; which of One Tap or Regenerate produced it is recorded, never assumed.
    $pulse = 0
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Test-Run-Budget 'Wait-JobTerminal')) { return 'deadline' }
        $cap = Read-Result-Capture
        $st = ''
        $line = ''
        if ($cap) { $st = [string]$cap.state; $line = [string]$cap.line }
        if (-not $st) {
            $line = Job-Line
            if ($line -match ': (Done|Failed|Cancelled)$') { $st = $matches[1] }
        }
        if ($st -and -not $cap) { $script:obs['last_job_kind'] = (Job-Kind-From-Line $line) }
        if ($st -eq 'Done' -or $st -eq 'Failed' -or $st -eq 'Cancelled') {
            Pulse-App ('job ' + $st + ' on ' + $line)
            $script:obs['last_job_line'] = $line
            if ($cap) { $script:obs['last_job_kind'] = [string]$cap.kind }
            return $st
        }
        if ($cap -and $cap.navigated -and (Dom $jsStudio) -eq $true) {
            # The product only auto-navigates for an applied-and-refreshed result
            # (OneTap.tsx: applied + refreshed + watched in flight), and it unmounts
            # the panel that carries the state. Reading the vanished panel forever
            # is how a success becomes a timeout, so navigation IS the terminal
            # signal - recorded as an inference, never as a sampled 'Done'.
            Pulse-App 'job applied and the app navigated to Studio'
            $script:obs['last_job_line'] = $line
            $script:obs['terminal_inferred_from_navigation'] = $true
            if ($cap) { $script:obs['last_job_kind'] = [string]$cap.kind }
            return 'Done'
        }
        $pulse++
        if (($pulse % 20) -eq 0) { Pulse-App ('job still running (' + $line + ')') }
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'job wait'; return 'app_exited' }
        Start-Sleep -Milliseconds 400
    }
    return 'timeout'
}
function Wait-JobRunning([int]$timeoutSec) {
    return (DomWait "(()=>{const d=[...document.querySelectorAll('.Home div')].filter(x=>x.children.length===0&&/^(One Tap|Regenerate): (Running|Queued)$/.test(x.textContent.trim()));return d.length>0})()" $timeoutSec 200)
}
function Obs-Generation([string]$tag) {
    # One observation per generation. The result block, banners, plan summary and
    # cancel note come from the captured terminal render (they can be gone from the
    # live DOM by now); revision and dirty come from the TopBar, which survives
    # navigation. Nothing here reads the timeline: the One Tap screen has no
    # Timeline mounted, and a clip count there would come back as zero.
    $cap = Read-Result-Capture
    $o = [ordered]@{}
    if ($cap) {
        $o['line'] = Redact-Text ([string]$cap.line)
        $o['state'] = [string]$cap.state
        $o['kind'] = [string]$cap.kind
        $o['banners'] = (ConvertTo-Json -Compress -InputObject @($cap.banners | ForEach-Object { Redact-Text ([string]$_) }))
        $o['store_banners'] = (ConvertTo-Json -Compress -InputObject @($cap.storeBanners | ForEach-Object { Redact-Text ([string]$_) }))
        if ($cap.regen) {
            $rg = [ordered]@{ headline = (Redact-Text ([string]$cap.regen.headline)); lines = @($cap.regen.lines | ForEach-Object { Redact-Text ([string]$_) }) }
            $o['regen'] = (ConvertTo-Json -Compress -Depth 4 -InputObject $rg)
        } else { $o['regen'] = '' }
        $o['summary'] = Redact-Text ([string]$cap.summary)
        $o['note'] = Redact-Text ([string]$cap.note)
        $o['navigated_to_studio'] = [bool]$cap.navigated
        $o['source'] = 'captured-render'
    } else {
        $o['line'] = Job-Line
        $o['state'] = Job-State
        $o['kind'] = ''
        $o['banners'] = Redact-Text (Dom $jsBanners)
        $o['store_banners'] = Redact-Text (Dom $jsStoreBanners)
        $o['regen'] = Redact-Text (Dom $jsRegen)
        $o['summary'] = Redact-Text (Dom $jsOneTapSummary)
        $o['note'] = Redact-Text (Dom $jsCancelNote)
        $o['navigated_to_studio'] = $false
        $o['source'] = 'live-dom'
    }
    $o['rev'] = Get-Rev
    $o['dirty'] = Get-Dirty
    $sc = Summary-Clips $o
    if ($sc) { $o['summary_clips'] = $sc['clips'] } else { $o['summary_clips'] = -1 }
    Say ('  ' + $tag + ' observed (' + $o['source'] + '): ' + $o['line'] + ' | kind=' + $o['kind'] + ' | summary=' + $o['summary'] + ' | rev=' + $o['rev'])
    if ($o['regen']) { Say ('  ' + $tag + ' result view: ' + $o['regen']) }
    if ($o['banners'] -and $o['banners'] -ne '[]') { Say ('  ' + $tag + ' banners: ' + $o['banners']) }
    if ($o['note']) { Say ('  ' + $tag + ' note: ' + $o['note']) }
    $script:obs[$tag] = $o
    return $o
}
function Regen-Parts($view) {
    # Anchor, achieved, target and the removed/added counts, read out of the
    # rendered result block only (never from a page-wide innerText scan).
    $r = @{ anchor = -1; achieved = -1; target = -1; removed = -1; added = -1; tone = ''; headline = '' }
    if (-not $view) { return $r }
    $obj = $null
    try { $obj = ConvertFrom-Json $view.regen } catch { return $r }
    $r['headline'] = [string]$obj.headline
    if ($obj.headline -match 'already matches') { $r['tone'] = 'noop' }
    elseif ($obj.headline -match 'shorter than requested') { $r['tone'] = 'short' }
    elseif ($obj.headline -match 'was regenerated') { $r['tone'] = 'reached' }
    foreach ($line in $obj.lines) {
        if ($line -match 'Kept unchanged: (\d+) frames') { $r['anchor'] = [int64]$matches[1] }
        if ($line -match '(\d+) tail clips? removed, (\d+) clips? added') { $r['removed'] = [int64]$matches[1]; $r['added'] = [int64]$matches[2] }
        if ($line -match 'Timeline length: (\d+) frames') { $r['achieved'] = [int64]$matches[1] }
        if ($line -match 'of the (\d+) frames') { $r['target'] = [int64]$matches[1] }
    }
    return $r
}
function Shortfall-Kind($view) {
    # Which shortage the product actually reported, from the result block.
    # 'clip-limit' = BatchLimit, 'footage' = InsufficientCandidates,
    # 'pinned-tail' = PinnedTail. These are three different planner outcomes and
    # the run must never trade one for another.
    if (-not $view) { return '' }
    $obj = $null
    try { $obj = ConvertFrom-Json $view.regen } catch { return '' }
    $h = [string]$obj.headline
    if ($h -match 'reached its per-run clip limit') { return 'clip-limit' }
    if ($h -match 'not enough usable footage') { return 'footage' }
    if ($h -match 'a pinned range ends the available room') { return 'pinned-tail' }
    if ($h -match 'short because') { return 'unknown' }
    return ''
}
function Summary-Clips($view) {
    if ($view -and $view['summary'] -match '^(\d+) clips, (\d+) of (\d+) frames') {
        return @{ clips = [int64]$matches[1]; achieved = [int64]$matches[2]; target = [int64]$matches[3] }
    }
    return $null
}
function Error-Code([string]$json) {
    # The failed-job banner renders exactly "code: message".
    if (-not $json) { return '' }
    try {
        foreach ($b in (ConvertFrom-Json $json)) {
            if ($b -match '^([a-z_]+):') { return $matches[1] }
        }
    } catch {}
    return ''
}
function Banner-Has-Code([string]$json, [string]$code) {
    # Also matches the applied-but-unsaved sentence, which carries the code in
    # parentheses instead of a leading "code:" prefix.
    if (-not $json) { return $false }
    try {
        foreach ($b in (ConvertFrom-Json $json)) {
            if ([string]$b -match ('(^|[(\s:])' + [regex]::Escape($code) + '([):,.\s]|$)')) { return $true }
        }
    } catch {}
    return $false
}
function Tail-Count {
    $fp = Clip-Fingerprint
    if ($null -eq $fp) { return -1 }
    return (Clip-Rows $fp).Count
}
function Pin-Ranges([string]$json) {
    # Only pins the panel can label as an exact frame range (a known grid);
    # a flick-labelled pin is not silently read as frames.
    $out = @()
    if (-not $json) { return ,$out }
    try {
        foreach ($p in (ConvertFrom-Json $json)) {
            if ([string]$p -match '^frames (\d+)-(\d+)$') { $out += ,@([int64]$matches[1], [int64]$matches[2]) }
        }
    } catch { Say ('  pin list parse failed: ' + $_) }
    return ,$out
}
function Pin-Labels { return (Dom $jsPins) }
function Wait-Saved([int]$timeoutSec) {
    return (DomWait "(()=>{const s=document.querySelector('.TopBar-status');if(!s)return false;const t=s.textContent;return /saved/.test(t)&&!/unsaved/.test(t)&&!/Working/.test(t)})()" $timeoutSec)
}
function Top-Action-Disabled([string]$name) {
    # $null when the control is absent, otherwise its real disabled flag. Read
    # from the control itself, so a disabled Undo is proven by its state and not
    # by a message someone might have printed.
    $json = Dom $jsTopActions
    if (-not $json) { return $null }
    try {
        foreach ($b in (ConvertFrom-Json $json)) {
            if (([string]$b.name).Trim() -eq $name) { return [bool]$b.disabled }
        }
    } catch {}
    return $null
}
function Press-Clip([int]$index) {
    return (Dom ("(()=>{const c=document.querySelectorAll('.TimelineClip')[" + $index + "];if(!c)return 'missing';c.click();return 'clicked'})()"))
}
function Clip-Locked([int]$index) {
    return ((Dom ("(()=>{const c=document.querySelectorAll('.TimelineClip')[" + $index + "];return !!(c&&c.querySelector('.TimelineClip-lock'))})()")) -eq $true)
}
function Protect-Selected([int]$index) {
    if ((Press-Clip $index) -ne 'clicked') { Fail ('clip ' + $index + ' not selectable'); return $false }
    if (-not (DomWait ("(()=>{const b=[...document.querySelectorAll('.Studio-bottom .Button')].find(x=>x.textContent.replace(/^[^A-Za-z]+/,'').trim()==='Protect');return !!b&&!b.disabled})()") 20)) {
        Fail 'the Protect control is not offered for the selected clip'
        return $false
    }
    if ((DomArgs $jsStudioClick @{ TEXT = 'Protect' }) -ne 'clicked') { Fail 'Protect could not be pressed'; return $false }
    if (-not (DomWait ("(()=>{const c=document.querySelectorAll('.TimelineClip')[" + $index + "];return !!(c&&c.querySelector('.TimelineClip-lock'))})()") 25)) {
        Fail 'the protected clip shows no lock after the host state returned'
        return $false
    }
    return $true
}
function Unprotect-Selected([int]$index) {
    if ((Press-Clip $index) -ne 'clicked') { Fail ('clip ' + $index + ' not selectable'); return $false }
    if (-not (DomWait ("(()=>{const b=[...document.querySelectorAll('.Studio-bottom .Button')].find(x=>x.textContent.replace(/^[^A-Za-z]+/,'').trim()==='Unprotect');return !!b&&!b.disabled})()") 20)) {
        Fail 'the Unprotect control is not offered for the selected clip'
        return $false
    }
    if ((DomArgs $jsStudioClick @{ TEXT = 'Unprotect' }) -ne 'clicked') { Fail 'Unprotect could not be pressed'; return $false }
    if (-not (DomWait ("(()=>{const c=document.querySelectorAll('.TimelineClip')[" + $index + "];return !!(c&&!c.querySelector('.TimelineClip-lock'))})()") 25)) {
        Fail 'the lock is still shown after Unprotect'
        return $false
    }
    return $true
}
function Pin-Selected-Clip([int]$index, [int]$expectCount) {
    if ((Press-Clip $index) -ne 'clicked') { Fail ('clip ' + $index + ' not selectable'); return $false }
    if (-not (DomWait "(()=>{const b=[...document.querySelectorAll('.Studio-bottom .Button')].find(x=>x.textContent.replace(/^[^A-Za-z]+/,'').trim()==='Pin clip range');return !!b&&!b.disabled})()" 20)) {
        Fail 'the whole-clip pin control is not offered for the selected clip'
        return $false
    }
    if ((DomArgs $jsStudioClick @{ TEXT = 'Pin clip range' }) -ne 'clicked') { Fail 'Pin clip range could not be pressed'; return $false }
    # Waiting for "any pin" would already be satisfied when pins exist, so the wait
    # is for THIS pin: the list has to reach the expected count.
    if (-not (Wait-For-Pin-Count $expectCount 30)) {
        Fail ('the pinned ranges list did not reach ' + $expectCount + ' entries')
        return $false
    }
    return $true
}
function Set-Pin-Frame-Range([int64]$from, [int64]$to) {
    # The two frame inputs are React controlled and carry no type attribute, so
    # the value must go through the native input setter plus an input event, and
    # the run must read it back before trusting the Pin frames button.
    $a = DomArgs $jsInputSet @{ SEL = '.Studio-bottom input.StatusMono'; IDX = 0; VAL = [string]$from }
    $b = DomArgs $jsInputSet @{ SEL = '.Studio-bottom input.StatusMono'; IDX = 1; VAL = [string]$to }
    Say ('  pin frame inputs set to ' + $from + ' and ' + $to + ' (readback ' + $a + '/' + $b + ')')
    if ($a -ne [string]$from -or $b -ne [string]$to) { Fail 'the pin frame inputs did not keep the typed range'; return $false }
    if (-not (DomWait "(()=>{const b=[...document.querySelectorAll('.Studio-bottom .Button')].find(x=>x.textContent.replace(/^[^A-Za-z]+/,'').trim()==='Pin frames');return !!b&&!b.disabled})()" 20)) {
        Say ('  frame inputs now: ' + (DomArgs $jsInputState @{ SEL = '.Studio-bottom input.StatusMono' }))
        Fail 'the Pin frames button stayed disabled for the typed range'
        return $false
    }
    if ((DomArgs $jsStudioClick @{ TEXT = 'Pin frames' }) -ne 'clicked') { Fail 'Pin frames could not be pressed'; return $false }
    return $true
}
function Import-Source($imp) {
    # One file through the real native Open dialog of the Import screen, then that
    # job's own terminal state. The screen stays mounted between picks (the product
    # shows one job at a time and adopts the state when it reports Done), so the
    # media bin is verified once, on leaving. The proof is scoped to the Import
    # screen's own job element and requires the job id to grow, which is what makes
    # it about THIS import rather than a line already on screen - and it never scans
    # document.body.innerText, where hidden explainers live forever.
    $beforeLine = Dom $jsImportJob
    $beforeId = 0
    if ($beforeLine -match '^Import Job (\d+)') { $beforeId = [int]$matches[1] }
    if (-not (Uia-Invoke $script:appEl 'Choose Files')) { Fail 'Choose Files unreachable'; return $false }
    if (-not (Pick-File $imp.path 'open')) { Fail ('import dialog failed for ' + $imp.key); return $false }
    $ok = $false
    $deadline = (Get-Date).AddSeconds($ImportTimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Test-Run-Budget 'Import-Source')) { return $false }
        $line = Dom $jsImportJob
        if ($line -match '^(Import Job \d+) - (\w+)') {
            # Only the id and the state are kept. The rendered line is product text
            # this harness does not control, and a media file name in a log would be
            # an owner path in a file that gets shared.
            $norm = $matches[1] + ' - ' + $matches[2]
            $script:obs['import_job_' + $imp.key] = $norm
            if ($matches[2] -eq 'Done' -and [int]($line -replace '^Import Job (\d+).*$', '$1') -gt $beforeId) { $ok = $true; break }
            if ($matches[2] -eq 'Failed' -or $matches[2] -eq 'Cancelled') { break }
        }
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'import wait'; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not (Assert $ok ('import job for ' + $imp.key + ' reached Done with a higher job id'))) {
        Say ('  import screen now: ' + (Dom $jsImportJob))
        return $false
    }
    return $true
}
function Leave-Import([int]$expectMediaCount) {
    if (-not (Uia-Invoke $script:appEl 'Done')) { Fail 'Import Done unreachable'; return $false }
    if (-not (DomWait $jsStudio 15)) { Fail 'Studio unreachable after the imports'; return $false }
    return (Assert (DomWait ("document.querySelectorAll('.MediaItem').length===" + $expectMediaCount) 40) ('the media bin adopted every import (' + $expectMediaCount + ' items)'))
}
function Enter-Import-After-Cycle {
    # Home is the only route to the Import screen, and Home is only reachable while
    # no project is open. Reaching Import with a live project therefore means
    # closing it, going Home, opening Import, and reopening the saved file from
    # there: exactly what a user does, because the Import screen owns no project.
    if (-not (Goto-Studio)) { return $false }
    if (-not (Assert (Wait-Saved 40) 'saved before the import cycle')) { return $false }
    if (-not (Uia-Invoke $script:appEl 'Close')) { Fail 'Close unreachable for the import cycle'; return $false }
    if (-not (DomWait "(()=>{const s=document.querySelector('.TopBar-status');return !!s&&/No project open/.test(s.textContent)})()" 20)) {
        Fail 'the project did not close for the import cycle'
        return $false
    }
    if (-not (Uia-Invoke $script:appEl 'Home')) { Fail 'Home unreachable after closing'; return $false }
    if (-not (Uia-Invoke $script:appEl 'Import Footage')) { Fail 'Import Footage unreachable'; return $false }
    if (-not (Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 15) 'Import screen visible after the cycle')) { return $false }
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fail 'Open unreachable for the import cycle'; return $false }
    if (-not (Pick-File $projectJson 'open')) { Fail 'the Open dialog failed for the import cycle'; return $false }
    return (Assert (Wait-Project-Settled 40) 'the saved project reopened from the Import screen and reached a committed state')
}
function Import-Fresh-Source($imp, [int]$expectMediaCount) {
    if (-not (Enter-Import-After-Cycle)) { return $false }
    if (-not (Import-Source $imp)) { return $false }
    return (Leave-Import $expectMediaCount)
}

function Append-Whole-Clip([int]$expectCount) {
    # The A0-proven manual append: pick a media in the bin, wait for the Source
    # Monitor to show its whole-clip marks, then dispatch the real window keydown
    # the app listens for. Each press is one revision and one autosave, and
    # unlike a generated plan it is not capped, which is how a tail can be grown
    # past MAX_BATCH_COMMANDS through legitimate UI at all.
    if ((DomArgs $jsClickMedia @{ IDX = 0 }) -ne 'clicked') { Fail 'no media item to select for the append'; return $false }
    if (-not (DomWait $jsMonitorReady 20)) { Fail 'the Source Monitor did not become ready'; return $false }
    [void](Dom $jsAppendKey)
    return (Assert (DomWait ("(()=>document.querySelectorAll('.TimelineClip').length>=" + $expectCount + ")()") 25) ('the append grew the timeline to ' + $expectCount + ' clips'))
}
function Ripple-Delete-Selected-Clip([int]$index, [int]$expectCount) {
    # Shift+Delete on the selected clip: the ripple path keeps V1 magnetic, so the
    # timeline stays contiguous and a later regeneration is still planning against
    # a valid state instead of a gap. The keystroke is only sent once the selection
    # is visible, because the handler ignores it with no clip selected.
    if ((Press-Clip $index) -ne 'clicked') { Fail ('clip ' + $index + ' not selectable for the delete'); return $false }
    if (-not (DomWait ("(()=>{const c=document.querySelectorAll('.TimelineClip')[" + $index + "];return !!(c&&c.classList.contains('selected'))})()") 20)) {
        Fail ('the delete found no selection on clip ' + $index)
        return $false
    }
    [void](Dom $jsRippleDeleteKey)
    return (Assert (DomWait ("(()=>document.querySelectorAll('.TimelineClip').length<=" + $expectCount + ")()") 25) ('the ripple delete left ' + $expectCount + ' clips'))
}
function Grow-To-Clip-Count([int]$target) {
    # Bounded: the ladder only ever walks up by one clip per real append.
    $guard = 0
    $n = Tail-Count
    while ($n -lt $target -and $guard -lt 80) {
        if (-not (Test-Run-Budget 'Grow-To-Clip-Count')) { return $false }
        $guard++
        if (-not (Append-Whole-Clip ($n + 1))) { return $false }
        $n = Tail-Count
    }
    return ($n -ge $target)
}
function Format-ToolArgs([string[]]$toolArgs) {
    # Start-Process joins an argument array with single spaces and does not quote
    # elements containing spaces, which would split a footage path in two. Owner
    # source paths really do contain spaces, so quoting happens here explicitly.
    return @($toolArgs | ForEach-Object {
        if ($_ -match '^$') { '""' }
        elseif ($_ -match '[ "]') { '"' + ($_ -replace '"', '\"') + '"' }
        else { $_ }
    })
}
function Wait-For-Fingerprint([string]$expected, [int]$timeoutSec) {
    # Polls the real clip list until it equals the captured fingerprint, so a
    # post-edit assertion never races the host round trip.
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if ((Clip-Fingerprint) -eq $expected) { return $true }
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'clip list wait'; return $false }
        Start-Sleep -Milliseconds 400
    }
    return $false
}
function Wait-For-Pin-Count([int]$count, [int]$timeoutSec) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if ((Pin-Ranges (Pin-Labels)).Count -eq $count) { return $true }
        if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'pin list wait'; return $false }
        Start-Sleep -Milliseconds 400
    }
    return $false
}

function Plan-Diff($preRows, $postRows) {
    # The primary arithmetic of every applied row, derived from the real clip list
    # before and after: the length of the identical leading run, how many clips were
    # removed behind it and how many were added. It needs no product-only number,
    # so it survives the auto-navigation that unmounts the One Tap result block.
    $r = @{ ok = $false; prefix = -1; removed = -1; added = -1; pre = -1; post = -1 }
    if ($null -eq $preRows -or $null -eq $postRows) { return $r }
    $pre = @($preRows).Count
    $post = @($postRows).Count
    $r['pre'] = $pre
    $r['post'] = $post
    $p = 0
    while ($p -lt $pre -and $p -lt $post -and $preRows[$p][0] -eq $postRows[$p][0]) { $p++ }
    $r['prefix'] = $p
    $r['removed'] = $pre - $p
    $r['added'] = $post - $p
    $r['ok'] = $true
    return $r
}
function Classify-Shortfall([int]$tailClips, [int]$added, [int64]$budgetFrames, [int64]$capFrames) {
    # Which limit actually bound, from counts alone (no result-block sentence):
    #   max_adds = 50 - tail                       (regen.rs:280)
    #   budgetClips = floor(budget / clip cap)     (select(), lib.rs:344-397)
    #   added == max_adds and below budget  -> the per-run clip limit bound
    #   added == budgetClips and below max  -> the target was reached
    #   added below both                    -> the footage ran out
    # Anything else is reported as unknown rather than guessed.
    $maxAdds = 50 - $tailClips
    $budgetClips = -1
    if ($capFrames -gt 0 -and $budgetFrames -ge 0) { $budgetClips = Div-Floor $budgetFrames $capFrames }
    $r = @{ kind = 'unknown'; maxAdds = $maxAdds; budgetClips = $budgetClips }
    if ($added -le 0) { $r['kind'] = 'none'; return $r }
    if ($added -eq $maxAdds -and ($budgetClips -lt 0 -or $added -lt $budgetClips)) { $r['kind'] = 'clip-limit'; return $r }
    if ($budgetClips -ge 0 -and $added -eq $budgetClips -and $added -lt $maxAdds) { $r['kind'] = 'reached'; return $r }
    if ($added -lt $maxAdds -and ($budgetClips -lt 0 -or $added -lt $budgetClips)) { $r['kind'] = 'footage'; return $r }
    return $r
}
function Assert-Idle-Before-Cycle([string]$row) {
    # project_open cancels every job (main.rs), so staging while a job is in flight
    # would silently cancel it and leave the next baseline describing a state this
    # run never accounted for. 'Working...' is the store's own busy marker.
    $st = Status-Text
    $busy = ($st -match 'Working')
    $script:obs['stage_busy_' + $row] = [bool]$busy
    if ($busy) {
        Fail ($row + ': the app was still busy, and reopening the project would cancel that job')
        return $false
    }
    return $true
}
function Settle-On-Studio([string]$row) {
    # After a terminal state the app is either still on the One Tap screen (no-op,
    # refusal, cancellation, applied-but-unsaved) or already on Studio (an applied
    # and refreshed result auto-navigates). Either way the row's proof is read from
    # Studio, so get there and say which route was taken.
    if ((Dom $jsStudio) -eq $true) {
        $script:obs[$row + '_studio_route'] = 'auto-navigated'
        return $true
    }
    if (-not (Goto-Studio)) {
        $script:obs[$row + '_studio_route'] = 'unreachable'
        return $false
    }
    $script:obs[$row + '_studio_route'] = 'navigated-by-harness'
    return $true
}
function Corroborate-Shortfall($obs, [string]$expectedKind, [string]$row) {
    # The result block is corroborating, never primary: an applied and refreshed
    # result auto-navigates to Studio and unmounts it, so the capture may hold
    # nothing. What it does hold was really rendered. A captured sentence that
    # disagrees with the count-derived classification is a failure, because one of
    # the two readings is wrong; a missing capture is recorded, not invented.
    $p = Regen-Parts $obs
    $kind = Shortfall-Kind $obs
    if (-not $obs['regen']) {
        $script:obs[$row + '_panel_corroboration'] = 'unavailable (the applied result navigated to Studio before the block could be read back)'
        Say ('  ' + $row + ': no result block was captured, so the shortfall reason is proven from counts alone')
        return
    }
    $script:obs[$row + '_panel_corroboration'] = ('tone=' + $p['tone'] + ' reason=' + $kind + ' headline=' + $p['headline'])
    [void](Assert ($p['tone'] -eq 'short') ($row + ': the captured result reports a shortfall'))
    [void](Assert ($kind -eq $expectedKind) ($row + ': the captured reason (' + $kind + ') agrees with the count-derived classification (' + $expectedKind + ')'))
}
function Corroborate-Anchor($obs, [int64]$anchorEndFrames, [string]$row) {
    $p = Regen-Parts $obs
    if (-not $obs['regen']) {
        $script:obs[$row + '_panel_corroboration'] = 'unavailable (the applied result navigated to Studio before the block could be read back)'
        Say ('  ' + $row + ': no result block was captured, so the frozen prefix is proven from the clip list and the pin label alone')
        return
    }
    $script:obs[$row + '_panel_corroboration'] = ('kept_frames=' + $p['anchor'] + ' headline=' + $p['headline'])
    [void](Assert ($p['anchor'] -eq $anchorEndFrames) ($row + ': the captured kept-prefix frame count (' + $p['anchor'] + ') equals the pinned clip end frame ' + $anchorEndFrames))
}
function Assert-Session-Usable([string]$row, $obs) {
    # stale_revision is what the host answers when an edit carries a revision from
    # a view that no longer matches the open session (aero-api check_revision). It
    # is a rejection, not a product defect - but it does mean this row acted on a
    # stale view, so its intended effect and revision claims cannot be made. The
    # row is BLOCKed with the reason and the run re-settles on the real project.
    # It is never counted as a pass and never becomes its own expected row.
    foreach ($code in @('stale_revision', 'no_project', 'media_changed')) {
        if (Banner-Has-Code $obs['banners'] $code) {
            $script:obs[$row + '_session_rejection'] = $code
            $script:rowInvalidated = $true
            Blocked $row ('the host rejected the action with ' + $code + ', so the row acted on a stale view and its effect and revision claims cannot be established')
            return $false
        }
        if (Banner-Has-Code $obs['store_banners'] $code) {
            $script:obs[$row + '_session_rejection'] = $code
            $script:rowInvalidated = $true
            Blocked $row ('a store-level banner reported ' + $code + ', so the row acted on a stale view and its effect and revision claims cannot be established')
            return $false
        }
    }
    return $true
}
function Wait-Project-Settled([int]$timeoutSec) {
    # Wait for the COMMITTED post-open state, not for busy to clear: busy is one
    # shared flag and can go false while an Open is still in flight, which would
    # let the harness read or edit a UI that is still showing the previous project.
    # The status line is session-derived, so path plus revision plus a save state
    # is the effect that proves the reopen landed.
    return (DomWait "(()=>{const s=document.querySelector('.TopBar-status');if(!s)return false;const t=s.textContent;return /project\.json/.test(t)&&/rev \d+/.test(t)&&(/unsaved changes/.test(t)||(/saved/.test(t)&&!/Working/.test(t)))})()" $timeoutSec 200)
}

# --- Main flow -------------------------------------------------------------
$script:g6PinIndex = -1
$script:g6PinEnd = -1
# Length of the frozen prefix the pin rows actually established: g6 freezes through
# the pinned clip, g6b one clip further (a pin freezes every clip it touches). g9
# asserts the longer one when g6b ran, so it never claims less than it has.
$script:frozenPrefix = -1
function Shrink-To-Initial-Tail {
    # Bring the timeline back to the small, unanchored shape the later rows need.
    # A tail of exactly MAX_BATCH_COMMANDS clips is a dead end for the UI: with no
    # anchor, max_adds is 0, so every target is refused. The only legitimate way
    # out is to anchor the first clip and ask for a target whose frame count equals
    # that anchor exactly - three seconds at the project rate is precisely one
    # Highlight clip (the style cap is floor(3*num/den) frames) - which makes the
    # budget zero and replaces the whole tail with nothing. Every step is a real
    # click, and every count is read on Studio, where the Timeline is mounted.
    if (-not (Goto-Studio)) { return $false }
    $n = Tail-Count
    Say ('  tail reset requested at ' + $n + ' clips')
    if ($n -eq 50) {
        if (-not (Protect-Selected 0)) { Say '  the truncate could not anchor the first clip'; return $false }
        $b = Stage-Generation 'tail-reset'
        if ($null -eq $b) { return $false }
        if (-not (Submit-Staged-Generation $b 'Highlight' 3 'tail-reset')) { Say '  the anchored truncate could not be submitted'; return $false }
        $t = Wait-JobTerminal $GenerationTimeoutSec
        $o = Obs-Generation 'reset-truncate'
        if ($script:groupRow) { [void](Assert-Session-Usable $script:groupRow $o) }
        if ($t -ne 'Done') { Say ('  the anchored truncate ended as ' + $t + ' (' + (Error-Code $o['banners']) + ')'); return $false }
        if (-not (Settle-On-Studio 'reset-truncate')) { return $false }
        if (-not (Assert ((Tail-Count) -eq 1) 'the anchored truncate left exactly the one protected clip')) { return $false }
        if (-not (Unprotect-Selected 0)) { return $false }
        $n = Tail-Count
    }
    if ($n -ge 6 -and $n -le 25) {
        Say ('  tail is already ' + $n + ' clips, no regeneration needed')
        return $true
    }
    $b2 = Stage-Generation 'tail-regrow'
    if ($null -eq $b2) { return $false }
    if (-not (Submit-Staged-Generation $b2 'Highlight' $InitialTargetSeconds 'tail-regrow')) { return $false }
    $t = Wait-JobTerminal $GenerationTimeoutSec
    $o = Obs-Generation 'reset-regrow'
    if ($script:groupRow) { [void](Assert-Session-Usable $script:groupRow $o) }
    if ($t -ne 'Done') { Say ('  the regrow ended as ' + $t + ' (' + (Error-Code $o['banners']) + ')'); return $false }
    if (-not (Settle-On-Studio 'reset-regrow')) { return $false }
    $n = Tail-Count
    Say ('  tail regrown to ' + $n + ' clips')
    return ($n -ge 6)
}
function Test-Cap-Control([int]$tailClips, [int64]$budgetFrames, [int64]$capFrames) {
    # The control that makes the refusals attributable. At one clip below the cap a
    # regeneration is legal: max_adds is 1, so the whole tail is replaced by a
    # single clip. If this succeeds and the very next clip count refuses the same
    # submit, the count is the only thing that changed - which is the attribution
    # a generic regen_failed code cannot give on its own (seven or more planner and
    # host causes collapse into that one code, jobs.rs:922-934).
    $b = Stage-Generation 'g7d-control'
    if ($null -eq $b) { return $false }
    if (-not (Submit-Staged-Generation $b 'Highlight' $InitialTargetSeconds 'g7d-control')) { Fail 'the cap control could not be submitted'; return $false }
    $t = Wait-JobTerminal $GenerationTimeoutSec
    $o = Obs-Generation 'g7d-control'
    [void](Assert-Session-Usable 'g7d-batchlimit-refusal' $o)
    [void](Assert ($t -eq 'Done') ('the control at ' + $tailClips + ' clips succeeds instead of being refused (' + $t + ')'))
    if (-not (Settle-On-Studio 'g7d-control')) { return $false }
    $post = Clip-Rows (Clip-Fingerprint)
    $d = Plan-Diff (Clip-Rows $b['fp']) $post
    [void](Assert $d.ok 'the control timeline was readable before and after')
    [void](Assert ($d.removed -eq $tailClips) ('the control replaced the whole ' + $tailClips + ' clip tail (removed ' + $d.removed + ')'))
    [void](Assert ($d.added -eq 1) ('the control added exactly max_adds = 1 clip (added ' + $d.added + ')'))
    [void](Assert ($d.post -eq 1) ('the control left one clip on the timeline (' + $d.post + ')'))
    [void](Assert ((Get-Rev) -eq ($b['rev'] + 1)) 'the control advanced the revision by exactly one')
    $cl = Classify-Shortfall $tailClips $d.added $budgetFrames $capFrames
    $script:obs['g7d_control_classification'] = $cl['kind']
    [void](Assert ($cl['kind'] -eq 'clip-limit') ('the control shortfall is the clip limit by count (max_adds ' + $cl['maxAdds'] + ', budget clips ' + $cl['budgetClips'] + ')'))
    return ($t -eq 'Done' -and $d.added -eq 1)
}
function Test-Attestation([string]$attPath, [string]$expectedHead, [string]$expectedScriptSha) {
    # Validates a tree attestation JSON file against expected pins.
    # Returns '' (empty string) on success, non-empty error message on failure.
    if (-not $attPath) { return 'no attestation path provided' }
    if (-not (Test-Path -LiteralPath $attPath -PathType Leaf)) { return 'attestation file does not exist' }
    try {
        $att = Get-Content -LiteralPath $attPath -Raw | ConvertFrom-Json
    } catch {
        return ('attestation is not valid JSON: ' + $_.Exception.Message)
    }
    # Check required fields
    if (-not $att.head) { return 'attestation missing head field' }
    if (-not $att.script_sha256) { return 'attestation missing script_sha256 field' }
    if ($null -eq $att.git_exit) { return 'attestation missing git_exit field' }
    if ($null -eq $att.porcelain_empty) { return 'attestation missing porcelain_empty field' }
    if (-not $att.porcelain_digest) { return 'attestation missing porcelain_digest field' }
    if (-not $att.issued_utc) { return 'attestation missing issued_utc field' }
    # Validate head matches
    if ($att.head -cne $expectedHead) { return ('head mismatch: expected ' + $expectedHead + ', got ' + $att.head) }
    # Validate script SHA256 matches
    if ($att.script_sha256 -cne $expectedScriptSha) { return ('script_sha256 mismatch: expected ' + $expectedScriptSha + ', got ' + $att.script_sha256) }
    # Validate git exit code is 0
    if ($att.git_exit -ne 0) { return ('git exit code is ' + $att.git_exit + ', not 0') }
    # Validate porcelain_empty is true (clean tree)
    if (-not $att.porcelain_empty) { return 'porcelain_empty is false (dirty tree)' }
    # Validate porcelain_digest is the empty-tree SHA-256
    $emptySha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    if ($att.porcelain_digest -cne $emptySha) { return 'porcelain_digest is not the empty-tree digest' }
    # Check staleness (issued within last 24 hours)
    try {
        $issued = [DateTime]::Parse($att.issued_utc)
        $age = (Get-Date).ToUniversalTime() - $issued
        if ($age.TotalHours -gt 24) { return ('attestation is stale: ' + [int]$age.TotalHours + ' hours old') }
    } catch {
        return ('invalid issued_utc format: ' + $_.Exception.Message)
    }
    return ''
}
function Test-OverCap-Refusal([string]$label) {
    # One regeneration against a tail at or past MAX_BATCH_COMMANDS: the refusal must
    # be visible and must change nothing. This never claims WHICH cap branch fired:
    # regen.rs refuses a tail over 50 and a 50 clip tail with a budget in two
    # different places, and jobs.rs collapses both (plus TimelineNotContiguous,
    # AnchorOffFrameGrid, ClipIdInUse and every other Plan error) into the single
    # code regen_failed, so the UI cannot distinguish them and this run does not
    # pretend to. Attribution comes from Test-Cap-Control, not from the code.
    $b = Stage-Generation ('over-cap refusal ' + $label)
    if ($null -eq $b) { return $false }
    $revB = $b['rev']
    $stB = $b['file']
    $statusB = $b['status']
    $fpB = $b['fp']
    if (-not (Submit-Staged-Generation $b 'Highlight' $InitialTargetSeconds 'g7d-batchlimit-refusal')) { return $false }
    $t = Wait-JobTerminal $GenerationTimeoutSec
    $o = Obs-Generation ('g7d-' + ($label -replace '[^A-Za-z0-9]', '-'))
    [void](Assert-Session-Usable 'g7d-batchlimit-refusal' $o)
    [void](Assert ($t -eq 'Failed') ($label + ': an over-cap regeneration fails'))
    [void](Assert (Banner-Has-Code $o['banners'] 'regen_failed') ($label + ': the visible code is regen_failed'))
    [void](Assert (-not (Banner-Has-Code $o['banners'] 'regen_no_candidates')) ($label + ': the refusal is not a candidate shortage'))
    [void](Assert ($o['banners'] -match 'the timeline is unchanged') ($label + ': the message says the timeline is unchanged'))
    [void](Assert ($o['regen'] -eq '') ($label + ': a refused plan shows no completion view'))
    [void](Assert ((Get-Rev) -eq $revB) ($label + ': the revision is unchanged'))
    [void](Assert ((Status-Text) -eq $statusB) ($label + ': the undo and redo flags are unchanged'))
    $stA = File-State $projectJson
    [void](Assert ($stA.sha256 -eq $stB.sha256 -and $stA.mtime -eq $stB.mtime) ($label + ': the project file is byte-identical and was not rewritten'))
    [void](Assert (Wait-Saved 30) ($label + ': the app reports a clean saved state after the refusal'))
    if (-not (Settle-On-Studio ('g7d-' + $label))) { Fail ($label + ': Studio unreachable after the refusal') }
    [void](Assert ((Clip-Fingerprint) -eq $fpB) ($label + ': every clip is unchanged'))
    [void](Acknowledge-Result)
    return ($t -eq 'Failed' -and [bool](Banner-Has-Code $o['banners'] 'regen_failed'))
}
function Main-Flow {
    Start-Run-Budget $MaxRunMinutes
    Say ("native-ui-b-regeneration start " + (Get-Date) + " port=" + $CdpPort + " budget=" + $MaxRunMinutes + "min")
    $head = Get-RepoHead
    $script:obs['repo_head'] = $head
    $script:obs['run_root'] = $RunRoot
    $script:obs['cdp_port'] = $CdpPort
    # Attribution recorded at launch, before anything can change: which bytes ran,
    # from which head, in a clean worktree or not. Without this a ledger cannot be
    # tied to a commit.
    # Attribution comes from the values Validate-Pins actually verified. It is never
    # recomputed here with a fail-open read: a git that cannot run must not produce
    # an empty stdout that reads as "clean".
    $script:obs['script_sha256'] = $script:pinScriptSha
    $script:obs['script_blob'] = $script:pinBlob
    $script:obs['worktree_clean'] = $script:pinWorktreeClean
    $script:obs['head_source'] = $script:pinTreeVerifiedBy
    if (-not $script:pinTreeVerifiedBy) {
        $script:obs['script_sha256'] = Invoke-ExpectedProbe { (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant() } 'script-hash-selfcheck'
        $script:obs['worktree_clean'] = $null
    }
    Say ("repo head: " + $head)
    Say ("run root: " + $RunRoot)
    Say ('  script sha256: ' + $script:obs['script_sha256'] + ' blob: ' + $script:obs['script_blob'] + ' worktree_clean: ' + $script:obs['worktree_clean'])
    [void](Note-Row-Errors 'phase:attribution')
    if ($SourcePath.Count -lt 2) { Fatal 'at least two -SourcePath files are required (regeneration needs a real plan)' }
    if (-not (Test-PortFree $CdpPort)) {
        # The port is held by somebody else. Nothing is launched and nothing is
        # stopped: the sweep in the cleanup only ever touches this run's own tree.
        Fatal ("CDP port " + $CdpPort + " is already in use; pass a unique -CdpPort")
    }

    # Rate prerequisite, settled before anything launches. The planner lattice needs
    # the project rate to equal the footage rate: a drop-frame source in an
    # integer-rate project needs lattice steps above the analyzer's 8 s ceiling, so
    # every candidate dies and each row would measure the fixture instead of the
    # product. Sources are probed read-only (name, size and path are never logged)
    # and the project is created at the rate they agree on.
    Stage 'gate source rates'
    [void](Note-Row-Errors 'phase:rate-probe')
    $ffprobe = ''
    $ffprobe = Invoke-ExpectedProbe { (Get-Command ffprobe.exe -ErrorAction SilentlyContinue).Source } 'ffprobe-lookup'
    if (-not $ffprobe) { $ffprobe = Invoke-ExpectedProbe { (Get-Command ffprobe -ErrorAction SilentlyContinue).Source } 'ffprobe-lookup' }
    $common = ''
    $disagree = $false
    if ($ffprobe) {
        foreach ($sp in $SourcePath) {
            if (-not (Test-Path -LiteralPath $sp -PathType Leaf)) { Fatal 'a -SourcePath entry is missing or is not a file' }
            $of = Join-Path $RunRoot 'ffprobe-rate.txt'
            $ef = Join-Path $RunRoot 'ffprobe-rate.err.txt'
            $p = $null
            try {
                $p = Start-Process -FilePath $ffprobe -NoNewWindow -PassThru `
                    -ArgumentList (Format-ToolArgs @('-v','error','-select_streams','v:0','-show_entries','stream=r_frame_rate','-of','default=nw=1:nk=1',$sp)) `
                    -RedirectStandardOutput $of -RedirectStandardError $ef
                if (-not $p.WaitForExit(60000)) { try { [void]$p.Kill() } catch {} }
            } catch { Say ('  ffprobe could not run: ' + $_.Exception.GetType().Name) }
            $r = ''
            if (Test-Path -LiteralPath $of) { $r = ([string](Get-Content -LiteralPath $of -Raw)).Trim() }
            Remove-Item -LiteralPath $of -Force -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $ef -Force -ErrorAction SilentlyContinue
            try { $p.Dispose() } catch {}
            if ($r -notmatch '^\d+/\d+$') { Say '  a source reported no exact frame rate'; $disagree = $true; break }
            if ($common -eq '') { $common = $r }
            elseif ($r -ne $common) { $disagree = $true }
        }
        $script:obs['source_rate_probe'] = 'probed'
        $script:obs['source_rates_agree'] = (-not [bool]$disagree)
    } else {
        Say '  ffprobe not found: the rate prerequisite is enforced from the media bin after import instead'
        $script:obs['source_rate_probe'] = 'unavailable'
    }
    $rate = $SequenceRate
    if (-not $rate) {
        if (-not $ffprobe) { Fatal 'no -SequenceRate and no ffprobe to derive one from the sources' }
        if ($disagree -or -not $common) { Fatal 'the -SourcePath files do not share one frame rate; supply matched footage or pass -SequenceRate explicitly' }
        $rate = $common
        Say ("  project rate derived from the sources: " + $rate)
    }
    if (-not (Test-Supported-Rate $rate)) { Fatal 'the sequence rate is not one the modal offers, so no exact frame grid exists' }
    $capHi = Style-Cap-Frames 'Highlight' $rate
    $capCin = Style-Cap-Frames 'Cinematic' $rate
    if ($ffprobe -and -not $disagree -and $common -and ($common -ne $rate)) {
        # An explicit rate that contradicts the footage cannot plan at all, so
        # nothing is launched and no row is clicked through.
        Say ('  the requested rate ' + $rate + ' disagrees with the sources at ' + $common + ' (lattice step ' + (Lattice-Step $common $rate) + ' source frames, zero candidates: ' + [bool](Zero-Candidates $common $rate) + ')')
        $script:obs['rate_mismatch_requested'] = $rate
        $script:obs['rate_mismatch_sources'] = $common
        Blocked 'fixture-rate-prerequisite' ('the requested -SequenceRate ' + $rate + ' is not the rate the sources carry (' + $common + '), so the planner lattice would kill every candidate')
        Block-Remaining ('fixture rate prerequisite failed before launch: ' + $rate + ' requested against ' + $common + ' footage')
        return
    }
    $script:obs['sequence_rate'] = $rate
    $script:obs['sequence_rate_frame_flicks'] = Frame-Flicks $rate
    $script:obs['highlight_cap_frames'] = $capHi
    $script:obs['cinematic_cap_frames'] = $capCin

    if (-not (Validate-Pins)) { Fatal 'pins invalidated immediately before launch/build' }

    $exe = $ExePath
    if ($exe) {
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal 'supplied -ExePath not found' }
        if ((Split-Path -Leaf $ExePath) -notmatch '^aerodirector(\.exe)?$') { Fatal 'supplied -ExePath is not aerodirector.exe' }
        $script:obs['exe'] = 'supplied'
        $script:obs['exe_provenance'] = 'supplied-and-pinned'
        $script:obs['exe_sha256'] = $script:pinExeSha
        $script:obs['exe_provenance_complete'] = ([bool]$script:pinExeSha -and ($script:pinExeSha -ceq $ExpectedExeSha256.ToLowerInvariant()))
    } else {
        if (-not $TargetDir) { $TargetDir = Join-Path $repo 'target-windows' }
        $exe = Join-Path $TargetDir 'debug\aerodirector.exe'
        $ui = Join-Path $repo 'apps\desktop\ui'
        $env:Path = "$env:USERPROFILE\.cargo\bin;$env:APPDATA\npm;$env:Path"
        if (-not (Test-Path (Join-Path $ui 'node_modules'))) {
            Say 'pnpm install (frozen lockfile)'
            if ((Invoke-Cmd ('cd /d ' + $ui + ' && pnpm.cmd install --frozen-lockfile') (Join-Path $RunRoot 'pnpm-install.log') $BuildTimeoutSec) -ne 0) { Fatal 'pnpm install failed or timed out' }
        }
        $script:obs['exe_provenance'] = 'built-by-this-run'
        $script:obs['build_started_utc'] = (Get-Date).ToUniversalTime().ToString('s') + 'Z'
        $script:obs['build_head'] = $script:pinHead
        $script:obs['build_script_blob'] = $script:pinBlob
        $script:obs['build_worktree_clean'] = $script:pinWorktreeClean
        Say 'pnpm build (tsc typecheck + vite build)'
        if ((Invoke-Cmd ('cd /d ' + $ui + ' && pnpm.cmd build') (Join-Path $RunRoot 'pnpm-build.log') $BuildTimeoutSec) -ne 0) { Fatal 'pnpm build failed or timed out' }
        Say 'cargo build -p aerodirector --features tauri/custom-protocol --locked'
        $env:CARGO_TARGET_DIR = $TargetDir
        if ((Invoke-Cmd ('cd /d ' + $repo + ' && cargo build -p aerodirector --features tauri/custom-protocol --locked') (Join-Path $RunRoot 'cargo-build.log') $BuildTimeoutSec) -ne 0) { Fatal 'cargo build failed or timed out (another cargo may hold the target-dir lock)' }
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { Fatal 'the built exe is missing' }
        $script:obs['exe'] = 'built'
        $script:obs['target_dir'] = $TargetDir
        # Bind the produced binary to this run's build of the verified checkout:
        # the build finished here, the logs are hashed here, and the executable is
        # hashed here. This is not a reproducible-build claim - it is the chain that
        # lets a ledger name which binary ran against which validated source.
        $script:obs['build_finished_utc'] = (Get-Date).ToUniversalTime().ToString('s') + 'Z'
        foreach ($lg in @('pnpm-install.log', 'pnpm-build.log', 'cargo-build.log')) {
            $lp = Join-Path $RunRoot $lg
            if (Test-Path -LiteralPath $lp) {
                $script:obs['build_log_' + $lg] = (Invoke-ExpectedProbe { (Get-FileHash -LiteralPath $lp -Algorithm SHA256).Hash.ToLowerInvariant() } ('build-log-' + $lg))
            }
        }
        $script:obs['exe_sha256'] = (Invoke-ExpectedProbe { (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() } 'built-exe-hash')
        $script:obs['exe_provenance_complete'] = ([bool]$script:obs['exe_sha256'] -and
            [bool]$script:obs['build_started_utc'] -and [bool]$script:obs['build_finished_utc'] -and
            ($script:obs['build_head'] -eq $ExpectedHead) -and ($script:pinWorktreeClean -eq $true))
    }

    [void](Note-Row-Errors 'phase:build')
    Say 'launching app with runtime-only WebView2 debug port'
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = ('--remote-debugging-port=' + $CdpPort)
    $script:appOutFile = Join-Path $RunRoot 'app-stdout.log'
    $script:appErrFile = Join-Path $RunRoot 'app-stderr.log'
    $script:appLaunchTime = Get-Date
    $script:appProc = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $script:appOutFile -RedirectStandardError $script:appErrFile
    $script:obs['app_pid'] = $script:appProc.Id
    $script:appQueryHandle = [Ad.Win]::OpenProcess(0x1000, $false, [uint32]$script:appProc.Id)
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
    Register-OwnedTree
    Start-Sleep -Seconds 3
    $script:appEl = [System.Windows.Automation.AutomationElement]::FromHandle($script:appHandle)
    [void](Assert ($script:appEl.Current.ClassName -eq 'Tauri Window') 'app window class is Tauri Window')
    [void](Assert ($script:appEl.Current.Name -match '^AeroDirector') 'app window title is AeroDirector')
    [void](Uia-ByName $script:appEl 'New Project')
    Start-Sleep -Seconds 2
    [void](Assert ((Uia-ByName $script:appEl 'New Project') -ne $null) 'UIA sees the webview button tree')
    [void](Note-Row-Errors 'phase:launch-and-cdp')

    $targets = $null
    for ($i = 0; $i -lt 20 -and -not $targets; $i++) {
        Start-Sleep -Milliseconds 500
        # Discovery retries until the webview listens, so a refused connection here
        # is the expected answer of this probe and is consumed at this call site.
        $targets = Invoke-ExpectedProbe {
            @(((Invoke-WebRequest ('http://127.0.0.1:' + $CdpPort + '/json') -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json) | Where-Object { $_.type -eq 'page' })
        } 'cdp-target-discovery'
        if ($null -eq $targets) { $targets = @() }
    }
    if (-not $targets) { Fatal 'WebView2 CDP page target not reachable' }
    $script:ws = New-Object System.Net.WebSockets.ClientWebSocket
    # Bounded connect: a webview that accepts TCP but stalls the WebSocket upgrade
    # must produce a named failure, not a hung run.
    $connCts = New-Object System.Threading.CancellationTokenSource(20000)
    try {
        $connTask = $script:ws.ConnectAsync([Uri]$targets[0].webSocketDebuggerUrl, $connCts.Token)
        if (-not $connTask.Wait(25000)) { $script:cdpDead = $true; Fatal 'CDP websocket connect timed out' }
    } catch {
        $script:cdpDead = $true
        Fatal ('CDP websocket connect failed: ' + $_.Exception.GetType().Name)
    } finally { $connCts.Dispose() }
    [void](Assert ($script:ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) 'CDP websocket open')
    [void](Eval 'true')
    [void](Assert (DomWait "(()=>!!document.querySelector('.ModeChip--native'))()" 15) 'NATIVE mode chip present')

    # Source guard: read-only use, identity kept in memory only. No path, size,
    # name or hash of owner footage is ever written to a log or summary.
    $imports = @()
    $idx = 0
    foreach ($sp in $SourcePath) {
        $idx++
        if (-not (Test-Path -LiteralPath $sp -PathType Leaf)) { Fatal ('source-' + $idx + ' is missing or is not a file') }
        $it = Get-Item -LiteralPath $sp
        $script:sourceGuard += @{ path = $sp; len = $it.Length; mtime = $it.LastWriteTimeUtc.Ticks }
        $imports += @{ key = ('source-' + $idx); path = $sp }
    }
    $script:obs['source_count'] = $imports.Count
    [void](Note-Row-Errors 'phase:source-guard')

    # --- Fixture: project at the footage rate, two imports, one plan ----------
    # The whole fixture phase - New Project, Save As, the imports, the rate gate and
    # the initial plan - sits inside ONE ledger row. An error record raised anywhere
    # in it is judged when that row closes instead of being cleared by the next
    # Begin-Group, so a silently deleted prerequisite assertion fails this row and
    # blocks the run rather than letting later rows pass on an unproven fixture.
    if ($script:aborted) {
        Say '  fixture phase skipped: the run was already aborted'
    } else {
    [void](Note-Row-Errors 'phase:pre-fixture')
    Begin-Group 'fixture-rate-prerequisite'
    Stage 'fixture new-project'
    if (-not (Uia-Invoke $script:appEl 'New Project')) { Fatal 'cannot open New Project modal' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='New Project')" 10) 'New Project modal visible')
    $rateSet = DomArgs $jsSelectSet @{ SCOPE = '.Modal'; VAL = $rate }
    [void](Assert ($rateSet -eq $rate) ('the modal select carries ' + $rate + ' (readback ' + $rateSet + ')'))
    if (-not (Uia-Invoke $script:appEl 'Create')) { Fatal 'cannot create project' }
    [void](Assert (DomWait $jsStudio 20) 'Studio screen after Create')
    [void](Assert ((Get-Rev) -eq 0 -and (Get-Dirty)) 'fresh project is unsaved at rev 0')

    Stage 'fixture save-as'
    if (-not (Uia-Invoke $script:appEl 'Save As')) { Fatal 'Save As unreachable' }
    if (-not (Pick-File $projectJson 'save')) { Fatal 'Save As dialog flow failed' }
    [void](Assert (Wait-Saved 30) 'the project is saved to the run root through the native Save dialog')
    [void](Assert ((Status-Text) -match 'project\.json') 'the status line names this run''s disposable project file')
    $s0 = File-State $projectJson
    [void](Assert ($s0 -and $s0.sha256.Length -eq 64) 'disposable project.json exists with a readable hash')

    Stage 'fixture import'
    if (-not (Uia-Invoke $script:appEl 'Close')) { Fatal 'Close unreachable' }
    [void](Assert (DomWait "(()=>{const s=document.querySelector('.TopBar-status');return !!s&&/No project open/.test(s.textContent)})()" 15) 'project closed')
    if (-not (Goto-Home)) { Fatal 'Home unreachable after closing' }
    if (-not (Uia-Invoke $script:appEl 'Import Footage')) { Fatal 'Import Footage unreachable' }
    [void](Assert (DomWait "[...document.querySelectorAll('h2')].some(h=>h.textContent.trim()==='Import Media')" 15) 'Import screen visible')
    # The Import screen owns no project of its own: a real user reopens the saved
    # project from there, which is also what makes each import autosave into this
    # run's disposable file instead of an untitled one. Both picks then happen on
    # this one screen, as they do for a user adding a second clip.
    if (-not (Uia-Invoke $script:appEl 'Open')) { Fatal 'Open unreachable' }
    if (-not (Pick-File $projectJson 'open')) { Fatal 'Open dialog flow failed' }
    [void](Assert (DomWait "(()=>{const s=document.querySelector('.TopBar-status');return !!s&&/project\.json/.test(s.textContent)})()" 25) 'saved project reopened through the native Open dialog')
    $imported = 0
    foreach ($imp in @($imports[0], $imports[1])) {
        $imported++
        if (-not (Import-Source $imp)) { Fatal ('fixture import failed for ' + $imp.key) }
    }
    if (-not (Leave-Import $imported)) { Fatal 'the media bin did not adopt the fixture imports' }
    [void](Assert (Wait-Saved 30) 'the fixture is saved after the imports')
    $script:obs['sources_imported'] = $imported

    # Rate prerequisite gate, from what the product itself reports per media.
    $meta = @()
    try { $meta = @(ConvertFrom-Json (Dom $jsMediaMeta)) } catch {}
    $mr = [regex]::Match($rate, '^(\d+)/(\d+)$')
    $seqNum = [int64]$mr.Groups[1].Value
    $seqDen = [int64]$mr.Groups[2].Value
    $allMatch = ($meta.Count -eq $imported)
    $latticeBad = $false
    $steps = @()
    foreach ($mm in $meta) {
        if (-not $mm) { $allMatch = $false; $steps += -1; continue }
        $srcRate = ([string]$mm.num + '/' + [string]$mm.den)
        # The step that matters is this media's own rate against the project rate:
        # a matched pair is 1, and anything above 8 s of source kills its candidates.
        $steps += (Lattice-Step $srcRate $rate)
        if ([int64]$mm.num * $seqDen -ne [int64]$mm.den * $seqNum) {
            $allMatch = $false
            if ([bool](Zero-Candidates $srcRate $rate)) { $latticeBad = $true }
        }
    }
    $script:obs['media_rate_matched'] = [bool]$allMatch
    $script:obs['media_lattice_steps'] = $steps
    $script:obs['media_zero_candidate'] = [bool]$latticeBad
    if ($allMatch) {
        [void](Assert $true 'every media rate equals the project sequence rate (matched regime)')
        [void](Assert ((Frame-Flicks $rate) -gt 0) 'the project rate has an exact integer frame grid')
    } else {
        Blocked 'fixture-rate-prerequisite' ('the media bin does not report the project rate ' + $rate + ' for every imported media (lattice kills every candidate: ' + [bool]$latticeBad + '); groups 6-10 on this fixture would measure the fixture, not the product')
        Block-Remaining ('the matched-rate prerequisite failed: ' + $rate + ' project against footage at another rate')
    }

    if (-not $script:aborted) {
        Stage 'fixture initial plan'
        $b0 = Stage-Generation 'g0-initial-plan'
        if ($null -eq $b0) {
            Block-Remaining 'the initial plan could not be staged on a saved, reopened project'
        } else {
            Say ('  expected clip count at ' + $InitialTargetSeconds + ' s Highlight: ' + (Expected-Clip-Count 'Highlight' $InitialTargetSeconds $rate))
            if (-not (Submit-Staged-Generation $b0 'Highlight' $InitialTargetSeconds 'fixture-rate-prerequisite')) {
                Block-Remaining 'the initial One Tap could not be submitted, so no row has a timeline to regenerate'
            } else {
                $term0 = Wait-JobTerminal $GenerationTimeoutSec
                $obs0 = Obs-Generation 'g0-initial-plan'
                $code0 = Error-Code $obs0['banners']
                # Any terminal state other than an applied Done leaves the later rows
                # with no plan, an unknown timeline, or a job still in flight that the
                # next staging cycle would cancel. They are all prerequisite failures,
                # not rows to click through.
                if ($term0 -ne 'Done') {
                    Blocked 'fixture-rate-prerequisite' ('the initial One Tap ended as ' + $term0 + ($(if ($code0) { ' with code ' + $code0 } else { ' with no error code' })))
                    Block-Remaining ('the initial plan never reached an applied terminal state (observed ' + $term0 + ')')
                } elseif ($code0) {
                    Blocked 'fixture-rate-prerequisite' ('the initial One Tap reported ' + $code0 + ', so no regeneration row can run on this fixture')
                    Block-Remaining ('the initial plan failed with ' + $code0)
                } elseif (-not (Settle-On-Studio 'g0-initial-plan')) {
                    Block-Remaining 'Studio was unreachable after the initial plan, so no timeline could be read'
                } else {
                    [void](Assert ($term0 -eq 'Done') ('the initial One Tap reached a terminal applied state (observed ' + $term0 + ')'))
                    $n0 = Tail-Count
                    $script:obs['initial_plan_clips'] = $n0
                    if ($n0 -le 0) {
                        Blocked 'fixture-rate-prerequisite' ('the initial plan left ' + $n0 + ' clips on the timeline, so there is nothing to regenerate')
                        Block-Remaining 'the initial plan produced no clips'
                    } else {
                        [void](Assert ((Get-Rev) -eq ($b0['rev'] + 1)) 'the initial plan is exactly one revision')
                        [void](Assert (Wait-Saved 40) 'the initial plan autosaved into the disposable project file')
                        $sAfter = File-State $projectJson
                        [void](Assert ($sAfter.sha256 -ne $b0['file'].sha256) 'the autosaved file differs from the pre-plan file')
                        [void](Acknowledge-Result)
                    }
                }
            }
        }
    }
    End-Group
    }

    if (-not $script:aborted) {
        # --- Group 7a: an identical regeneration is a no-op -------------------
        # A no-op reports Done with changed:false, which skips the refresh, so the
        # app does NOT auto-navigate and the result block stays observable.
        Begin-Group 'g7a-noop'
        $bA = Stage-Generation 'g7a-noop'
        if ($null -eq $bA) {
            Blocked 'g7a-noop' 'the row could not be staged on a saved, reopened project with a fresh form'
        } elseif ($bA['rows'] -gt 25) {
            Blocked 'g7a-noop' ('the timeline holds ' + $bA['rows'] + ' clips; reproducing it needs n <= 50 - n, so 25 is the ceiling for a no-op')
        } elseif (-not (Submit-Staged-Generation $bA 'Highlight' $InitialTargetSeconds 'g7a-noop')) {
            Fail 'the no-op regeneration could not be submitted'
        } else {
            $t = Wait-JobTerminal $GenerationTimeoutSec
            $o = Obs-Generation 'g7a'
            [void](Assert-Session-Usable 'g7a-noop' $o)
            $p = Regen-Parts $o
            [void](Assert ($t -eq 'Done') 'the identical regeneration reaches Done')
            [void](Assert ($o['navigated_to_studio'] -eq $false) 'a no-op does not trigger the applied auto-navigation, because nothing was refreshed')
            [void](Assert ($p['tone'] -eq 'noop') 'the result says the tail already matches the plan')
            [void](Assert ((Get-Rev) -eq $bA['rev']) 'the no-op leaves the revision unchanged')
            [void](Assert (-not (Get-Dirty)) 'the no-op leaves the project clean (autosave skipped)')
            $stA = File-State $projectJson
            [void](Assert ($stA.sha256 -eq $bA['file'].sha256 -and $stA.mtime -eq $bA['file'].mtime) 'the no-op leaves the project file byte-identical')
            [void](Acknowledge-Result)
            if (-not (Settle-On-Studio 'g7a')) { Fail 'Studio unreachable after the no-op' }
            [void](Assert ((Clip-Fingerprint) -eq $bA['fp']) 'the no-op leaves every clip unchanged')
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 7b: shortage because the footage ran out -------------------
        Begin-Group 'g7b-shortage-footage'
        $bB = Stage-Generation 'g7b-shortage-footage'
        if ($null -eq $bB) {
            Blocked 'g7b-shortage-footage' 'the shortage run could not be staged on a saved, reopened project'
        } elseif (-not (Submit-Staged-Generation $bB 'Highlight' $ShortageTargetSeconds 'g7b-shortage-footage')) {
            Fail 'the shortage regeneration could not be submitted'
        } else {
            $t = Wait-JobTerminal $GenerationTimeoutSec
            $o = Obs-Generation 'g7b'
            [void](Assert-Session-Usable 'g7b-shortage-footage' $o)
            $budget = Frames-For-Seconds $ShortageTargetSeconds $rate
            if ($t -eq 'Failed') {
                $code = Error-Code $o['banners']
                if ($code -eq 'regen_no_candidates') {
                    Blocked 'g7b-shortage-footage' 'the candidate pool was empty, so no shortage plan exists on this fixture'
                } else {
                    Fail ('the shortage submit failed with ' + $code)
                }
            } else {
                [void](Assert ($t -eq 'Done') 'the shortage regeneration reaches an applied terminal state')
                if (-not (Settle-On-Studio 'g7b')) { Fail 'Studio unreachable after the shortage run' }
                [void](Assert (Wait-Saved 40) 'the shortage plan autosaved')
                $post = Clip-Rows (Clip-Fingerprint)
                $d = Plan-Diff (Clip-Rows $bB['fp']) $post
                $script:obs['g7b_clips_after'] = $d.post
                [void](Assert $d.ok 'the shortage timeline was readable before and after')
                [void](Assert ($d.removed -eq $bB['rows']) ('the whole unanchored tail was replaced (removed ' + $d.removed + ' of ' + $bB['rows'] + ')'))
                $cl = Classify-Shortfall $bB['rows'] $d.added $budget $capHi
                $script:obs['g7b_classification'] = $cl['kind']
                $script:obs['g7b_max_adds'] = $cl['maxAdds']
                $script:obs['g7b_budget_clips'] = $cl['budgetClips']
                $stA = File-State $projectJson
                [void](Assert ($stA.sha256 -ne $bB['file'].sha256) 'the shortage autosaved a new plan to the project file')
                [void](Assert ((Get-Rev) -eq ($bB['rev'] + 1)) 'the shortage advances the revision by exactly one')
                if ($cl['kind'] -eq 'footage') {
                    [void](Assert ($d.added -lt $cl['maxAdds']) ('the plan added ' + $d.added + ' clips, fewer than max_adds ' + $cl['maxAdds'] + ', so the footage ran out first'))
                    [void](Assert (($d.added * $capHi) -lt $budget) ('the planned ' + ($d.added * $capHi) + ' frames are below the ' + $budget + ' frame target'))
                    Corroborate-Shortfall $o $cl['kind'] 'g7b'
                } elseif ($cl['kind'] -eq 'clip-limit') {
                    Blocked 'g7b-shortage-footage' ('the pool filled max_adds (added ' + $d.added + ' of ' + $cl['maxAdds'] + ', tail now ' + $d.post + '), so this footage reports the per-run clip limit rather than a shortage of material; the planner rule is covered by crates/aero-planner/tests/regeneration.rs mixed_rates_land_exactly_and_undersupply_is_reported_not_padded')
                } else {
                    Blocked 'g7b-shortage-footage' ('the count-derived classification was ' + $cl['kind'] + ' (added ' + $d.added + ', max_adds ' + $cl['maxAdds'] + ', budget clips ' + $cl['budgetClips'] + '), which is not a footage shortage')
                }
            }
            [void](Acknowledge-Result)
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 7c: the per-run clip limit as a shortfall ------------------
        Begin-Group 'g7c-shortage-batchlimit'
        if (-not (Shrink-To-Initial-Tail)) {
            Blocked 'g7c-shortage-batchlimit' 'the tail could not be prepared for the clip-limit row'
        } else {
            if (-not (Goto-Studio)) { Fail 'Studio unreachable before the clip-limit rows' }
            $nNow = Tail-Count
            Say ('  tail is ' + $nNow + ' clips (' + (Batch-Row $nNow) + ') before the grow run')
            $bG = Stage-Generation 'g7c-grow'
            if ($null -eq $bG) {
                Blocked 'g7c-shortage-batchlimit' 'the grow run could not be staged on a saved, reopened project'
            } elseif (-not (Submit-Staged-Generation $bG 'Highlight' $GrowTargetSeconds 'g7c-shortage-batchlimit')) {
                Fail 'the grow run could not be submitted'
            } else {
                $tg = Wait-JobTerminal $GenerationTimeoutSec
                $og = Obs-Generation 'g7c-grow'
                [void](Assert-Session-Usable 'g7c-shortage-batchlimit' $og)
                [void](Assert ($tg -eq 'Done') ('the grow run reached an applied terminal state (' + $tg + ')'))
                if (-not (Settle-On-Studio 'g7c-grow')) { Fail 'Studio unreachable after the grow run' }
                $n = Tail-Count
                $script:obs['g7c_tail_clips'] = $n
                $script:obs['g7c_row'] = (Batch-Row $n)
                Say ('  tail after growing to ' + $GrowTargetSeconds + ' s: ' + $n + ' clips (expected about ' + (Expected-Clip-Count 'Highlight' $GrowTargetSeconds $rate) + ')')
                if ((Batch-Row $n) -ne 'batchlimit-shortfall') {
                    Blocked 'g7c-shortage-batchlimit' ('the tail holds ' + $n + ' clips, outside the 26..49 window the clip-limit shortfall needs: the candidate pool or the footage is shorter than ' + $GrowTargetSeconds + ' s of clips')
                } else {
                    $bS = Stage-Generation 'g7c-capped'
                    if ($null -eq $bS) {
                        Blocked 'g7c-shortage-batchlimit' 'the capped run could not be staged on a saved, reopened project'
                    } elseif (-not (Submit-Staged-Generation $bS 'Highlight' $BatchLimitTargetSeconds 'g7c-shortage-batchlimit')) {
                        Fail 'the clip-limit submit could not be sent'
                    } else {
                        $t = Wait-JobTerminal $GenerationTimeoutSec
                        $o = Obs-Generation 'g7c'
                        [void](Assert-Session-Usable 'g7c-shortage-batchlimit' $o)
                        [void](Assert ($t -eq 'Done') 'the capped regeneration reaches an applied terminal state')
                        if (-not (Settle-On-Studio 'g7c')) { Fail 'Studio unreachable after the clip-limit shortfall' }
                        [void](Assert (Wait-Saved 40) 'the capped plan autosaved')
                        $post = Clip-Rows (Clip-Fingerprint)
                        $d = Plan-Diff (Clip-Rows $bS['fp']) $post
                        $budget = Frames-For-Seconds $BatchLimitTargetSeconds $rate
                        $cl = Classify-Shortfall $n $d.added $budget $capHi
                        $script:obs['g7c_classification'] = $cl['kind']
                        $script:obs['g7c_max_adds'] = $cl['maxAdds']
                        $script:obs['g7c_budget_clips'] = $cl['budgetClips']
                        [void](Assert $d.ok 'the capped timeline was readable before and after')
                        [void](Assert ($d.removed -eq $n) ('the whole unanchored tail was replaced (removed ' + $d.removed + ')'))
                        if ($cl['kind'] -eq 'clip-limit') {
                            [void](Assert ($d.added -eq (50 - $n)) ('it added ' + $d.added + ' clips, which is max_adds = 50 - ' + $n))
                            [void](Assert ($d.post -eq $d.added) ('with no anchor the tail after the run is exactly the added clips (' + $d.post + ')'))
                            [void](Assert (($d.added * $capHi) -lt $budget) ('the planned ' + ($d.added * $capHi) + ' frames stay below the ' + $budget + ' frame target, so the run really fell short'))
                            [void](Assert ((Get-Rev) -eq ($bS['rev'] + 1)) 'the clip-limit shortfall advances the revision by one')
                            Corroborate-Shortfall $o $cl['kind'] 'g7c'
                        } elseif ($cl['kind'] -eq 'footage') {
                            Blocked 'g7c-shortage-batchlimit' ('the pool ran dry before max_adds (added ' + $d.added + ' of ' + $cl['maxAdds'] + '), so this footage reports a shortage of material instead of the clip limit')
                        } else {
                            Blocked 'g7c-shortage-batchlimit' ('the count-derived classification was ' + $cl['kind'] + ', so max_adds was not the binding limit')
                        }
                        [void](Acknowledge-Result)
                    }
                }
            }
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 7d: over-cap refusals, attributed by a 49-clip control -----
        Begin-Group 'g7d-batchlimit-refusal'
        if (-not (Goto-Studio)) {
            Fail 'Studio unreachable for the over-cap refusal row'
        } else {
            # Manual appends carry no batch cap, so the tail can be walked up to and
            # past MAX_BATCH_COMMANDS with real actions: no long fixture, no cache
            # manipulation and no write trap. The control at 49 is what makes the
            # refusals attributable to the count rather than to the generic code.
            $countBefore = Tail-Count
            $script:obs['g7d_count_before'] = $countBefore
            [void](Goto-Studio)
            if (-not (Grow-To-Clip-Count 49)) {
                Blocked 'g7d-batchlimit-refusal' ('the appends stopped at ' + (Tail-Count) + ' clips, short of the 49 clip control')
            } else {
                $budgetCtl = Frames-For-Seconds $InitialTargetSeconds $rate
                $okCtl = Test-Cap-Control 49 $budgetCtl $capHi
                $script:obs['g7d_control_passed'] = [bool]$okCtl
                [void](Goto-Studio)
                if (-not (Grow-To-Clip-Count 50)) {
                    Blocked 'g7d-batchlimit-refusal' ('the appends stopped at ' + (Tail-Count) + ' clips, short of the 50 clip cap')
                } else {
                    $ok50 = Test-OverCap-Refusal 'at 50 clips'
                    $script:obs['g7d_refused_at_50'] = [bool]$ok50
                    [void](Goto-Studio)
                    $ok51 = $false
                    if (-not (Grow-To-Clip-Count 51)) {
                        Blocked 'g7d-batchlimit-refusal' 'the tail could not be grown one clip past the cap, so the over-cap branch was not exercised'
                    } else {
                        $ok51 = Test-OverCap-Refusal 'at 51 clips'
                        $script:obs['g7d_refused_at_51'] = [bool]$ok51
                    }
                    [void](Goto-Studio)
                    # Walk back under the cap with real ripple deletes: at or over the
                    # cap every regeneration is refused, including a shrink.
                    $dn = Tail-Count
                    while ($dn -gt 40) {
                        if (-not (Ripple-Delete-Selected-Clip ($dn - 1) ($dn - 1))) { break }
                        $dn = Tail-Count
                    }
                    $script:obs['g7d_count_after_recovery'] = $dn
                    [void](Assert ($dn -lt 50) ('the recovery deletes brought the tail back under the cap (' + $dn + ' clips)'))
                    if (-not $okCtl) {
                        Blocked 'g7d-batchlimit-refusal' 'the 49 clip control did not succeed, so a refusal at 50 or 51 cannot be attributed to the clip count'
                    } elseif (-not ($ok50 -and $ok51)) {
                        Blocked 'g7d-batchlimit-refusal' ('the refusal was not observed at both counts (50 clips: ' + [bool]$ok50 + ', 51 clips: ' + [bool]$ok51 + ')')
                    } else {
                        Say '  which cap branch fired is not distinguishable from the UI: regen.rs refuses a tail over 50 and a 50 clip tail with a budget in separate branches, and jobs.rs maps both plus TimelineNotContiguous, AnchorOffFrameGrid, ClipIdInUse and every other Plan error onto the single code regen_failed'
                    }
                }
            }
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 7e: a target shorter than the anchors is refused -----------
        Begin-Group 'g7e-below-anchor'
        if (-not (Shrink-To-Initial-Tail)) {
            Blocked 'g7e-below-anchor' 'the tail could not be prepared for the below-anchor row'
        } else {
            if (-not (Goto-Studio)) { Fail 'Studio unreachable before the below-anchor row' }
            $rows = Tail-Count
            $last = $rows - 1
            [void](Assert ($last -ge 1) ('the timeline holds ' + $rows + ' clips to anchor'))
            if (-not (Protect-Selected $last)) {
                Blocked 'g7e-below-anchor' 'the last clip could not be protected, so there is no anchor to undershoot'
            } else {
                $bE = Stage-Generation 'g7e-below-anchor'
                if ($null -eq $bE) {
                    Blocked 'g7e-below-anchor' 'the below-anchor refusal could not be staged on a saved, reopened project'
                } elseif (-not (Submit-Staged-Generation $bE 'Highlight' 1 'g7e-below-anchor')) {
                    Fail 'the one second target could not be submitted'
                } else {
                    $t = Wait-JobTerminal $GenerationTimeoutSec
                    $o = Obs-Generation 'g7e'
                    [void](Assert-Session-Usable 'g7e-below-anchor' $o)
                    [void](Assert ($t -eq 'Failed') 'a target shorter than the anchors fails')
                    [void](Assert (Banner-Has-Code $o['banners'] 'regen_target_too_short') ('the terminal code is regen_target_too_short (banners ' + $o['banners'] + ')'))
                    [void](Assert ($o['regen'] -eq '') 'a refused target carries no completion view')
                    [void](Assert ((Get-Rev) -eq $bE['rev']) 'the refusal leaves the revision unchanged')
                    $stA = File-State $projectJson
                    [void](Assert ($stA.sha256 -eq $bE['file'].sha256 -and $stA.mtime -eq $bE['file'].mtime) 'the refusal leaves the project file byte-identical and unwritten')
                    [void](Acknowledge-Result)
                    if (-not (Settle-On-Studio 'g7e')) { Fail 'Studio unreachable after the refusal' }
                    [void](Assert ((Clip-Fingerprint) -eq $bE['fp']) 'the refusal leaves every clip unchanged')
                }
                if (-not (Goto-Studio)) { Fail 'Studio unreachable to release the anchor' }
                if (-not (Unprotect-Selected $last)) { Fail 'the anchor protection could not be removed through the UI' }
                [void](Assert (Wait-Saved 30) 'the released anchor is saved')
            }
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 6: a protected and pinned prefix survives regeneration -----
        Begin-Group 'g6-prefix-freeze'
        if (-not (Goto-Studio)) { Fail 'Studio unreachable for the prefix row' }
        $pre = Clip-Rows (Clip-Fingerprint)
        $script:obs['g6_clips_before'] = $pre.Count
        if ($pre.Count -lt 6) {
            Blocked 'g6-prefix-freeze' ('the timeline holds only ' + $pre.Count + ' clips; the prefix row needs a protected clip, a pinned clip, a clip after the pin and still a tail')
        } else {
            $idxProtect = 1
            $idxPin = 3
            $prefixLen = $idxPin + 1
            $script:g6PinIndex = $idxPin
            $okP = Protect-Selected $idxProtect
            $okN = $false
            if ($okP) { $okN = Pin-Selected-Clip $idxPin 1 }
            if (-not ($okP -and $okN)) {
                Blocked 'g6-prefix-freeze' 'the protected clip and the pinned clip could not both be created through the UI'
            } else {
                $pins = Pin-Labels
                $pr = Pin-Ranges $pins
                [void](Assert (@($pr).Count -eq 1) ('exactly one pin is listed with an exact frame range: ' + $pins))
                [void](Assert (Wait-Saved 30) 'the protection and the pin are saved')
                $anchorEnd = -1
                if (@($pr).Count -ge 1) { $anchorEnd = $pr[0][1] }
                $script:g6PinEnd = $anchorEnd
                $script:obs['g6_pin_ranges'] = $pins
                $script:obs['g6_anchor_end_frames'] = $anchorEnd
                $b6 = Stage-Generation 'g6-prefix-freeze'
                if ($null -eq $b6) {
                    Blocked 'g6-prefix-freeze' 'the prefix run could not be staged on the saved, reopened project'
                } elseif (-not (Submit-Staged-Generation $b6 'Cinematic' $PrefixTargetSeconds 'g6-prefix-freeze')) {
                    Fail 'the prefix regeneration could not be submitted'
                } else {
                    $t = Wait-JobTerminal $GenerationTimeoutSec
                    $o = Obs-Generation 'g6'
                    [void](Assert-Session-Usable 'g6-prefix-freeze' $o)
                    [void](Assert ($t -eq 'Done') 'the prefix regeneration reaches an applied terminal state')
                    if (-not (Settle-On-Studio 'g6')) { Fail 'Studio unreachable after the prefix run' }
                    [void](Assert (Wait-Saved 40) 'the prefix plan autosaved')
                    $postJson = Clip-Fingerprint
                    $post = Clip-Rows $postJson
                    $d = Plan-Diff (Clip-Rows $b6['fp']) $post
                    [void](Assert $d.ok 'the prefix timeline was readable before and after')
                    [void](Assert ($d.prefix -eq $prefixLen) ('the identical leading run is exactly ' + $d.prefix + ' clips, ending at the pinned clip ' + $idxPin))
                    [void](Assert (Prefix-Identical (Clip-Rows $b6['fp']) $post $prefixLen) ('the first ' + $prefixLen + ' clips are identical through regeneration'))
                    [void](Assert (Suffix-Changed (Clip-Rows $b6['fp']) $post $prefixLen) 'every clip after the frozen prefix differs by identity, media, length or lock')
                    [void](Assert ($d.removed -eq ($d.pre - $prefixLen)) ('removed ' + $d.removed + ' clips equals the counted tail ' + ($d.pre - $prefixLen)))
                    [void](Assert ($d.added -eq ($d.post - $prefixLen)) ('added ' + $d.added + ' clips equals the new tail ' + ($d.post - $prefixLen)))
                    [void](Assert ((Get-Rev) -eq ($b6['rev'] + 1)) 'the regeneration is exactly one revision')
                    $stA = File-State $projectJson
                    [void](Assert ($stA.sha256 -ne $b6['file'].sha256) 'the autosaved project file carries the new plan')
                    Corroborate-Anchor $o $anchorEnd 'g6'
                    # Reopen: the frozen prefix, the lock and the pin must survive,
                    # and the revision restarts at zero (main.rs
                    # command_reopen_preserves_timeline_and_revision).
                    if (-not (Uia-Invoke $script:appEl 'Close')) { Fail 'Close unreachable after the prefix run' }
                    [void](Assert (DomWait "(()=>{const s=document.querySelector('.TopBar-status');return !!s&&/No project open/.test(s.textContent)})()" 15) 'project closed after the prefix run')
                    if (-not (Uia-Invoke $script:appEl 'Open')) { Fail 'Open unreachable after the prefix run' }
                    if (-not (Pick-File $projectJson 'open')) { Fail 'reopen dialog failed after the prefix run' }
                    [void](Assert (Wait-Project-Settled 40) 'the reopened project reached a committed state before the prefix was read')
                    [void](Assert (DomWait $jsStudio 30) 'Studio is back after the reopen')
                    $re = Clip-Rows (Clip-Fingerprint)
                    [void](Assert (Prefix-Identical (Clip-Rows $b6['fp']) $re $prefixLen) 'the frozen prefix survives close and reopen')
                    [void](Assert ((Clip-Fingerprint) -eq $postJson) 'the whole applied plan survived close and reopen, clip for clip')
                    [void](Assert ((Pin-Labels) -eq $pins) ('the pinned range survives close and reopen with the same label: ' + (Pin-Labels)))
                    [void](Assert (Clip-Locked $idxProtect) 'the protected clip is still locked after the reopen')
                    [void](Assert ((Get-Rev) -eq 0) 'a reopened project restarts at rev 0 with no undo history')
                }
            }
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 6b: a pin that only touches a clip freezes the whole clip --
        Begin-Group 'g6b-partial-pin-freeze'
        if (-not (Goto-Studio)) { Fail 'Studio unreachable for the partial pin row' }
        $pr = Pin-Ranges (Pin-Labels)
        $pre3 = Clip-Rows (Clip-Fingerprint)
        if (@($pr).Count -lt 1 -or $pre3.Count -lt 6 -or $script:g6PinIndex -lt 0) {
            Blocked 'g6b-partial-pin-freeze' ('the row needs a frame-labelled pin and at least six clips (pins ' + @($pr).Count + ', clips ' + $pre3.Count + ')')
        } else {
            # Extend the whole-clip pin by a single frame. The typed range then
            # covers the next clip only partially, and the product claims a pinned
            # range freezes every clip it touches (pinModel PIN_PARTIAL_NOTE), so
            # the identical leading run must grow by exactly that one clip.
            $a = $pr[0][0]
            $b = $pr[0][1]
            $revB = Get-Rev
            if (-not (Set-Pin-Frame-Range $a ([int64]($b + 1)))) {
                Blocked 'g6b-partial-pin-freeze' 'the typed partial range could not be pinned through the frame inputs'
            } else {
                $pins2 = Pin-Labels
                $pr2 = Pin-Ranges $pins2
                $foundPartial = $false
                foreach ($q in $pr2) { if ($q[0] -eq $a -and $q[1] -eq ($b + 1)) { $foundPartial = $true } }
                [void](Assert (@($pr2).Count -eq 2) ('the partial pin is listed beside the whole-clip pin: ' + $pins2))
                [void](Assert $foundPartial ('the partial range frames ' + $a + '-' + ($b + 1) + ' is listed exactly'))
                [void](Assert ((Dom $jsPartialNote) -eq $true) 'the panel states a pinned range freezes every clip it touches')
                [void](Assert (DomWait "(()=>[...document.querySelectorAll('.Studio-bottom li')].some(li=>li.textContent.indexOf('overlaps another pin')>=0))()" 20) 'the overlapping pin is marked in the list')
                [void](Assert (Wait-Saved 30) 'the partial pin is saved')
                [void](Assert ((Get-Rev) -eq ($revB + 1)) 'creating the partial pin is exactly one revision')
                $b6b = Stage-Generation 'g6b-partial-pin-freeze'
                if ($null -eq $b6b) {
                    Blocked 'g6b-partial-pin-freeze' 'the partial-pin run could not be staged on the saved, reopened project'
                } elseif (-not (Submit-Staged-Generation $b6b 'Cinematic' $PartialTargetSeconds 'g6b-partial-pin-freeze')) {
                    Fail 'the partial-pin regeneration could not be submitted'
                } else {
                    $t = Wait-JobTerminal $GenerationTimeoutSec
                    $o = Obs-Generation 'g6b'
                    [void](Assert-Session-Usable 'g6b-partial-pin-freeze' $o)
                    [void](Assert ($t -eq 'Done') 'the partial-pin regeneration reaches an applied terminal state')
                    if (-not (Settle-On-Studio 'g6b')) { Fail 'Studio unreachable after the partial-pin run' }
                    [void](Assert (Wait-Saved 40) 'the partial-pin plan autosaved')
                    $post = Clip-Rows (Clip-Fingerprint)
                    $d = Plan-Diff (Clip-Rows $b6b['fp']) $post
                    $frozen = $script:g6PinIndex + 2
                    [void](Assert $d.ok 'the partial-pin timeline was readable before and after')
                    [void](Assert ($d.prefix -eq $frozen) ('the identical leading run grew to ' + $d.prefix + ' clips, one past the fully pinned clip, so the whole touched clip is frozen'))
                    $script:frozenPrefix = $frozen
                    [void](Assert ($post.Count -gt $frozen) 'a tail exists past the frozen prefix')
                    [void](Assert (Suffix-Changed (Clip-Rows $b6b['fp']) $post $frozen) 'the clips after the touched clip were replanned')
                    [void](Assert ((Get-Rev) -eq ($b6b['rev'] + 1)) 'the partial-pin regeneration is one revision on top of the reopened baseline')
                    [void](Assert ((Pin-Labels) -eq $pins2) 'both pins survived the regeneration unchanged')
                    [void](Acknowledge-Result)
                }
            }
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 9: applied but unsaved, then a real Save -------------------
        Begin-Group 'g9-applied-unsaved'
        if (-not (Goto-Studio)) { Fail 'Studio unreachable for the applied-unsaved row' }
        [void](Assert (Wait-Saved 40) 'a clean saved state before arming the trap')
        [void](Assert (Test-InsideRunRoot $projectJson) 'the trap target is inside this run root')
        $armed = Set-RunReadOnly $projectJson $true
        if (-not $armed) {
            Blocked 'g9-applied-unsaved' 'the write trap could not be armed on the owned project file'
        } else {
            $stPre = File-State $projectJson
            $fpPre = Clip-Rows (Clip-Fingerprint)
            try {
                # A different style from the previous row at the same target, so the
                # plan cannot be a no-op: a no-op never calls publish_applied and
                # would therefore never reach the autosave at all.
                $b9 = Stage-Generation 'g9-applied-unsaved'
                if ($null -eq $b9) {
                    Blocked 'g9-applied-unsaved' 'the trapped run could not be staged while the trap was armed'
                } elseif (-not (Submit-Staged-Generation $b9 'Highlight' $PartialTargetSeconds 'g9-applied-unsaved')) {
                    Blocked 'g9-applied-unsaved' 'the trapped regeneration could not be submitted'
                } else {
                    $t = Wait-JobTerminal $GenerationTimeoutSec
                    $o = Obs-Generation 'g9'
                    [void](Assert-Session-Usable 'g9-applied-unsaved' $o)
                    [void](Assert ($t -eq 'Failed') 'a failed autosave reports the job as Failed')
                    [void](Assert (Banner-Has-Code $o['banners'] 'autosave_failed') ('the terminal code is autosave_failed (banners ' + $o['banners'] + ')'))
                    [void](Assert ($o['banners'] -match 'applied to the timeline, but the project could not be saved') 'the applied-but-unsaved banner is rendered')
                    # That banner only renders for the applied_unsaved disposition,
                    # which oneTapModel derives from Failed plus an attached
                    # completion plus this exact code, so the completion being
                    # present is proven by the banner rather than asserted apart.
                    [void](Assert ((Get-Rev) -eq ($b9['rev'] + 1)) 'the plan still advanced the revision by exactly one')
                    [void](Assert (Get-Dirty) 'the status line reports unsaved changes')
                    $stNow = File-State $projectJson
                    [void](Assert ($stNow.sha256 -eq $stPre.sha256 -and $stNow.mtime -eq $stPre.mtime) 'the blocked save left the file byte-identical and unwritten')
                    [void](Assert ((Temp-Siblings $projectJson) -eq 0) 'the failed save removed its own temp file')
                    # Read while still on the One Tap screen: this disposition does
                    # not auto-navigate, and the refresh it triggered succeeded, so
                    # no Retry refresh affordance may exist.
                    [void](Assert ((Dom "(()=>[...document.querySelectorAll('.Home .Button')].some(b=>b.textContent.trim()==='Retry refresh'))()") -eq $false) 'no Retry refresh button rendered, because the refresh succeeded')
                    [void](Acknowledge-Result)
                    if (-not (Settle-On-Studio 'g9')) { Fail 'Studio unreachable after the trapped run' }
                    $post = Clip-Rows (Clip-Fingerprint)
                    $d = Plan-Diff $fpPre $post
                    [void](Assert $d.ok 'the trapped timeline was readable before and after')
                    [void](Assert (-not (Prefix-Identical $fpPre $post $d.pre)) 'the timeline is not the pre-trap timeline, so the plan really was applied')
                    $frozenNow = $script:frozenPrefix
                    if ($frozenNow -lt 0) { $frozenNow = $script:g6PinIndex }
                    if ($frozenNow -ge 0) {
                        [void](Assert (Prefix-Identical $fpPre $post $frozenNow) ('the frozen prefix of ' + $frozenNow + ' clips still survived the trapped run'))
                    } else {
                        Say '  no prefix baseline from the pin rows, so no prefix assertion is claimed here'
                    }
                    $script:obs['g9_applied_clips'] = $d.post
                }
            } finally {
                [void](Set-RunReadOnly $projectJson $false)
                [void](Assert (-not (Get-Item -LiteralPath $projectJson -Force).IsReadOnly) 'the trap is disarmed before anything else runs')
            }
            $expectRev = -1
            if ($b9) { $expectRev = [int]$b9['rev'] + 1 }
            if ($expectRev -ge 0 -and (Get-Rev) -eq $expectRev -and -not $script:groupBlocked) {
                if (-not (Goto-Studio)) { Fail 'Studio unreachable for the recovery Save' }
                if (-not (Uia-Invoke $script:appEl 'Save')) { Fail 'Save unreachable after disarming' }
                [void](Assert (Wait-Saved 40) 'the real Save clears the unsaved state')
                $stPost = File-State $projectJson
                [void](Assert ($stPost.sha256 -ne $stPre.sha256) 'the manual Save rewrote the project file')
                [void](Assert ((Temp-Siblings $projectJson) -eq 0) 'the successful save left no temp file either')
                $appliedFp = Clip-Fingerprint
                [void](Uia-Invoke $script:appEl 'Close')
                [void](Assert (DomWait "(()=>{const s=document.querySelector('.TopBar-status');return !!s&&/No project open/.test(s.textContent)})()" 15) 'project closed after the manual Save')
                if (-not (Uia-Invoke $script:appEl 'Open')) { Fail 'Open unreachable after the manual Save' }
                if (-not (Pick-File $projectJson 'open')) { Fail 'reopen failed after the manual Save' }
                [void](Assert (Wait-Project-Settled 40) 'the recovery reopen reached a committed state before the plan was read')
                [void](Assert (DomWait $jsStudio 30) 'Studio is back after the recovery reopen')
                # The applied plan itself must have persisted, not merely a
                # non-empty timeline: compare the fingerprints clip for clip.
                [void](Assert ((Clip-Fingerprint) -eq $appliedFp) 'the applied plan persisted through the manual Save and reopen, clip for clip')
                [void](Assert ((Get-Rev) -eq 0) 'the reopened project restarts its revision from the saved content')
                $script:obs['g9_recovery_saved'] = $true
            } else {
                Blocked 'g9-applied-unsaved' 'the revision never advanced while the trap was armed, so there was nothing applied to save'
                $script:obs['g9_recovery_saved'] = $false
            }
            [void](Acknowledge-Result)
        }
        End-Group
        if ($script:ledgerRows['g9-applied-unsaved']['state'] -eq 'PASS') {
            Blocked 'g9-retry-refresh' 'the Retry refresh button renders only when refreshFailed is set, which needs getState to fail; get_state cannot fail on open state (a job could not even start, since submit reads timeline_view first), the write trap cannot cause it, and the product has no user-facing manual Refresh at all. The row above ran the same refresh path successfully, so the banner, the button and a re-invocation after a failed refresh stay unproven and uncovered at every layer.'
        } else {
            Blocked 'g9-retry-refresh' 'the Retry refresh button renders only when refreshFailed is set, which needs getState to fail; get_state cannot fail on open state, the write trap cannot cause it, and the product has no user-facing manual Refresh at all. The applied-unsaved row did not pass in this run, so no refresh path was observed either: the banner, the button and a re-invocation stay unproven and uncovered at every layer.'
        }
    }

    if (-not $script:aborted) {
        # --- Group 10: undo and redo are single atomic steps ------------------
        Begin-Group 'g10a-undo-redo-generation'
        $b10 = Stage-Generation 'g10a-undo-redo-generation'
        if ($null -eq $b10) {
            Blocked 'g10a-undo-redo-generation' 'the generation could not be staged on a saved, reopened project'
        } elseif (-not (Submit-Staged-Generation $b10 'Highlight' $GrowTargetSeconds 'g10a-undo-redo-generation')) {
            Fail 'the undo-row generation could not be submitted'
        } else {
            $f0 = $b10['fp']
            $rev0 = $b10['rev']
            # The generation lock is NOT observable from this row and is not asserted.
            # Staging reopens the project, which restarts it at rev 0 with can_undo
            # and can_redo false, so Undo and Redo are already disabled by the
            # revision flags whatever generationBusy does: reading them here would
            # pass even with the lock removed. The flags are recorded as an
            # observation and the claim lives in its own gap row below.
            $sawRunning = Wait-JobRunning 120
            $script:obs['g10_saw_running'] = [bool]$sawRunning
            if ($sawRunning) {
                $script:obs['g10_inflight_undo_disabled_observed'] = Top-Action-Disabled 'Undo'
                $script:obs['g10_inflight_redo_disabled_observed'] = Top-Action-Disabled 'Redo'
                $script:obs['g10a_inflight_lock'] = 'observed but not distinguishable: can_undo and can_redo are false right after the reopen, so a disabled control proves nothing about generationBusy'
            } else {
                $script:obs['g10a_inflight_lock'] = 'not observed: no running state was visible on this cached-media regeneration'
            }
            Say '  in-flight Undo/Redo flags recorded as an observation only; the generation-lock claim is withdrawn to the g10a-inflight-lock gap row'
            $t = Wait-JobTerminal $GenerationTimeoutSec
            $o = Obs-Generation 'g10a'
            [void](Assert-Session-Usable 'g10a-undo-redo-generation' $o)
            [void](Assert ($t -eq 'Done') 'the generation reaches an applied terminal state')
            if (-not (Settle-On-Studio 'g10a')) { Fail 'Studio unreachable after the generation' }
            [void](Assert (Wait-Saved 40) 'the generation autosaved')
            $f1 = Clip-Fingerprint
            $rev1 = Get-Rev
            if ($null -eq $f1) {
                Blocked 'g10a-undo-redo-generation' 'the timeline could not be read after the generation, so no undo claim is made'
            } elseif ($f1 -eq $f0) {
                Blocked 'g10a-undo-redo-generation' 'the generation changed nothing, so there is no plan to undo'
            } else {
                [void](Assert ($rev1 -eq ($rev0 + 1)) 'the generation is exactly one revision')
                if (-not (Uia-Invoke $script:appEl 'Undo')) { Fail 'Undo unreachable' }
                [void](Assert (Wait-For-Fingerprint $f0 30) 'one Undo press reverts the whole plan at once')
                [void](Assert ((Get-Rev) -eq ($rev1 + 1)) 'Undo is a new revision, not a rewind of the counter')
                if (-not (Uia-Invoke $script:appEl 'Redo')) { Fail 'Redo unreachable' }
                [void](Assert (Wait-For-Fingerprint $f1 30) 'one Redo press restores the whole plan')
                [void](Assert ((Get-Rev) -eq ($rev1 + 2)) 'Redo is one revision too')
                [void](Assert (Wait-Saved 40) 'undo and redo autosave, so the steps persist to the file')
            }
        }
        End-Group
        Blocked 'g10a-inflight-lock' 'That Undo and Redo are disabled BY the generation lock is not observable through this UI. Every staged row reopens the project, which restarts it at rev 0 with can_undo and can_redo false, so both controls are already disabled by the revision flags and a read cannot distinguish generationBusy; and with a project open there is no route from Studio back to One Tap, so no undo history can exist between the reopen and the submit. No test at any layer covers the TopBar gate (busy || generationBusy || !can_undo), so this stays an uncovered rule rather than an asserted one.'

        Begin-Group 'g10b-undo-redo-protection'
        if (-not (Goto-Studio)) { Fail 'Studio unreachable for the protection undo' }
        if ((Tail-Count) -lt 4) {
            Blocked 'g10b-undo-redo-protection' 'the timeline holds too few clips to protect a middle one and undo it'
        } else {
            $revB = Get-Rev
            if (-not (Protect-Selected 2)) {
                Blocked 'g10b-undo-redo-protection' 'a clip could not be protected through the UI'
            } else {
                [void](Assert ((Get-Rev) -eq ($revB + 1)) 'protecting one clip is exactly one revision')
                if (-not (Uia-Invoke $script:appEl 'Undo')) { Fail 'Undo unreachable for the protection step' }
                [void](Assert (DomWait "(()=>{const c=document.querySelectorAll('.TimelineClip')[2];return !!(c&&!c.querySelector('.TimelineClip-lock'))})()" 30) 'one Undo removes the protection again')
                [void](Assert ((Get-Rev) -eq ($revB + 2)) 'the protection undo is its own revision')
                if (-not (Uia-Invoke $script:appEl 'Redo')) { Fail 'Redo unreachable for the protection step' }
                [void](Assert (DomWait "(()=>{const c=document.querySelectorAll('.TimelineClip')[2];return !!(c&&c.querySelector('.TimelineClip-lock'))})()" 30) 'one Redo restores the protection exactly')
                [void](Assert ((Get-Rev) -eq ($revB + 3)) 'undo and redo of the protection are separate revisions')
                [void](Assert (Wait-Saved 40) 'the protection steps are saved')
            }
        }
        End-Group

        Begin-Group 'g10c-undo-redo-pin'
        if (-not (Goto-Studio)) { Fail 'Studio unreachable for the pin undo' }
        $pinsB = (Pin-Ranges (Pin-Labels)).Count
        $listB = Pin-Labels
        [void](Assert ($pinsB -ge 1) ('the panel lists ' + $pinsB + ' pins before the pin undo row'))
        $revB = Get-Rev
        if (-not (Pin-Selected-Clip 0 ($pinsB + 1))) {
            Blocked 'g10c-undo-redo-pin' 'a second pin could not be created through the whole-clip control'
        } else {
            $pinsA = (Pin-Ranges (Pin-Labels)).Count
            $listA = Pin-Labels
            [void](Assert ($pinsA -eq ($pinsB + 1)) ('the whole-clip pin grew the list from ' + $pinsB + ' to ' + $pinsA))
            [void](Assert ((Get-Rev) -eq ($revB + 1)) 'creating one pin is exactly one revision')
            if (-not (Uia-Invoke $script:appEl 'Undo')) { Fail 'Undo unreachable for the pin step' }
            [void](Assert (Wait-For-Pin-Count $pinsB 30) 'one Undo removes the pin as a single step')
            [void](Assert ((Get-Rev) -eq ($revB + 2)) 'the pin undo is its own revision')
            if (-not (Uia-Invoke $script:appEl 'Redo')) { Fail 'Redo unreachable for the pin step' }
            [void](Assert (Wait-For-Pin-Count $pinsA 30) 'one Redo brings the pin back')
            [void](Assert ((Pin-Labels) -eq $listA) 'the restored pin list equals the list captured before the undo')
            [void](Assert ((Get-Rev) -eq ($revB + 3)) 'the pin redo is one revision too')
            [void](Assert (Wait-Saved 40) 'the pin steps are saved')
            $script:obs['g10c_pin_labels_before'] = $listB
        }
        End-Group
    }

    if (-not $script:aborted) {
        # --- Group 8: cancellation during a cold analysis ---------------------
        Begin-Group 'g8-cancel-analysis'
        $extra = @()
        if ($imports.Count -gt 2) { $extra = @($imports[2..($imports.Count - 1)]) }
        # Every attempt needs its own fresh import: an already-analyzed media has a
        # cached report, so its regeneration has no window to cancel and pressing
        # Cancel would only mutate the project for nothing.
        $maxAttempts = [Math]::Min($MaxCancelAttempts, $extra.Count)
        if ($maxAttempts -lt 1) { $maxAttempts = 1 }
        $script:obs['g8_extra_sources'] = $extra.Count
        $script:obs['g8_attempts_allowed'] = $maxAttempts
        $cancelled = $false
        $raceSeen = $false
        $attemptNo = 0
        $used = 2
        while (-not $cancelled -and $attemptNo -lt $maxAttempts) {
            $attemptNo++
            # A cached analysis report returns instantly, so the only reachable
            # cancel window is a media no report exists for yet: one fresh import
            # per attempt, each getting its own scoped cache directory. A Regenerate
            # re-analyzes every media through cached_report_with, so a fresh import
            # gives this Regenerate a real cold window (jobs.rs analyze_media).
            if ($used -ge $imports.Count) {
                Blocked 'g8-cancel-analysis' ('attempt ' + $attemptNo + ' has no unused source left, and every imported media already has a warm analysis report, so there is no window to cancel inside; nothing was submitted')
                break
            }
            $imp = $imports[$used]
            $used++
            if (-not (Import-Fresh-Source $imp $used)) {
                Say ('  cancel attempt ' + $attemptNo + ' could not import a fresh media, so it was abandoned before any submit')
                continue
            }
            $mediaCount = [int](Dom "(()=>document.querySelectorAll('.MediaItem').length)()")
            $threshold = Cancel-Percent-Threshold $mediaCount
            if ($threshold -lt 0) {
                Blocked 'g8-cancel-analysis' 'at least two media are needed before an analysis cancel window exists'
                break
            }
            $b8 = Stage-Generation ('g8-attempt-' + $attemptNo)
            if ($null -eq $b8) { Say ('  attempt ' + $attemptNo + ' could not be staged'); continue }
            $revPre = $b8['rev']
            $fpPre = $b8['fp']
            $stPre = $b8['file']
            if (-not (Submit-Staged-Generation $b8 'Cinematic' $CancelTargetSeconds 'g8-cancel-analysis')) { break }
            if (-not (Wait-JobRunning 180)) { Fail 'the cancel attempt never reported a running job'; break }
            $deadline = (Get-Date).AddSeconds($GenerationTimeoutSec)
            $sawMilestone = $false
            $pcSeen = -1
            while ((Get-Date) -lt $deadline) {
                if (-not (Test-Run-Budget 'g8 cancel milestone')) { break }
                $pcSeen = Job-Percent
                if ($pcSeen -ge $threshold) { $sawMilestone = $true; break }
                if ((Job-Line) -match ': (Done|Failed|Cancelled)$') { break }
                if ($script:appProc -and -not (App-Alive)) { Note-AppExit 'cancel milestone wait'; break }
                Start-Sleep -Milliseconds 200
            }
            $kind = OneTap-Form
            $cancelLabel = 'Cancel One Tap'
            if ($kind -eq 'Regenerate') { $cancelLabel = 'Cancel Regenerate' }
            if ($sawMilestone) {
                Say ('  analysis milestone reached (percent ' + $pcSeen + ' >= ' + $threshold + ' of ' + $mediaCount + ' media), pressing the real ' + $cancelLabel)
                $cr = DomArgs $jsHomeClick @{ TEXT = $cancelLabel }
                $script:obs['g8_cancel_click_' + $attemptNo] = $cr
                if ($cr -ne 'clicked') { Say ('  the cancel control reported: ' + $cr) }
            } else {
                Say ('  attempt ' + $attemptNo + ': no analysis milestone (percent ' + $pcSeen + ' of threshold ' + $threshold + '), so every report was already cached or the window closed before the press')
            }
            $t = Wait-JobTerminal $GenerationTimeoutSec
            $o = Obs-Generation ('g8-attempt-' + $attemptNo)
            [void](Assert-Session-Usable 'g8-cancel-analysis' $o)
            $script:obs['g8_attempt_' + $attemptNo] = [ordered]@{
                media = $mediaCount; threshold = $threshold; milestone = [bool]$sawMilestone
                milestone_percent = $pcSeen; terminal = $t; job_kind = $o['kind']
                form_kind = $kind; rev_before = $revPre; rev_after = (Get-Rev)
            }
            if ($o['note']) { $raceSeen = $true; Say ('  the cancel-after-apply branch rendered: ' + $o['note']) }
            # The job kind is recorded from the product's own line, not assumed: with
            # a non-empty timeline this is a Regenerate, and the row says so.
            [void](Assert ($o['kind'] -eq 'Regenerate' -or $kind -eq 'Regenerate') ('the cancelled job kind is recorded (' + $o['kind'] + '/' + $kind + ') and is a Regenerate, because the timeline is not empty'))
            if ($t -eq 'Cancelled') {
                $cancelled = $true
                [void](Assert $true 'a genuine Cancelled terminal state was observed (jobs.rs maps a job_cancelled error onto JobState::Cancelled)')
                [void](Assert ((Get-Rev) -eq $revPre) 'cancellation leaves the revision unchanged')
                $stA = File-State $projectJson
                [void](Assert ($stA.sha256 -eq $stPre.sha256 -and $stA.mtime -eq $stPre.mtime) 'cancellation leaves the project file byte-identical')
                [void](Assert ((Temp-Siblings $projectJson) -eq 0) 'a cancelled job leaves no temp file behind')
                if (-not (Settle-On-Studio 'g8-cancelled')) { Fail 'Studio unreachable after the cancellation' }
                [void](Assert ((Clip-Fingerprint) -eq $fpPre) 'cancellation leaves the timeline unchanged')
                [void](Acknowledge-Result)
            } elseif ($t -eq 'Done') {
                if ($sawMilestone) {
                    Say ('  attempt ' + $attemptNo + ' settled Done: the cancel was pressed but arrived after the commit, and a terminal state cannot be overwritten with Cancelled (jobs.rs update refuses it)')
                } else {
                    Say ('  attempt ' + $attemptNo + ' settled Done with no cancel pressed: the cold-analysis milestone was never observed, so there was no window to press inside')
                }
                if (-not (Settle-On-Studio ('g8-race-' + $attemptNo))) { Fail 'Studio unreachable after a race-lost cancel' }
                [void](Acknowledge-Result)
            } elseif ($t -eq 'app_exited') {
                Fatal 'the application exited during the cancellation row'
            } else {
                Fail ('cancel attempt ' + $attemptNo + ' ended as ' + $t + ' (banners ' + $o['banners'] + ')')
            }
        }
        if (-not $cancelled) {
            Blocked 'g8-cancel-analysis' ('no attempt reached a genuine Cancelled state in ' + $attemptNo + ' attempt(s); each attempt needs one more -SourcePath file so the analysis report starts cold')
        }
        $script:obs['g8_cancelled_observed'] = [bool]$cancelled
        $script:obs['g8_apply_after_cancel_observed'] = [bool]$raceSeen
        $script:obs['g8_attempts'] = $attemptNo
        End-Group
        Skipped 'g8-cancel-onetap' 'the One Tap variant needs an empty timeline plus cold media in the same session, which means a second disposable project with its own imports; this run keeps one project, so only the Regenerate cancel is executed. The terminal-ownership rule it would test is shared (jobs.rs update refuses to overwrite a terminal state) and is proven on the Regenerate cancel above, not claimed twice.'
    }

    Skipped 'g6-s-pinned-tail' 'PinnedTail has no user path: pinModel refuses a range past the timeline end and a whole-clip pin always anchors the clip it touches, so the tail can never be capped by a pin starting beyond the frozen prefix. Planner coverage: crates/aero-planner/tests/regeneration.rs a_pin_in_the_empty_tail_caps_the_timeline_with_an_exact_shortfall.'

    # The source witness is not here: it runs from the bootstrap finally block, so a
    # Fatal, an exception or the run deadline cannot skip it.
}

# --- Bootstrap -------------------------------------------------------------
# Arguments first, then pins, then side effects: nothing is created, built,
# launched or imported until the inputs and the reviewed bytes are verified.
$script:keptPaths = @($RunRoot, $RunBase, $repo)
if (-not (Validate-RunInputs)) { exit 2 }
if (-not $SelfCheck) {
    if (-not (Validate-Pins)) { exit 2 }
}
foreach ($d in @($RunRoot, $runProject)) {
    New-Item -ItemType Directory -Force -Path $d | Out-Null
}
$script:keptPaths = @($RunRoot, $RunBase, $repo, $TargetDir)
if ($SelfCheck) {
    # Pure harness checks only: never launches the app, never opens a socket.
    $scCode = Run-SelfCheck
    if ($scCode -is [array] -or $null -eq $scCode -or $scCode -isnot [int]) { exit 1 }
    exit $(if ($scCode -gt 0) { 1 } else { 0 })
}
try {
    Main-Flow
} catch {
    $script:hadError = $true
    Say ("ERROR: " + $_)
} finally {
    # Disarm first: a read-only bit would make the cleanup itself fail.
    if ($script:trapArmed) { [void](Set-RunReadOnly $projectJson $false) }
    [void](Sweep-RunReadOnly)
    if ($script:appProc) {
        try {
            $script:appProc.Refresh()
            if (-not $script:appProc.HasExited) {
                [void]$script:appProc.CloseMainWindow()
                Start-Sleep -Seconds 3
                $script:appProc.Refresh()
                if (-not $script:appProc.HasExited) { $script:appProc.Kill(); Say 'app process killed' } else { Say 'app process closed cleanly' }
            }
        } catch { Say ('app stop failed: ' + $_) }
        $io = Get-AppOutputStats
        $script:obs['app_stdout_bytes'] = $io['stdout_bytes']
        $script:obs['app_stderr_bytes'] = $io['stderr_bytes']
        $script:obs['app_stderr_mentions_panic'] = $io['stderr_mentions_panic']
        $c = Get-AppExitCode
        if ($null -ne $c) { $script:obs['app_exit_code_final'] = $c }
        try { $script:obs['app_alive_seconds_final'] = [int](((Get-Date) - $script:appLaunchTime).TotalSeconds) } catch {}
    }
    # Leftover sweep, scoped twice over: this run must have launched the app, and a
    # candidate must carry this run's exact port marker AND belong to the tree this
    # run started (re-scanned now, because WebView2 children spawn after launch).
    # A port match alone is not ownership - Test-PortFree exists precisely because
    # another worker may hold the port, and stopping its webview would destroy the
    # evidence of the very run that made this one abort.
    $stopped = @()
    $portHits = 0
    $foreign = 0
    if ($script:appProc) {
        Register-OwnedTree
        $rootPid = [int]$script:appProc.Id
        $portPattern = 'remote-debugging-port=' + $CdpPort + '(?!\d)'
        # Several passes: a WebView2 child can be spawned after the snapshot that
        # identified it as ours, and an orphaned child of an orphaned child is still
        # this run's. Each pass re-reads the process table and recomputes ownership
        # from the launched pid, so a foreign process on the same port is never a
        # candidate - it is not a descendant of this run's app.
        for ($pass = 1; $pass -le 3; $pass++) {
            $snap = Invoke-ExpectedProbe { @(Get-CimInstance Win32_Process -Filter "Name='aerodirector.exe' OR Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue) } 'get-procs'
            $cand = @($snap | Where-Object { [string]$_.CommandLine -match $portPattern })
            if ($pass -eq 1) { $portHits = $cand.Count }
            # Assigned first, then wrapped: @(f) around a comma-wrapped array return
            # yields one element (the inner array), which would read as a single
            # leftover process no matter how many there were.
            $ownSnap = Select-Own-From-Snapshot $snap $rootPid $portPattern
            $own = @($ownSnap)
            if ($own.Count -eq 0) { break }
            foreach ($o in $own) {
                $oid = [int]$o.ProcessId
                if ($stopped -contains $oid) { continue }
                $stopped += $oid
                Say ("stopping own leftover proc " + $oid + ' (' + $o.Name + ', pass ' + $pass + ')')
                Invoke-ExpectedProbe { Stop-Process -Id $oid -Force -ErrorAction SilentlyContinue } 'stop-leftover'
            }
            Start-Sleep -Milliseconds 400
        }
        $foreign = $portHits - $stopped.Count
        if ($foreign -gt 0) { Say ('  left ' + $foreign + ' process(es) on port ' + $CdpPort + ' alone: not descendants of this run''s app') }
    } else {
        Say '  this run launched no app, so no process sweep is performed'
    }
    $script:obs['port_matches_seen'] = $portHits
    $script:obs['owned_leftovers_stopped'] = $stopped.Count
    if ($CleanRunDir) {
        if (Test-Path -LiteralPath $runProject) { Invoke-ExpectedProbe { Remove-Item -LiteralPath $runProject -Recurse -Force -ErrorAction SilentlyContinue } 'clean-run' }
        Say 'cleaned the run project directory (logs and summaries kept)'
    }
    if ($script:ws -and $script:ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) {
        try { [void](Disarm-Result-Capture) } catch { }
    }
    if ($script:appQueryHandle -ne [IntPtr]::Zero) { [void][Ad.Win]::CloseHandle($script:appQueryHandle) }
    # Witness the owner footage on every exit path, including a Fatal, an exception
    # and a deadline: the promise is about the whole run, not the happy path.
    [void](Witness-Source-Immutability)
}
[void](Note-Runtime-Errors 'run')
Say '--- proof ledger ---'
foreach ($k in $script:ledgerRows.Keys) {
    $v = $script:ledgerRows[$k]
    Say ("  " + $k + ": " + $v['state'] + $(if ($v['note']) { ' - ' + $v['note'] } else { '' }))
}
# Acceptance is a statement about the required rows only, and a required row
# counts solely when it actually passed in a real run: BLOCK, SKIP, FAIL and
# NOT_RUN all leave B acceptance of groups 6-10 incomplete.
$gaps = @()
$blockCount = 0
$notRunCount = 0
foreach ($k in $script:ledgerRequired.Keys) {
    $st = $script:ledgerRows[$k]['state']
    if ($st -eq 'BLOCK') { $blockCount++ }
    if ($st -eq 'NOT_RUN') { $notRunCount++ }
    if ($st -ne 'PASS') { $gaps += ($k + '=' + $st) }
}
$guiRan = ($null -ne $script:obs['app_pid'])
# The pins have to hold for the script, the checkout AND the application under test.
# A supplied binary is bound by its mandatory hash; a binary this run built is bound
# by the provenance chain it recorded. Without one of those, acceptance would
# attribute a result to an app nobody pinned.
$exeBound = $false
if ($script:obs['exe'] -eq 'supplied') { $exeBound = ([bool]$script:obs['exe_provenance_complete']) }
elseif ($script:obs['exe'] -eq 'built') { $exeBound = ([bool]$script:obs['exe_provenance_complete']) }
$pinOk = ([bool]$script:pinHead -and [bool]$script:pinScriptSha -and
    ($script:pinHead -ceq $ExpectedHead.ToLowerInvariant()) -and
    ($script:pinScriptSha -ceq $ExpectedScriptSha256.ToLowerInvariant()) -and
    ($script:pinWorktreeClean -eq $true) -and
    ([bool]$script:pinTreeVerifiedBy) -and $exeBound)
$script:obs['ledger'] = $script:ledgerRows
$script:obs['required_rows'] = @($script:ledgerRequired.Keys)
$script:obs['required_gaps'] = $gaps
$script:obs['native_gui_executed'] = [bool]$guiRan
$script:obs['pins_validated'] = [bool]$pinOk
$script:obs['exe_bound_to_pins'] = [bool]$exeBound
$script:obs['tree_verified_by'] = $script:pinTreeVerifiedBy
$script:obs['source_witness_performed'] = [bool]$script:sourceWitnessPerformed
$script:obs['source_witness_ok'] = [bool]$script:sourceWitnessOk
$script:obs['pin_head'] = $script:pinHead
$script:obs['pin_script_sha256'] = $script:pinScriptSha
$script:obs['pin_worktree_clean'] = $script:pinWorktreeClean
$script:obs['runtime_error_records_total'] = $script:runtimeErrorTotal
$script:obs['runtime_error_records_unexpected'] = $script:runtimeErrorHard
$script:obs['runtime_error_records_expected_fatal'] = $script:runtimeErrorExpectedFatal
$script:obs['runtime_error_messages'] = @($script:runtimeErrorMessages)
$script:obs['deadline_expired'] = [bool]$script:deadlineHit
$script:obs['submit_calls'] = $script:submitCalls
$script:obs['failures'] = $script:failures
$script:obs['blocked_rows'] = $blockCount
$script:obs['not_run_rows'] = $notRunCount
$script:obs['had_error'] = $script:hadError
$script:obs['aborted'] = [bool]$script:aborted
$script:obs['finished'] = (Get-Date).ToString('s')
$exitCode = 0
if ($script:failures -gt 0 -or $script:hadError -or $script:runtimeErrorHard -gt 0) { $exitCode = 1 }
elseif ($gaps.Count -gt 0) { $exitCode = 3 }
$script:obs['exit_code'] = $exitCode
# Acceptance needs every one of: no failure, an application that really ran, no
# required gap, the pinned bytes verified against a clean tracked tree, and no
# unexpected runtime error record anywhere in the run.
$script:obs['acceptance_complete'] = ($exitCode -eq 0 -and [bool]$guiRan -and $gaps.Count -eq 0 -and
    [bool]$pinOk -and $script:runtimeErrorHard -eq 0 -and
    ($script:sourceWitnessPerformed -eq $true) -and ($script:sourceWitnessOk -eq $true))
$script:obs | ConvertTo-Json -Depth 6 | Out-File -LiteralPath $script:summaryPath -Encoding UTF8
Say ("summary: " + $script:summaryPath)
Say ("RESULT: failures=" + $script:failures + " blocked=" + $blockCount + " not_run=" + $notRunCount + " required_gaps=" + $gaps.Count + " hadError=" + $script:hadError + " gui_ran=" + [bool]$guiRan + " exit=" + $exitCode + " acceptance_complete=" + [bool]$script:obs['acceptance_complete'])
if ($gaps.Count -gt 0) { Say ("acceptance gaps: " + ($gaps -join ', ')) }
exit $exitCode
