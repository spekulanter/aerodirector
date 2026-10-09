<#
    Synthetic fixture pool for the pending B native GUI rows (no owner footage).
    Fixed lavfi patterns only, exact integer frame counts, ffprobe verified with
    integer/rational arithmetic. Writes outside the repo, never overwrites, never
    deletes, and runs no product code. See docs/b-gui-fixtures.md.

    -SelfTest runs the committed offline negative and positive checks against tiny
    pilot clips: no app, no GUI, no owner media, no product code.
#>
param(
    [string]$OutRoot = '',
    [string]$Ffmpeg = 'ffmpeg.exe',
    [string]$Ffprobe = 'ffprobe.exe',
    [string]$RepoSha = '',
    [int][ValidateRange(0, 100000)]$PilotFrames = 0,
    [switch]$DryRun,
    [switch]$SelfTest
)
$ErrorActionPreference = 'Stop'

$FlicksPerSecond = [int64]705600000      # aero-core/src/time.rs:19
$ManualFallbackFlicks = [int64]23543520  # the hardcoded grid the 48/1 pair must differ from
$Width = 1920
$Height = 1080
$DropNum = 30000; $DropDen = 1001        # footage rate == sequence rate
$IntNum = 48; $IntDen = 1
$PoolFrames = [int64]1200
$PoolClips = 5
$Hues = @(0, 72, 144, 216, 288)
$BatchLimit = 50                         # MAX_BATCH_COMMANDS, aero-core/src/history.rs:81
$CandidatesPerSource = 12                # rank_candidates cap, crates/aero-analysis/src/lib.rs:526
$MinClipSeconds = 20                     # 3/5/8 s windows plus the 4 s edge penalties
$PilotWidth = 320
$PilotHeight = 240
$AllowStreamTags = @('language', 'handler_name', 'encoder')
$AllowFormatTags = @('major_brand', 'minor_version', 'compatible_brands')
$DenyTags = @('creation_time', 'location', 'title', 'comment', 'date', 'author', 'copyright', 'encoder_path')
$Locationish = @('location', 'com.apple.quicktime.location.ISO6709', 'GPS', 'gps', 'latitude', 'longitude')

$script:checks = @()
$script:clips = @()
$script:log = ''
$script:root = ''
$script:rootReady = $false
$script:manifestName = 'fixtures-manifest.json'
$script:provenance = $null

function Say { param([string]$line) Write-Output $line; if ($script:log -ne '') { Add-Content -LiteralPath $script:log -Value $line } }
function Add-Check {
    param([string]$id, [string]$status, [string]$detail, [string]$kind = 'observed')
    $line = ('{0} [{1}] {2} {3}' -f $status.PadRight(4), $kind.PadRight(10), $id.PadRight(34), $detail)
    $script:checks += [pscustomobject]@{ id = $id; status = $status; kind = $kind; detail = $detail }
    Say $line
}
function Invoke-Native {
    param([string]$Exe, [string[]]$Argv, [string]$Stdout, [string]$Stderr)
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $rc = -1
    try {
        & $Exe @Argv 1> $Stdout 2> $Stderr
        $rc = $LASTEXITCODE
    } catch {
        try { Set-Content -LiteralPath $Stderr -Value ('powershell launch failure: ' + $_.Exception.Message) } catch { }
        $rc = -1
    } finally {
        $ErrorActionPreference = $saved
    }
    $out = ''
    $err = ''
    if (Test-Path -LiteralPath $Stdout -PathType Leaf) { $out = [string](Get-Content -LiteralPath $Stdout -Raw) }
    if (Test-Path -LiteralPath $Stderr -PathType Leaf) { $err = [string](Get-Content -LiteralPath $Stderr -Raw) }
    return [pscustomobject]@{ rc = $rc; stdout = $out; stderr = $err; out_bytes = $out.Length; err_bytes = $err.Length }
}
function Head { param([string]$text, [int]$count) $t = ($text -replace '[\r\n]+', ' ').Trim(); if ($t.Length -le $count) { return $t }; return $t.Substring(0, $count) }
function Gcd { param([int64]$a, [int64]$b) while ($b -ne 0) { $t = $b; $b = $a % $b; $a = $t }; return [Math]::Abs($a) }
function Micros {
    param([string]$text)
    if ([string]::IsNullOrWhiteSpace($text) -or $text -notmatch '^-?\d+(\.\d+)?$') { return [int64](-1) }
    $neg = $text.StartsWith('-')
    $p = $text.TrimStart('-').Split('.')
    $w = [int64]::Parse($p[0])
    $f = '000000'
    if ($p.Length -gt 1) { $f = $p[1].PadRight(6, '0').Substring(0, 6) }
    $us = ($w * 1000000 + [int64]::Parse($f))
    if ($neg) { $us = 0 - $us }
    return $us
}
function Parse-ProbeJson {
    param([string]$Text, [int]$Bytes)
    $o = $null
    try { $o = ConvertFrom-Json $Text } catch { return [pscustomobject]@{ ok = $false; why = ('probe returned invalid JSON with rc=0, stdout_bytes=' + $Bytes) } }
    if ($null -eq $o -or @($o.streams).Count -lt 1) { return [pscustomobject]@{ ok = $false; why = 'probe output has no video stream' } }
    return [pscustomobject]@{ ok = $true; obj = $o; stream = @($o.streams)[0] }
}
function Get-Probe {
    param([string]$Path, [string]$Stdout, [string]$Stderr)
    $argv = @('-v', 'error', '-select_streams', 'v:0', '-count_frames',
        '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,time_base,nb_frames,nb_read_frames,duration',
        '-show_entries', 'stream_tags',
        '-show_entries', 'format=duration,nb_streams',
        '-show_entries', 'format_tags',
        '-of', 'json', $Path)
    $r = Invoke-Native -Exe $script:fp -Argv $argv -Stdout $Stdout -Stderr $Stderr
    if ($r.rc -ne 0) { return [pscustomobject]@{ ok = $false; why = ('probe rc=' + $r.rc + ' stderr_bytes=' + $r.err_bytes + ' head=' + (Head $r.stderr 140)) } }
    $p = Parse-ProbeJson -Text $r.stdout -Bytes $r.out_bytes
    if (-not $p.ok) { return [pscustomobject]@{ ok = $false; why = $p.why } }
    return [pscustomobject]@{ ok = $true; obj = $p.obj; stream = $p.stream; text = $r.stdout }
}
function Get-TagPairs {
    param($Probed)
    $pairs = @()
    if ($Probed.stream -and ($Probed.stream.PSObject.Properties.Name -contains 'tags')) {
        foreach ($p in @($Probed.stream.tags.PSObject.Properties)) { $pairs += ('stream:{0}={1}' -f $p.Name, $p.Value) }
    }
    if ($Probed.obj.PSObject.Properties.Name -contains 'format' -and $Probed.obj.format -and ($Probed.obj.format.PSObject.Properties.Name -contains 'tags')) {
        foreach ($p in @($Probed.obj.format.tags.PSObject.Properties)) { $pairs += ('format:{0}={1}' -f $p.Name, $p.Value) }
    }
    return $pairs
}
function Test-ClipTags {
    param([string[]]$Pairs)
    if (@($Pairs).Count -eq 0) {
        return [pscustomobject]@{ ok = $false; why = 'ffprobe returned no stream or format tag section, so the metadata claim would be vacuous' }
    }
    foreach ($pair in $Pairs) {
        $sep1 = $pair.IndexOf(':')
        $sep2 = $pair.IndexOf('=')
        $section = $pair.Substring(0, $sep1)
        $key = $pair.Substring($sep1 + 1, $sep2 - $sep1 - 1)
        $value = $pair.Substring($sep2 + 1)
        if ($DenyTags -contains $key -or $Locationish -contains $key) { return [pscustomobject]@{ ok = $false; why = ('forbidden tag ' + $key + ' = ' + (Head $value 60)) } }
        $allow = if ($section -eq 'stream') { $AllowStreamTags } else { $AllowFormatTags }
        if ($allow -notcontains $key) { return [pscustomobject]@{ ok = $false; why = ('tag outside the allow-list: ' + (Head $pair 80)) } }
        if ($section -eq 'format' -and $key -eq 'encoder') { return [pscustomobject]@{ ok = $false; why = ('muxer encoder tag leaks the build identity: ' + (Head $pair 80)) } }
        if ($value -match '^\d{4}-\d{2}-\d{2}[T ]' -or $value -match '[+-]?\d+\.\d+[+-]\d+\.\d+' -or $value -match '[A-Za-z]:\\' -or $value -match '\\Users\\' -or $value -match '/home/') {
            return [pscustomobject]@{ ok = $false; why = ('tag value looks like a timestamp, coordinate or host path: ' + (Head $pair 80)) }
        }
    }
    return [pscustomobject]@{ ok = $true; why = ('inspected ' + @($Pairs).Count + ' real tags: ' + ($Pairs -join '; ')) }
}
function Get-NormalizedRoot {
    param([string]$Path)
    $full = [string]$Path
    if ($full -notmatch '^[A-Za-z]:[\\/]') { $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($full) }
    return $full.TrimEnd('\', '/')
}
function Test-RootShape {
    param([string]$Root)
    $segs = $Root.Split([char[]]@('\', '/'), [StringSplitOptions]::RemoveEmptyEntries)
    if ($Root -notmatch '^[A-Za-z]:') { return [pscustomobject]@{ ok = $false; why = ('root did not resolve to a drive-qualified path: ' + $Root) } }
    if ($segs.Count -lt 3) { return [pscustomobject]@{ ok = $false; why = ('refusing a shallow root, need a drive plus two directories: ' + $Root) } }
    return [pscustomobject]@{ ok = $true; why = ('segments=' + $segs.Count) }
}
function Test-RootAllowed {
    param([string]$Root, [string]$Scratch)
    $anchor = $Root
    while ($anchor -and -not (Test-Path -LiteralPath $anchor)) { $anchor = Split-Path -Parent $anchor }
    if (-not $anchor) { return [pscustomobject]@{ ok = $false; why = ('no existing ancestor for ' + $Root) } }
    $dir = Get-Item -LiteralPath $anchor
    while ($dir) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { return [pscustomobject]@{ ok = $false; why = ('refusing an aliased junction, symlink or subst ancestor: ' + $dir.FullName) } }
        if (Test-Path -LiteralPath (Join-Path $dir.FullName '.git')) { return [pscustomobject]@{ ok = $false; why = ('refusing to write inside a git repository (ancestor walk): ' + $dir.FullName) } }
        $dir = $dir.Parent
    }
    $method = 'ancestor walk only (git.exe not on PATH)'
    $git = Get-Command git.exe -ErrorAction SilentlyContinue
    if ($git) {
        $r = Invoke-Native -Exe $git.Source -Argv @('-C', $anchor, 'rev-parse', '--is-inside-work-tree') -Stdout (Join-Path $Scratch 'git-check.out') -Stderr (Join-Path $Scratch 'git-check.err')
        if ($r.rc -eq 0 -and $r.stdout.Trim() -eq 'true') { return [pscustomobject]@{ ok = $false; why = ('git reports the root is inside a work tree: ' + $anchor) } }
        $method = 'ancestor walk + git rev-parse --is-inside-work-tree'
    }
    return [pscustomobject]@{ ok = $true; why = $method }
}
function Write-VerdictManifest {
    param([string]$AbortReason = '')
    if (-not $script:rootReady -or $script:root -eq '') { return }
    $path = Join-Path $script:root $script:manifestName
    if (Test-Path -LiteralPath $path) { return }
    $failed = @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count
    $passed = @($script:checks | Where-Object { $_.status -eq 'PASS' }).Count
    $skipped = @($script:checks | Where-Object { $_.status -eq 'SKIP' }).Count
    $verdict = 'FAIL'
    if ($failed -eq 0 -and $AbortReason -eq '') { $verdict = 'PASS' }
    $manifest = [ordered]@{
        schema          = 'aerodirector-b-gui-fixtures/2'
        overall         = $verdict
        abort_reason    = $AbortReason
        mode            = $(if ($PilotFrames -gt 0) { 'pilot, NOT the delivered pool' } else { 'pool' })
        checks_total    = @($script:checks).Count
        checks_passed   = $passed
        checks_failed   = $failed
        checks_skipped  = $skipped
        observed_pass   = @($script:checks | Where-Object { $_.kind -eq 'observed' -and $_.status -eq 'PASS' }).Count
        arithmetic_pass = @($script:checks | Where-Object { $_.kind -eq 'arithmetic' -and $_.status -eq 'PASS' }).Count
        checks          = @($script:checks)
        clips           = @($script:clips)
        tool_provenance = $script:provenance
    }
    $json = ($manifest | ConvertTo-Json -Depth 8)
    [System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))
}
function Stop-All {
    param([string]$reason)
    Add-Check 'abort' 'FAIL' $reason 'observed'
    Write-VerdictManifest $reason
    Say 'FIXTURES_OVERALL=1'
    exit 1
}

if ($SelfTest) {
    $script:fp = $Ffprobe
    $scratch = Get-NormalizedRoot $OutRoot
    if ($scratch -eq '') { $scratch = Join-Path ([IO.Path]::GetTempPath()) ('b-gui-selftest-' + (Get-Date).ToString('yyyyMMdd-HHmmss')) }
    $scratch = $scratch.TrimEnd('\', '/')
    if (Test-Path -LiteralPath $scratch) { Write-Output ('selftest scratch must not exist: ' + $scratch); exit 1 }
    [void](New-Item -ItemType Directory -Path $scratch)
    $exe = $PSCommandPath
    $childSentinel = Join-Path $scratch 'child-exists'
    [void](New-Item -ItemType Directory -Path $childSentinel)
    Set-Content -LiteralPath (Join-Path $childSentinel 'sentinel.txt') -Value 'x'
    $cases = @(
        [pscustomobject]@{ id = 'selftest-dryrun-no-success-marker'; label = 'dryrun'; argv = @('-DryRun', '-PilotFrames', '8'); root = (Join-Path $scratch 'child-dryrun'); expect = @('FIXTURES_DRYRUN=0'); forbid = @('FIXTURES_OVERALL'); absent = $true; want_rc = 'any' },
        [pscustomobject]@{ id = 'selftest-repo-root-refused'; label = 'inrepo'; argv = @('-PilotFrames', '8'); root = (Join-Path (Split-Path -Parent $PSScriptRoot) 'selftest-inrepo-child'); expect = @('inside a git repository'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want_rc = 'fail' },
        [pscustomobject]@{ id = 'selftest-existing-root-refused'; label = 'existing'; argv = @('-PilotFrames', '8'); root = $childSentinel; expect = @('refusing an existing root'); forbid = @('FIXTURES_OVERALL=0'); absent = $false; want_rc = 'fail' },
        [pscustomobject]@{ id = 'selftest-shallow-and-trailing-root-refused'; label = 'shallow'; argv = @('-PilotFrames', '8'); root = 'C:\x\'; expect = @('refusing a shallow root'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want_rc = 'fail' },
        [pscustomobject]@{ id = 'selftest-bad-repo-sha-rejected'; label = 'badsha'; argv = @('-PilotFrames', '8', '-RepoSha', 'nope'); root = (Join-Path $scratch 'child-badsha'); expect = @('RepoSha must be a full 40-character'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want_rc = 'fail' },
        [pscustomobject]@{ id = 'selftest-generation-failure-marked'; label = 'genfail'; argv = @('-PilotFrames', '8', '-Ffmpeg', 'ffprobe.exe'); root = (Join-Path $scratch 'child-genfail'); expect = @('FIXTURES_OVERALL=1'); forbid = @('FIXTURES_OVERALL=0'); absent = $false; want_rc = 'fail' },
        [pscustomobject]@{ id = 'selftest-probe-failure-marked'; label = 'probefail'; argv = @('-PilotFrames', '8', '-Ffprobe', 'ffmpeg.exe'); root = (Join-Path $scratch 'child-probefail'); expect = @('probe rc=', 'FIXTURES_OVERALL=1'); forbid = @('FIXTURES_OVERALL=0'); absent = $false; want_rc = 'fail' }
    )
    $results = @{}
    foreach ($case in $cases) {
        $r = Invoke-Native -Exe 'powershell.exe' -Argv (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $exe) + $case.argv + @('-OutRoot', $case.root)) -Stdout (Join-Path $scratch ($case.label + '.out')) -Stderr (Join-Path $scratch ($case.label + '.err'))
        $text = $r.stdout + "`n" + $r.stderr
        $results[$case.label] = [pscustomobject]@{ rc = $r.rc; text = $text; root = $case.root }
        $missing = @(); foreach ($e in $case.expect) { if ($text -notmatch [regex]::Escape($e)) { $missing += $e } }
        $leaked = @(); foreach ($f in $case.forbid) { if ($text -match [regex]::Escape($f)) { $leaked += $f } }
        $created = Test-Path -LiteralPath $case.root
        $rcOk = ($case.want_rc -eq 'any') -or ($r.rc -ne 0)
        $ok = $rcOk -and (@($missing).Count -eq 0) -and (@($leaked).Count -eq 0) -and (($case.absent -eq $false) -or (-not $created))
        $detail = ('rc=' + $r.rc + ' root_created=' + $created)
        if (@($missing).Count) { $detail += ' missing=' + ($missing -join ',') }
        if (@($leaked).Count) { $detail += ' forbidden_present=' + ($leaked -join ',') }
        Add-Check $case.id $(if ($ok) { 'PASS' } else { 'FAIL' }) ('' + $detail + ' head=' + (Head $text 110))
    }
    $genRoot = $results['genfail'].root
    $genErrLog = Join-Path $genRoot 'gen-b-pool-2997-01.mp4.stderr.log'
    $stderrKept = (Test-Path -LiteralPath $genErrLog -PathType Leaf) -and ((Get-Item -LiteralPath $genErrLog).Length -gt 0)
    $genMan = Join-Path $genRoot 'pilot-manifest.json'
    $genVerdict = ''
    $genFailedIds = ''
    if (Test-Path -LiteralPath $genMan) {
        $gm = ConvertFrom-Json (Get-Content -LiteralPath $genMan -Raw)
        $genVerdict = [string]$gm.overall
        $genFailedIds = (($gm.checks | Where-Object { $_.status -eq 'FAIL' } | ForEach-Object { $_.id }) -join ',')
    }
    Add-Check 'selftest-failed-run-keeps-native-stderr-and-a-fail-verdict' $(if ($stderrKept -and $genVerdict -eq 'FAIL' -and $genFailedIds -match 'gen-') { 'PASS' } else { 'FAIL' }) ('stderr_log=' + $stderrKept + ' manifest_overall=' + $genVerdict + ' failed_ids=' + $genFailedIds)
    $sentTxt = [string](Get-Content -LiteralPath (Join-Path $childSentinel 'sentinel.txt') -Raw)
    $wroteLog = Test-Path -LiteralPath (Join-Path $childSentinel 'pilot.log')
    Add-Check 'selftest-existing-root-sentinel-untouched' $(if ($sentTxt.StartsWith('x') -and -not $wroteLog -and $results['existing'].rc -ne 0) { 'PASS' } else { 'FAIL' }) ('sentinel_kept=' + $sentTxt.StartsWith('x') + ' wrote_into_root=' + $wroteLog)
    $rel = Get-NormalizedRoot 'a\b'
    $trail = Get-NormalizedRoot 'C:\x\'
    $trailShape = Test-RootShape -Root $trail
    $deepShape = Test-RootShape -Root (Get-NormalizedRoot 'C:\dev\a\b\')
    Add-Check 'selftest-path-normalization-and-depth-rule' $(if ($rel -match '^[A-Za-z]:\\' -and $trail -eq 'C:\x' -and (-not $trailShape.ok) -and $deepShape.ok) { 'PASS' } else { 'FAIL' }) ('relative=' + $rel + ' trailing=' + $trail + ' shallow_reason=' + $trailShape.why)
    $bad = Parse-ProbeJson -Text 'this is not json' -Bytes 16
    $noStream = Parse-ProbeJson -Text '{"streams":[]}' -Bytes 15
    Add-Check 'selftest-invalid-probe-json-is-caught' $(if ((-not $bad.ok) -and ($bad.why -match 'invalid JSON')) { 'PASS' } else { 'FAIL' }) $bad.why
    Add-Check 'selftest-probe-without-video-stream-rejected' $(if ((-not $noStream.ok) -and ($noStream.why -match 'no video stream')) { 'PASS' } else { 'FAIL' }) $noStream.why
    $neg = Micros '-40.040000'
    $na = Micros 'N/A'
    Add-Check 'selftest-negative-and-unparsable-durations-rejected' $(if ($neg -lt 0 -and $na -lt 0) { 'PASS' } else { 'FAIL' }) ('negative=' + $neg + ' unparsable=' + $na)

    $tagDir = Join-Path $scratch 'tags'
    [void](New-Item -ItemType Directory -Path $tagDir)
    $ff = (Get-Command $Ffmpeg).Source
    $base = @('-hide_banner', '-n', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=48/1', '-frames:v', '8', '-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p', '-an')
    $cleanClip = Join-Path $tagDir 'clean.mp4'
    $taggedClip = Join-Path $tagDir 'tagged.mp4'
    $r1 = Invoke-Native -Exe $ff -Argv ($base + @('-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', $cleanClip)) -Stdout (Join-Path $tagDir 'clean.out') -Stderr (Join-Path $tagDir 'clean.err')
    $r2 = Invoke-Native -Exe $ff -Argv ($base + @('-metadata', 'creation_time=2026-10-09T00:00:00.000000Z', '-metadata', 'comment=synthetic-tagged-control', $taggedClip)) -Stdout (Join-Path $tagDir 'tagged.out') -Stderr (Join-Path $tagDir 'tagged.err')
    $p1 = Get-Probe -Path $cleanClip -Stdout (Join-Path $tagDir 'clean.probe.out') -Stderr (Join-Path $tagDir 'clean.probe.err')
    $p2 = Get-Probe -Path $taggedClip -Stdout (Join-Path $tagDir 'tagged.probe.out') -Stderr (Join-Path $tagDir 'tagged.probe.err')
    $t1 = if ($p1.ok) { Test-ClipTags (Get-TagPairs $p1) } else { [pscustomobject]@{ ok = $false; why = $p1.why } }
    $t2 = if ($p2.ok) { Test-ClipTags (Get-TagPairs $p2) } else { [pscustomobject]@{ ok = $false; why = $p2.why } }
    Add-Check 'selftest-clean-clip-tags-are-inspected' $(if ($r1.rc -eq 0 -and $t1.ok) { 'PASS' } else { 'FAIL' }) $t1.why
    Add-Check 'selftest-tagged-clip-metadata-is-rejected' $(if ($r2.rc -eq 0 -and (-not $t2.ok) -and ($t2.why -match 'creation_time')) { 'PASS' } else { 'FAIL' }) $t2.why
    $p3 = Invoke-Native -Exe $script:fp -Argv @('-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'json', $cleanClip) -Stdout (Join-Path $tagDir 'stripped.out') -Stderr (Join-Path $tagDir 'stripped.err')
    $t3 = [pscustomobject]@{ ok = $false; why = 'stripped probe did not run' }
    if ($p3.rc -eq 0) { $o3 = ConvertFrom-Json $p3.stdout; $t3 = Test-ClipTags (Get-TagPairs ([pscustomobject]@{ obj = $o3; stream = @($o3.streams)[0] })) }
    Add-Check 'selftest-omitted-tag-sections-cannot-pass' $(if ($p3.rc -eq 0 -and (-not $t3.ok)) { 'PASS' } else { 'FAIL' }) $t3.why

    $failed = @($script:checks | Where-Object { $_.status -ne 'PASS' }).Count
    Say ('selftest_total=' + @($script:checks).Count + ' selftest_failed=' + $failed + ' scratch=' + $scratch)
    if ($failed -gt 0) { Say 'SELFTEST_OVERALL=1'; exit 1 }
    Say 'SELFTEST_OVERALL=0'
    exit 0
}

if ($OutRoot -eq '') { Stop-All '-OutRoot is required unless -SelfTest is used' }
if ($RepoSha -ne '' -and $RepoSha -notmatch '^[0-9a-f]{40}$') { Stop-All ('-RepoSha must be a full 40-character lowercase SHA: ' + $RepoSha) }
$script:fp = $Ffprobe
$root = Get-NormalizedRoot $OutRoot
$shape = Test-RootShape -Root $root
if (-not $shape.ok) { Stop-All $shape.why }
$pilot = $PilotFrames -gt 0
if ($pilot) { $script:manifestName = 'pilot-manifest.json' }
if (Test-Path -LiteralPath $root) { Stop-All ('refusing an existing root: ' + $root + ' - every run owns a fresh empty directory and never overwrites') }
$guardScratch = Join-Path ([IO.Path]::GetTempPath()) ('b-gui-guard-' + (Get-Date).ToString('HHmmssfff'))
[void](New-Item -ItemType Directory -Path $guardScratch)
$guard = Test-RootAllowed -Root $root -Scratch $guardScratch
if (-not $guard.ok) { Stop-All $guard.why }

$ffCmd = Get-Command $Ffmpeg -ErrorAction SilentlyContinue
$fpCmd = Get-Command $Ffprobe -ErrorAction SilentlyContinue
if (-not $ffCmd) { Stop-All ('ffmpeg not found on PATH: ' + $Ffmpeg + ' - no download is performed') }
if (-not $fpCmd) { Stop-All ('ffprobe not found on PATH: ' + $Ffprobe + ' - no download is performed') }
$verF = Invoke-Native -Exe $ffCmd.Source -Argv @('-hide_banner', '-version') -Stdout (Join-Path $guardScratch 'ffmpeg.version.out') -Stderr (Join-Path $guardScratch 'ffmpeg.version.err')
$verP = Invoke-Native -Exe $fpCmd.Source -Argv @('-hide_banner', '-version') -Stdout (Join-Path $guardScratch 'ffprobe.version.out') -Stderr (Join-Path $guardScratch 'ffprobe.version.err')
if ($verF.rc -ne 0 -or $verP.rc -ne 0) { Stop-All ('tool version probe failed: ffmpeg rc=' + $verF.rc + ' ffprobe rc=' + $verP.rc) }
$script:provenance = [ordered]@{
    ffmpeg_program  = $ffCmd.Source
    ffprobe_program = $fpCmd.Source
    ffmpeg_version  = @($verF.stdout -split "\r?\n")[0]
    ffprobe_version = @($verP.stdout -split "\r?\n")[0]
    host            = 'Windows PowerShell ' + $PSVersionTable.PSVersion.ToString()
    repo_sha        = $RepoSha
    root_guard      = $guard.why
    generator       = 'scripts/make-b-gui-fixtures.ps1'
    media_kind      = 'synthetic lavfi only: no owner footage was read, copied or referenced'
}

$width = $Width
$height = $Height
if ($pilot) { $width = $PilotWidth; $height = $PilotHeight }
$spec = @()
for ($i = 1; $i -le $PoolClips; $i++) {
    $tag = ('{0:D2}' -f $i)
    $frames = if ($pilot) { [int64]$PilotFrames } else { $PoolFrames }
    $spec += [pscustomobject]@{ group = 'pool-2997'; file = ('b-pool-2997-' + $tag + '.mp4'); num = $DropNum; den = $DropDen; frames = $frames; hue = $Hues[$i - 1] }
}
$gf1 = if ($pilot) { [int64]$PilotFrames } else { [int64]1001 }
$gf2 = if ($pilot) { [int64]$PilotFrames } else { [int64]1000 }
$spec += [pscustomobject]@{ group = 'grid-48'; file = 'b-grid-48-1001f.mp4'; num = $IntNum; den = $IntDen; frames = $gf1; hue = 0 }
$spec += [pscustomobject]@{ group = 'grid-48'; file = 'b-grid-48-1000f.mp4'; num = $IntNum; den = $IntDen; frames = $gf2; hue = 180 }

$script:root = $root
if (-not $DryRun) {
    [void](New-Item -ItemType Directory -Path $root)
    $script:rootReady = $true
    $recheck = Test-RootAllowed -Root $root -Scratch $guardScratch
    if (-not $recheck.ok) { Stop-All ('the created root failed the repository check: ' + $recheck.why) }
    $script:log = Join-Path $root 'make-b-gui-fixtures.log'
    if ($pilot) { $script:log = Join-Path $root 'pilot.log' }
}
Say ('start_utc=' + (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))
Say ('mode=' + $(if ($pilot) { 'pilot' } else { 'pool' }) + ' root=' + $root)
Say ('ffmpeg=' + $script:provenance.ffmpeg_version + ' at ' + $ffCmd.Source)
Say ('ffprobe=' + $script:provenance.ffprobe_version + ' at ' + $fpCmd.Source)
Say ('root_guard=' + $guard.why)
Say 'cleanup=none this script never deletes or replaces any file'

$flicks = @{}
foreach ($g in @(@{ n = $DropNum; d = $DropDen }, @{ n = $IntNum; d = $IntDen })) {
    $per = [int64]$FlicksPerSecond * [int64]$g.d
    $ok = ($per % [int64]$g.n) -eq 0
    $key = ($g.n.ToString() + '/' + $g.d.ToString())
    $flicks[$key] = if ($ok) { $per / [int64]$g.n } else { [int64](-1) }
    Add-Check ('flick-exact-' + $g.n + '-' + $g.d) $(if ($ok) { 'PASS' } else { 'FAIL' }) ('one frame of ' + $key + ' = ' + $flicks[$key] + ' flicks') 'arithmetic'
}
Add-Check 'grid-rate-not-fallback' $(if ($flicks['48/1'] -ne $ManualFallbackFlicks) { 'PASS' } else { 'FAIL' }) ('F(48/1)=' + $flicks['48/1'] + ' F(30000/1001)=' + $flicks['30000/1001'] + ' hardcoded_fallback=' + $ManualFallbackFlicks) 'arithmetic'
Add-Check 'grid-coprime' $(if ((Gcd 1001 1000) -eq 1) { 'PASS' } else { 'FAIL' }) 'gcd(1001,1000)=1 so the clip-gcd grid is exactly one 48/1 frame' 'arithmetic'

foreach ($s in $spec) {
    $out = Join-Path $root $s.file
    $pattern = ('testsrc2=size={0}x{1}:rate={2}/{3},hue=h={4}' -f $width, $height, $s.num, $s.den, $s.hue)
    $argv = @('-hide_banner', '-n', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', $pattern,
        '-frames:v', [string]$s.frames, '-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p',
        '-an', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', $out)
    if ($DryRun) { Say ('dry-run argv ' + ($argv | ConvertTo-Json -Compress)); continue }
    if (Test-Path -LiteralPath $out) { Stop-All ('refusing to overwrite an existing file: ' + $out) }
    $genErr = Join-Path $root ('gen-' + $s.file + '.stderr.log')
    $genOut = Join-Path $root ('gen-' + $s.file + '.stdout.log')
    $t0 = Get-Date
    $g = Invoke-Native -Exe $ffCmd.Source -Argv $argv -Stdout $genOut -Stderr $genErr
    $sec = [int][Math]::Round(((Get-Date) - $t0).TotalSeconds)
    $made = (Test-Path -LiteralPath $out -PathType Leaf) -and ((Get-Item -LiteralPath $out).Length -gt 0)
    $ok = ($g.rc -eq 0) -and $made
    Add-Check ('gen-' + $s.file) $(if ($ok) { 'PASS' } else { 'FAIL' }) ('exit=' + $g.rc + ' seconds=' + $sec + ' file_made=' + $made + ' stderr_bytes=' + $g.err_bytes + ' head=' + (Head $g.stderr 140))
    if (-not $ok) { Stop-All ('generation failed for ' + $s.file + '; native stderr retained at ' + $genErr) }
    $pr = Get-Probe -Path $out -Stdout (Join-Path $root ('probe-' + $s.file + '.stdout.log')) -Stderr (Join-Path $root ('probe-' + $s.file + '.stderr.log'))
    if (-not $pr.ok) { Stop-All ('probe failed for ' + $s.file + ': ' + $pr.why) }
    $st = $pr.stream
    $rateTxt = ($s.num.ToString() + '/' + $s.den.ToString())
    Add-Check ('rate-' + $s.file) $(if ($st.r_frame_rate -eq $rateTxt -and $st.avg_frame_rate -eq $rateTxt) { 'PASS' } else { 'FAIL' }) ('r=' + $st.r_frame_rate + ' avg=' + $st.avg_frame_rate + ' expected=' + $rateTxt)
    $framesOk = ($st.nb_frames -eq $s.frames) -and ($st.nb_read_frames -eq $s.frames)
    Add-Check ('frames-' + $s.file) $(if ($framesOk) { 'PASS' } else { 'FAIL' }) ('nb_frames=' + $st.nb_frames + ' nb_read_frames=' + $st.nb_read_frames + ' expected=' + $s.frames)
    $dimsOk = ($st.width -eq $width) -and ($st.height -eq $height) -and ($st.pix_fmt -eq 'yuv420p') -and ($st.codec_name -eq 'mpeg4')
    Add-Check ('dims-' + $s.file) $(if ($dimsOk) { 'PASS' } else { 'FAIL' }) ($st.codec_name + ' ' + $st.width + 'x' + $st.height + ' ' + $st.pix_fmt)
    $us = Micros ([string]$st.duration)
    $lhs = $us * [int64]$s.num
    $rhs = [int64]$s.frames * [int64]$s.den * [int64]1000000
    $durOk = ($us -ge 0) -and ([Math]::Abs($lhs - $rhs) -le ([int64]2 * [int64]$s.num))
    Add-Check ('duration-' + $s.file) $(if ($durOk) { 'PASS' } else { 'FAIL' }) ('probe_us=' + $us + ' frames*den*1e6=' + $rhs + ' scaled_abs_delta=' + [Math]::Abs($lhs - $rhs) + ' tolerance=2*' + $s.num)
    $tb = ([string]$st.time_base).Split('/')
    $ticks = [int64](-1)
    $ticksRemainder = [int64](-1)
    $ticksPerFrame = [int64](-1)
    $frameRemainder = [int64](-1)
    if ($tb.Count -eq 2 -and $us -ge 0) {
        $ticks = [Math]::DivRem(($us * [int64]::Parse($tb[1])), [int64]1000000, [ref]$ticksRemainder)
        if ($s.frames -gt 0) { $ticksPerFrame = [Math]::DivRem($ticks, [int64]$s.frames, [ref]$frameRemainder) }
    }
    $gridOk = ($ticks -ge 0) -and ($ticksRemainder -eq 0) -and ($ticksPerFrame -gt 0) -and ($frameRemainder -eq 0) -and ($ticksPerFrame * [int64]$s.num -eq [int64]$s.den * [int64]::Parse($tb[1]))
    Add-Check ('container-grid-' + $s.file) $(if ($gridOk) { 'PASS' } else { 'FAIL' }) ('observed time_base=' + $st.time_base + ' duration_ticks=' + $ticks + ' remainder=' + $ticksRemainder + ' ticks_per_frame=' + $ticksPerFrame + ' remainder=' + $frameRemainder + ' expected den*TB/num=' + $s.den + '*' + $tb[1] + '/' + $s.num)
    $pairs = Get-TagPairs $pr
    $tags = Test-ClipTags $pairs
    Add-Check ('metadata-tags-' + $s.file) $(if ($tags.ok) { 'PASS' } else { 'FAIL' }) $tags.why
    $longOk = ([int64]$s.frames * [int64]$s.den) -ge ([int64]$MinClipSeconds * [int64]$s.num)
    if ($pilot) {
        Add-Check ('window-' + $s.file) 'SKIP' ('pilot frames ' + $s.frames + ' do not size the delivered pool') 'arithmetic'
    } elseif ($longOk) {
        Add-Check ('window-' + $s.file) 'PASS' ('observed nb_read_frames ' + $st.nb_read_frames + ' x ' + $s.den + ' >= ' + $MinClipSeconds + ' s x ' + $s.num) 'observed'
    } else {
        Add-Check ('window-' + $s.file) 'FAIL' 'clip shorter than the window plus edge requirement' 'observed'
    }
    $clipFlicks = [int64]$s.frames * $flicks[$rateTxt]
    $script:clips += [pscustomobject]@{
        group = $s.group; file = $s.file; pattern = $pattern; ffmpeg_argv = $argv; rate = $rateTxt; frames = $s.frames
        hue_degrees = $s.hue; clip_flicks = $clipFlicks; sha256 = (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash
        bytes = (Get-Item -LiteralPath $out).Length; tags_inspected = $pairs
        probe_codec = $st.codec_name; probe_pix_fmt = $st.pix_fmt; probe_size = ($st.width.ToString() + 'x' + $st.height.ToString())
        probe_r_frame_rate = $st.r_frame_rate; probe_avg_frame_rate = $st.avg_frame_rate; probe_time_base = $st.time_base
        probe_nb_frames = $st.nb_frames; probe_nb_read_frames = $st.nb_read_frames; probe_duration_us = $us; probe_container_ticks_per_frame = $ticksPerFrame
    }
}

if ($DryRun) {
    $bad = @($script:checks | Where-Object { $_.status -ne 'PASS' }).Count
    Say ('dryrun_checks_total=' + @($script:checks).Count + ' dryrun_checks_failed=' + $bad + ' media_not_generated=1 manifest_not_written=1')
    if ($bad -gt 0) { Say 'FIXTURES_DRYRUN=1'; exit 1 }
    Say 'FIXTURES_DRYRUN=0'
    exit 0
}

$clipCount = @($script:clips).Count
$unique = @($script:clips | Select-Object -ExpandProperty sha256 | Sort-Object -Unique).Count
Add-Check 'distinct-content' $(if ($unique -eq $clipCount) { 'PASS' } else { 'FAIL' }) ('' + $unique + ' of ' + $clipCount + ' clips have a unique SHA-256')
$pool = @($script:clips | Where-Object { $_.group -eq 'pool-2997' })
$poolFrames = [int64]0
foreach ($c in $pool) { $poolFrames += [int64]($c.probe_nb_read_frames) }
$matched = $poolFrames * [int64]$DropDen
$sought = [int64]150 * [int64]$DropNum
if ($pilot) {
    Add-Check 'pool-total-gt-150s' 'SKIP' 'pilot mode: the delivered pool is not being sized here' 'arithmetic'
    Add-Check 'pool-batch-headroom' 'SKIP' 'pilot mode: the delivered pool is not being sized here' 'arithmetic'
} else {
    Add-Check 'pool-total-gt-150s' $(if ($matched -gt $sought) { 'PASS' } else { 'FAIL' }) ('observed decoded pool frames=' + $poolFrames + '; frames*den=' + $matched + ' > 150s*num=' + $sought) 'observed'
    Add-Check 'pool-batch-headroom' $(if (@($pool).Count * $CandidatesPerSource -ge $BatchLimit) { 'PASS' } else { 'FAIL' }) ('' + (@($pool).Count * $CandidatesPerSource) + ' candidate slots >= BatchLimit ' + $BatchLimit + ' (constant arithmetic, not a measured plan)') 'arithmetic'
}

Write-VerdictManifest
$manPath = Join-Path $root $script:manifestName
$reOk = $false
$reDetail = 'manifest written before this check, so its own counters exclude manifest-readback'
if (Test-Path -LiteralPath $manPath -PathType Leaf) {
    try {
        $back = ConvertFrom-Json (Get-Content -LiteralPath $manPath -Raw)
        $expectFailed = @($script:checks | Where-Object { $_.status -eq 'FAIL' -and $_.id -ne 'manifest-readback' }).Count
        $preReadback = @($script:checks).Count
        $reOk = ($back.overall -eq 'PASS') -and ($back.checks_failed -eq $expectFailed) -and (@($back.clips).Count -eq $clipCount) -and ($back.checks_total -eq $preReadback)
        $reDetail = ('re-read overall=' + $back.overall + ' checks_total=' + $back.checks_total + ' matches the pre-readback state (the log line counts one more, this check)' + ' clips=' + @($back.clips).Count)
    } catch { $reDetail = 'manifest did not re-parse: ' + $_.Exception.Message }
}
Add-Check 'manifest-readback' $(if ($reOk) { 'PASS' } else { 'FAIL' }) $reDetail

$failed = @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count
$observed = @($script:checks | Where-Object { $_.kind -eq 'observed' -and $_.status -eq 'PASS' }).Count
$arithmetic = @($script:checks | Where-Object { $_.kind -eq 'arithmetic' -and $_.status -eq 'PASS' }).Count
$skipped = @($script:checks | Where-Object { $_.status -eq 'SKIP' }).Count
Say ('checks_total=' + @($script:checks).Count + ' observed_pass=' + $observed + ' arithmetic_pass=' + $arithmetic + ' skipped=' + $skipped + ' checks_failed=' + $failed)
if ($failed -gt 0) { Say 'FIXTURES_OVERALL=1'; exit 1 }
Say 'FIXTURES_OVERALL=0'
exit 0
