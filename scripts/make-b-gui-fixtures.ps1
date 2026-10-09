<#
    Synthetic fixture pool for the pending B native GUI rows (no owner footage).
    Fixed lavfi patterns only, exact integer frame counts, ffprobe verified with
    integer/rational arithmetic. Writes outside the repo, never overwrites, never
    deletes, and runs no product code. See docs/b-gui-fixtures.md.

    -SelfTest runs the committed offline negative AND positive checks against tiny
    pilot clips: no app, no GUI, no owner media, no product code.
#>
param(
    [string]$OutRoot = '',
    [string]$Ffmpeg = 'ffmpeg.exe',
    [string]$Ffprobe = 'ffprobe.exe',
    [string]$Git = 'git.exe',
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
$SelfTestFrames = 8                      # not a multiple of 3, so the container tick identity is exercised
$AllowStreamTags = @('language', 'handler_name', 'encoder')
$AllowFormatTags = @('major_brand', 'minor_version', 'compatible_brands')
$DenyTags = @('creation_time', 'location', 'title', 'comment', 'date', 'author', 'copyright', 'encoder_path')

$script:checks = @()
$script:clips = @()
$script:log = ''
$script:root = ''
$script:rootReady = $false
$script:manifestName = 'fixtures-manifest.json'
$script:pendingName = 'fixtures-manifest.pending.json'
$script:verdictName = 'final-verdict.json'
$script:provenance = $null

function Say { param([string]$line) Write-Output $line; if ($script:log -ne '') { Add-Content -LiteralPath $script:log -Value $line } }
function Add-Check {
    param([string]$id, [string]$status, [string]$detail, [string]$kind = 'observed')
    $line = ('{0} [{1}] {2} {3}' -f $status.PadRight(4), $kind.PadRight(10), $id.PadRight(36), $detail)
    $script:checks += [pscustomobject]@{ id = $id; status = $status; kind = $kind; detail = $detail }
    Say $line
}
# Native call with stdout and stderr kept in separate RETAINED files. PS 5.1 turns a
# native stderr line into a terminating NativeCommandError when the preference is Stop,
# so the preference is lowered here only and restored in finally.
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
# Side-effect-free native call for probes whose output is only a version string or a
# git verdict. Nothing is written to disk, so even a refused or dry run creates no files.
function Invoke-Quiet {
    param([string]$Exe, [string[]]$Argv)
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $text = ''
    $rc = -1
    try {
        $captured = & $Exe @Argv 2>&1
        $rc = $LASTEXITCODE
        $text = ($captured | Out-String)
    } catch { $text = 'launch failure: ' + $_.Exception.Message } finally { $ErrorActionPreference = $saved }
    return [pscustomobject]@{ rc = $rc; text = [string]$text }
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
function IntOrMinus {
    param([string]$text)
    if ($text -match '^-?\d+$') { return [int64]::Parse($text) }
    return [int64](-1)
}
function MulOk {
    param([int64]$a, [int64]$b)
    if ($a -eq 0 -or $b -eq 0) { return [pscustomobject]@{ ok = $true; value = [int64]0 } }
    $absA = [Math]::Abs($a)
    $absB = [Math]::Abs($b)
    if (([bigint]$absA * [bigint]$absB) -gt [bigint][int64]::MaxValue) { return [pscustomobject]@{ ok = $false; value = [int64]0 } }
    return [pscustomobject]@{ ok = $true; value = ($a * $b) }
}
function New-TickFacts {
    param([string]$DurationTs, [string]$TimeBase, [int64]$Frames, [int64]$Num, [int64]$Den)
    $res = [pscustomobject]@{ exact = $false; why = ''; ts = [int64](-1); tb = $TimeBase; tbNum = [int64](-1); tbDen = [int64](-1); perFrame = [int64](-1); lhs = [int64](-1); rhs = [int64](-1); frames = $Frames }
    $ts = IntOrMinus ([string]$DurationTs)
    $res.ts = $ts
    if ($ts -lt 0) { $res.why = ('duration_ts is missing or negative (got ' + $DurationTs + '), so the exact container identity cannot be checked'); return $res }
    if ($Frames -le 0) { $res.why = ('frame count must be positive, got ' + $Frames); return $res }
    $tb = ([string]$TimeBase).Split('/')
    if ($tb.Count -ne 2) { $res.why = ('time_base is not num/den: ' + $TimeBase); return $res }
    $tbn = IntOrMinus $tb[0]
    $tbd = IntOrMinus $tb[1]
    if ($tbn -le 0 -or $tbd -le 0) { $res.why = ('time_base parts must be positive: ' + $TimeBase); return $res }
    $res.tbNum = $tbn
    $res.tbDen = $tbd
    # exact seconds are frames*den/num and duration_ts*tbn/tbd, so the integer identity is
    # duration_ts*tbn*num == frames*den*tbd, with every multiplication overflow-checked.
    $m1 = MulOk $ts $tbn
    if (-not $m1.ok) { $res.why = 'overflow in duration_ts*time_base_numerator'; return $res }
    $m2 = MulOk $m1.value $Num
    if (-not $m2.ok) { $res.why = 'overflow in left side times rate numerator'; return $res }
    $m3 = MulOk $Frames $Den
    if (-not $m3.ok) { $res.why = 'overflow in frames*time_base_denominator side'; return $res }
    $m4 = MulOk $m3.value $tbd
    if (-not $m4.ok) { $res.why = 'overflow in right side times time_base_denominator'; return $res }
    $res.lhs = $m2.value
    $res.rhs = $m4.value
    $res.perFrame = [int64](-1)
    if ($ts % $Frames -eq 0) { $res.perFrame = $ts / $Frames }
    $res.exact = ($m2.value -eq $m4.value)
    if ($res.exact) {
        $res.why = ('duration_ts=' + $ts + ' time_base=' + $TimeBase + ' frames=' + $Frames + ' identity ' + $res.lhs + ' == ' + $res.rhs + ' ticks_per_frame=' + $res.perFrame)
    } else {
        $res.why = ('duration_ts=' + $ts + ' time_base=' + $TimeBase + ' frames=' + $Frames + ' identity ' + $res.lhs + ' != ' + $res.rhs)
    }
    return $res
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
        '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,time_base,duration,duration_ts,nb_frames,nb_read_frames',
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
        if ($DenyTags -contains $key -or $key -match '(?i)gps' -or $key -eq 'latitude' -or $key -eq 'longitude') {
            return [pscustomobject]@{ ok = $false; why = ('forbidden tag ' + $key + ' = ' + (Head $value 60)) }
        }
        if ($section -eq 'format' -and $key -eq 'encoder') {
            return [pscustomobject]@{ ok = $false; why = ('muxer encoder tag exposes the build identity: ' + (Head $pair 80)) }
        }
        $allow = if ($section -eq 'stream') { $AllowStreamTags } else { $AllowFormatTags }
        if ($allow -notcontains $key) { return [pscustomobject]@{ ok = $false; why = ('tag outside the allow-list: ' + (Head $pair 80)) } }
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
    $full = [IO.Path]::GetFullPath($full)
    return $full.TrimEnd('\', '/')
}
function Test-RootShape {
    param([string]$Root)
    if ($Root -notmatch '^[A-Za-z]:') { return [pscustomobject]@{ ok = $false; why = ('root did not resolve to a drive-qualified path: ' + $Root) } }
    $segs = $Root.Split([char[]]@('\', '/'), [StringSplitOptions]::RemoveEmptyEntries)
    if ($segs.Count -lt 3) { return [pscustomobject]@{ ok = $false; why = ('refusing a shallow root, need a drive plus two directories: ' + $Root) } }
    return [pscustomobject]@{ ok = $true; why = ('segments=' + $segs.Count) }
}
function Test-RootAllowed {
    param([string]$Root)
    $anchor = $Root
    while ($anchor -and -not (Test-Path -LiteralPath $anchor)) { $anchor = Split-Path -Parent $anchor }
    if (-not $anchor) { return [pscustomobject]@{ ok = $false; why = ('no existing ancestor for ' + $Root) } }
    $dir = Get-Item -LiteralPath $anchor -Force
    while ($dir) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { return [pscustomobject]@{ ok = $false; why = ('refusing an aliased ancestor (junction or symbolic link): ' + $dir.FullName) } }
        if (Test-Path -LiteralPath (Join-Path $dir.FullName '.git')) { return [pscustomobject]@{ ok = $false; why = ('refusing to write inside a git repository (ancestor walk): ' + $dir.FullName) } }
        $dir = $dir.Parent
    }
    $gitCmd = Get-Command $Git -ErrorAction SilentlyContinue
    if (-not $gitCmd) {
        return [pscustomobject]@{ ok = $false; why = 'git is not on PATH, so a mapped or substituted drive cannot be resolved; refusing instead of trusting the text walk' }
    }
    $oldLcAll = $env:LC_ALL
    $env:LC_ALL = 'C'
    $r = Invoke-Quiet -Exe $gitCmd.Source -Argv @('-C', $anchor, 'rev-parse', '--is-inside-work-tree')
    if ($null -ne $oldLcAll) { $env:LC_ALL = $oldLcAll } else { Remove-Item Env:\LC_ALL -ErrorAction SilentlyContinue }
    $out = $r.text.Trim()
    if ($r.rc -eq 128 -and $out -match 'not a git repository') {
        return [pscustomobject]@{ ok = $true; why = 'ancestor walk (no reparse point, no .git) + git rev-parse --is-inside-work-tree (not a repository)' }
    }
    return [pscustomobject]@{ ok = $false; why = ("git guard refused. rc=$($r.rc) text: " + $out) }
}
function New-ManifestObject {
    param([string]$Verdict, [string]$AbortReason)
    $failed = @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count
    $passed = @($script:checks | Where-Object { $_.status -eq 'PASS' }).Count
    $skipped = @($script:checks | Where-Object { $_.status -eq 'SKIP' }).Count
    return [ordered]@{
        schema          = 'aerodirector-b-gui-fixtures/3'
        overall         = $Verdict
        abort_reason    = $AbortReason
        mode            = $(if ($PilotFrames -gt 0) { 'pilot, NOT the delivered pool' } else { 'pool' })
        checks_total    = @($script:checks).Count
        checks_passed   = $passed
        checks_failed   = $failed
        checks_skipped  = $skipped
        observed_pass   = @($script:checks | Where-Object { $_.kind -eq 'observed' -and $_.status -eq 'PASS' }).Count
        arithmetic_pass = @($script:checks | Where-Object { $_.kind -eq 'arithmetic' -and $_.status -eq 'PASS' }).Count
        readback_note   = ('written as ' + $script:pendingName + '; it is copied byte-for-byte to ' + $script:manifestName + ' only if this exact content re-parses and its counters match. If ' + $script:manifestName + ' is absent, verification failed, and ' + $script:verdictName + ' is authoritative')
        checks          = @($script:checks)
        clips           = @($script:clips)
        tool_provenance = $script:provenance
    }
}
function Write-JsonFile {
    param([string]$Path, $Object)
    $json = ($Object | ConvertTo-Json -Depth 8)
    [System.IO.File]::WriteAllText($Path, $json, (New-Object System.Text.UTF8Encoding($false)))
}
# Two-phase truthfulness: write the pending copy, re-parse and compare it, and only then
# write the final manifest whose own counters include the verification result. A manifest
# that cannot be verified never reaches its final name, and nothing is ever overwritten.
function Write-VerdictManifest {
    param([string]$AbortReason = '')
    if (-not $script:rootReady -or $script:root -eq '') { return }
    $final = Join-Path $script:root $script:manifestName
    $pending = Join-Path $script:root $script:pendingName
    if (Test-Path -LiteralPath $final) { return }
    $verdict = 'FAIL'
    if ($AbortReason -eq '' -and @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count -eq 0) { $verdict = 'PASS' }
    if (-not (Test-Path -LiteralPath $pending)) { Write-JsonFile -Path $pending -Object (New-ManifestObject $verdict $AbortReason) }
    $ok = $false
    $detail = 'pending manifest missing'
    if (Test-Path -LiteralPath $pending -PathType Leaf) {
        $back = $null
        try { $back = ConvertFrom-Json (Get-Content -LiteralPath $pending -Raw) } catch { $detail = 'pending manifest did not re-parse: ' + $_.Exception.Message }
        if ($back) {
            $failedNow = @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count
            $ok = ($back.overall -eq $verdict) -and ($back.checks_failed -eq $failedNow) -and ($back.checks_total -eq @($script:checks).Count) -and (@($back.clips).Count -eq @($script:clips).Count) -and (@($back.checks).Count -eq @($script:checks).Count)
            $detail = ('pending re-parsed overall=' + $back.overall + ' checks_total=' + $back.checks_total + ' clips=' + @($back.clips).Count)
        }
    }
    if ($ok) {
        [System.IO.File]::Copy($pending, $final, $false)
        Add-Check 'manifest-pending-verified' 'PASS' $detail
        Add-Check 'manifest-final-written' 'PASS' ($script:manifestName + ' exists only because the pending copy verified; ' + $script:pendingName + ' is kept for inspection')
    } else {
        Add-Check 'manifest-pending-verified' 'FAIL' $detail
        Add-Check 'manifest-final-withheld' 'FAIL' ('final manifest not written because verification failed; only ' + $script:pendingName + ' exists')
    }
}
function Write-FinalVerdict {
    param([string]$AbortReason = '')
    if (-not $script:rootReady -or $script:root -eq '') { return }
    $path = Join-Path $script:root $script:verdictName
    if (Test-Path -LiteralPath $path) { return }
    $failed = @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count
    $verdict = 'FAIL'
    if ($AbortReason -eq '' -and $failed -eq 0) { $verdict = 'PASS' }
    $v = [ordered]@{
        schema         = 'aerodirector-b-gui-fixtures-verdict/1'
        overall        = $verdict
        sentinel       = $(if ($verdict -eq 'PASS') { 'FIXTURES_OVERALL=0' } else { 'FIXTURES_OVERALL=1' })
        abort_reason   = $AbortReason
        mode           = $(if ($PilotFrames -gt 0) { 'pilot, NOT the delivered pool' } else { 'pool' })
        checks_total   = @($script:checks).Count
        checks_passed  = @($script:checks | Where-Object { $_.status -eq 'PASS' }).Count
        checks_failed  = $failed
        checks_skipped = @($script:checks | Where-Object { $_.status -eq 'SKIP' }).Count
        observed_pass  = @($script:checks | Where-Object { $_.kind -eq 'observed' -and $_.status -eq 'PASS' }).Count
        arithmetic_pass = @($script:checks | Where-Object { $_.kind -eq 'arithmetic' -and $_.status -eq 'PASS' }).Count
        manifest       = $script:manifestName
        clips          = @($script:clips | ForEach-Object { $_.file })
        this_file      = 'written last, so it counts every check including both manifest phases'
    }
    Write-JsonFile -Path $path -Object $v
}
function Stop-All {
    param([string]$reason)
    Add-Check 'abort' 'FAIL' $reason 'observed'
    Write-VerdictManifest $reason
    Write-FinalVerdict $reason
    Say 'FIXTURES_OVERALL=1'
    exit 1
}

if ($SelfTest) {
    if ($OutRoot -eq '') { Write-Output '-SelfTest requires -OutRoot for the scratch tree'; exit 1 }
    $script:fp = $Ffprobe
    $scratch = Get-NormalizedRoot $OutRoot
    $shapeS = Test-RootShape -Root $scratch
    if (-not $shapeS.ok) { Write-Output ('selftest scratch refused: ' + $shapeS.why); exit 1 }
    if (Test-Path -LiteralPath $scratch) { Write-Output ('selftest scratch must not exist: ' + $scratch); exit 1 }
    $allowS = Test-RootAllowed -Root $scratch
    if (-not $allowS.ok) { Write-Output ('selftest scratch refused: ' + $allowS.why); exit 1 }
    [void](New-Item -ItemType Directory -Path $scratch)
    $exe = $PSCommandPath
    $childSentinel = Join-Path $scratch 'child-exists'
    [void](New-Item -ItemType Directory -Path $childSentinel)
    Set-Content -LiteralPath (Join-Path $childSentinel 'sentinel.txt') -Value 'x'
    $gitFalse = Join-Path $scratch 'git-false.cmd'
    Set-Content -LiteralPath $gitFalse -Value '@echo false'
    $cases = @(
        [pscustomobject]@{ id = 'selftest-dryrun-no-success-marker'; label = 'dryrun'; argv = @('-DryRun', '-PilotFrames', [string]$SelfTestFrames); root = (Join-Path $scratch 'child-dryrun'); expect = @('FIXTURES_DRYRUN=0'); forbid = @('FIXTURES_OVERALL'); absent = $true; want = 'rc0' },
        [pscustomobject]@{ id = 'selftest-repo-root-refused'; label = 'inrepo'; argv = @('-PilotFrames', [string]$SelfTestFrames); root = (Join-Path (Split-Path -Parent $PSScriptRoot) 'selftest-inrepo-child'); expect = @('inside a git repository'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-git-failure-refused'; label = 'gitfail'; argv = @('-PilotFrames', [string]$SelfTestFrames, '-Git', 'ffprobe.exe'); root = (Join-Path $scratch 'child-gitfail'); expect = @('git guard refused'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-git-false-refused'; label = 'gitfalse'; argv = @('-PilotFrames', [string]$SelfTestFrames, '-Git', $gitFalse); root = (Join-Path $scratch 'child-gitfalse'); expect = @('git guard refused'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-existing-root-refused'; label = 'existing'; argv = @('-PilotFrames', [string]$SelfTestFrames); root = $childSentinel; expect = @('refusing an existing root'); forbid = @('FIXTURES_OVERALL=0'); absent = $false; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-shallow-and-trailing-root-refused'; label = 'shallow'; argv = @('-PilotFrames', [string]$SelfTestFrames); root = 'C:\x\'; expect = @('refusing a shallow root'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-dotdot-collapsed-before-depth-rule'; label = 'dotdot'; argv = @('-PilotFrames', [string]$SelfTestFrames); root = 'C:\a\..\b\'; expect = @('refusing a shallow root'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-aliased-ancestor-refused'; label = 'alias'; argv = @('-PilotFrames', [string]$SelfTestFrames); root = 'C:\ProgramData\Application Data\b-gui-alias-probe\a\b'; expect = @('aliased ancestor'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-bad-repo-sha-rejected'; label = 'badsha'; argv = @('-PilotFrames', [string]$SelfTestFrames, '-RepoSha', 'nope'); root = (Join-Path $scratch 'child-badsha'); expect = @('RepoSha must be a full 40-character'); forbid = @('FIXTURES_OVERALL=0'); absent = $true; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-generation-failure-marked'; label = 'genfail'; argv = @('-PilotFrames', [string]$SelfTestFrames, '-Ffmpeg', 'ffprobe.exe'); root = (Join-Path $scratch 'child-genfail'); expect = @('FIXTURES_OVERALL=1'); forbid = @('FIXTURES_OVERALL=0'); absent = $false; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-probe-failure-marked'; label = 'probefail'; argv = @('-PilotFrames', [string]$SelfTestFrames, '-Ffprobe', 'ffmpeg.exe'); root = (Join-Path $scratch 'child-probefail'); expect = @('probe rc=', 'FIXTURES_OVERALL=1'); forbid = @('FIXTURES_OVERALL=0'); absent = $false; want = 'fail' },
        [pscustomobject]@{ id = 'selftest-positive-pilot-end-to-end'; label = 'positive'; argv = @('-PilotFrames', [string]$SelfTestFrames); root = (Join-Path $scratch 'child-positive'); expect = @('FIXTURES_OVERALL=0', 'manifest-pending-verified', 'manifest-final-written'); forbid = @('FAIL [', 'FIXTURES_OVERALL=1'); absent = $false; want = 'rc0' }
    )
    $tempBaseline = @(Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Filter 'b-gui-*' -ErrorAction SilentlyContinue).Count
    $results = @{}
    foreach ($case in $cases) {
        $r = Invoke-Native -Exe 'powershell.exe' -Argv (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $exe) + $case.argv + @('-OutRoot', $case.root)) -Stdout (Join-Path $scratch ($case.label + '.out')) -Stderr (Join-Path $scratch ($case.label + '.err'))
        $text = $r.stdout + "`n" + $r.stderr
        $results[$case.label] = [pscustomobject]@{ rc = $r.rc; text = $text; root = $case.root }
        $missing = @(); foreach ($e in $case.expect) { if ($text -notmatch [regex]::Escape($e)) { $missing += $e } }
        $leaked = @(); foreach ($f in $case.forbid) { if ($text -match [regex]::Escape($f)) { $leaked += $f } }
        $created = Test-Path -LiteralPath $case.root
        $rcOk = (($case.want -eq 'rc0') -and ($r.rc -eq 0)) -or (($case.want -eq 'fail') -and ($r.rc -ne 0))
        $ok = $rcOk -and (@($missing).Count -eq 0) -and (@($leaked).Count -eq 0) -and (($case.absent -eq $false) -or (-not $created))
        $detail = ('rc=' + $r.rc + ' root_created=' + $created)
        if (@($missing).Count) { $detail += ' missing=' + ($missing -join ',') }
        if (@($leaked).Count) { $detail += ' forbidden_present=' + ($leaked -join ',') }
        Add-Check $case.id $(if ($ok) { 'PASS' } else { 'FAIL' }) ('' + $detail + ' head=' + (Head $text 110))
    }
    $posRoot = $results['positive'].root
    $posMan = Join-Path $posRoot 'pilot-manifest.json'
    $posOk = $false
    $posDetail = 'final pilot manifest missing'; $script:framesOk = $false
    $required = @()
    foreach ($c in @('b-pool-2997-01.mp4', 'b-pool-2997-02.mp4', 'b-pool-2997-03.mp4', 'b-pool-2997-04.mp4', 'b-pool-2997-05.mp4', 'b-grid-48-1001f.mp4', 'b-grid-48-1000f.mp4')) {
        $required += @('gen-', 'rate-', 'frames-', 'dims-', 'duration-us-tolerant-', 'duration-ts-exact-', 'container-ticks-', 'metadata-tags-', 'window-') | ForEach-Object { $_ + $c }
    }
    if (Test-Path -LiteralPath $posMan -PathType Leaf) {
        try {
            $pm = ConvertFrom-Json (Get-Content -LiteralPath $posMan -Raw)
            $have = @{}
            foreach ($chk in @($pm.checks)) { $have[$chk.id] = $chk.status }
            $absent = @($required | Where-Object { -not $have.ContainsKey($_) })
            $skippedRequired = @($required | Where-Object { ($have.ContainsKey($_) -and $have[$_] -eq 'SKIP') -and (-not $_.StartsWith('window-')) })
            $badStatus = @($have.Keys | Where-Object { $have[$_] -notin @('PASS', 'SKIP') })
            $verPath = Join-Path $posRoot 'pilot-final-verdict.json'
            $verOk = $false
            $verTxt = 'final verdict missing'
            if (Test-Path -LiteralPath $verPath -PathType Leaf) {
                $pv = ConvertFrom-Json (Get-Content -LiteralPath $verPath -Raw)
                $verOk = ($pv.overall -eq 'PASS') -and ($pv.checks_failed -eq 0) -and ($pv.sentinel -eq 'FIXTURES_OVERALL=0') -and (@($pv.clips).Count -eq 7)
                $verTxt = ('verdict overall=' + $pv.overall + ' checks_total=' + $pv.checks_total + ' skipped=' + $pv.checks_skipped + ' clips=' + @($pv.clips).Count)
            }
            $posOk = ($pm.overall -eq 'PASS') -and ($pm.checks_failed -eq 0) -and (@($absent).Count -eq 0) -and (@($skippedRequired).Count -eq 0) -and (@($badStatus).Count -eq 0) -and $verOk
            $posDetail = ('overall=' + $pm.overall + ' checks_total=' + $pm.checks_total + ' skipped=' + $pm.checks_skipped + ' required_present=' + (@($required).Count - @($absent).Count) + '/' + @($required).Count + ' skipped_required=' + (@($skippedRequired) -join ',') + ' bad_status=' + (@($badStatus) -join ',') + ' ' + $verTxt)
            $wrongFrames = @($pm.clips | Where-Object { $_.frames -ne $SelfTestFrames }).Count
            $script:framesOk = ($wrongFrames -eq 0) -and (@($pm.clips).Count -eq 7)
        } catch { $posDetail = 'pilot manifest did not re-parse: ' + $_.Exception.Message }
    }
    Add-Check 'selftest-positive-run-exercised-every-clip-check' $(if ($posOk) { 'PASS' } else { 'FAIL' }) $posDetail
    Add-Check 'selftest-positive-run-used-a-frame-count-that-exercises-ticks' $(if ($SelfTestFrames % 3 -ne 0 -and $script:framesOk) { 'PASS' } else { 'FAIL' }) ('pilot_frames=' + $SelfTestFrames + ' frames_ok=' + $script:framesOk)
    $genRoot = $results['genfail'].root
    $genErrLog = Join-Path $genRoot 'gen-b-pool-2997-01.mp4.stderr.log'
    $stderrKept = (Test-Path -LiteralPath $genErrLog -PathType Leaf) -and ((Get-Item -LiteralPath $genErrLog).Length -gt 0)
    $genMan = Join-Path $genRoot 'pilot-manifest.json'
    $genVerdict = 'missing'
    $genFailedIds = ''
    if (Test-Path -LiteralPath $genMan) {
        try {
            $gm = ConvertFrom-Json (Get-Content -LiteralPath $genMan -Raw)
            $genVerdict = [string]$gm.overall
            $genFailedIds = (($gm.checks | Where-Object { $_.status -eq 'FAIL' } | ForEach-Object { $_.id }) -join ',')
        } catch { $genVerdict = 'unparsable' }
    }
    Add-Check 'selftest-failed-run-keeps-native-stderr-and-a-fail-verdict' $(if ($stderrKept -and $genVerdict -eq 'FAIL' -and $genFailedIds -match 'gen-') { 'PASS' } else { 'FAIL' }) ('stderr_log=' + $stderrKept + ' manifest_overall=' + $genVerdict + ' failed_ids=' + $genFailedIds)
    $sentTxt = [string](Get-Content -LiteralPath (Join-Path $childSentinel 'sentinel.txt') -Raw)
    $wroteAny = (Test-Path -LiteralPath (Join-Path $childSentinel 'pilot.log')) -or (Test-Path -LiteralPath (Join-Path $childSentinel 'pilot-manifest.json')) -or (Test-Path -LiteralPath (Join-Path $childSentinel 'pilot-manifest.pending.json')) -or (Test-Path -LiteralPath (Join-Path $childSentinel 'pilot-final-verdict.json'))
    Add-Check 'selftest-existing-root-sentinel-untouched' $(if ($sentTxt.StartsWith('x') -and -not $wroteAny -and $results['existing'].rc -ne 0) { 'PASS' } else { 'FAIL' }) ('sentinel_kept=' + $sentTxt.StartsWith('x') + ' wrote_into_root=' + $wroteAny)
    Add-Check 'selftest-refused-repo-root-wrote-no-manifest' $(if (-not (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $PSScriptRoot) 'selftest-inrepo-child'))) { 'PASS' } else { 'FAIL' }) 'in-repo child root must not exist at all'
    $dryRoot = $results['dryrun'].root
    $tempNow = @(Get-ChildItem -LiteralPath ([IO.Path]::GetTempPath()) -Filter 'b-gui-*' -ErrorAction SilentlyContinue).Count
    Add-Check 'selftest-dryrun-and-refusals-created-no-temp-scratch' $(if ((-not (Test-Path -LiteralPath $dryRoot)) -and $tempNow -le $tempBaseline) { 'PASS' } else { 'FAIL' }) ('dry_root_created=' + (Test-Path -LiteralPath $dryRoot) + ' temp_before=' + $tempBaseline + ' temp_after=' + $tempNow)
    $rel = Get-NormalizedRoot 'a\b'
    $trail = Get-NormalizedRoot 'C:\x\'
    $dot = Get-NormalizedRoot 'C:\dev\a\..\b\'
    $trailShape = Test-RootShape -Root $trail
    $dotShape = Test-RootShape -Root $dot
    Add-Check 'selftest-path-rules-normalize-before-depth' $(if ($rel -match '^[A-Za-z]:\\' -and $trail -eq 'C:\x' -and $dot -eq 'C:\dev\b' -and (-not $trailShape.ok) -and $dotShape.ok) { 'PASS' } else { 'FAIL' }) ('relative=' + $rel + ' trailing=' + $trail + ' dotdot=' + $dot + ' trailing_reason=' + $trailShape.why)
    $badParse = Parse-ProbeJson -Text 'this is not json' -Bytes 16
    $noStream = Parse-ProbeJson -Text '{"streams":[]}' -Bytes 15
    Add-Check 'selftest-invalid-probe-json-is-caught' $(if ((-not $badParse.ok) -and ($badParse.why -match 'invalid JSON')) { 'PASS' } else { 'FAIL' }) $badParse.why
    Add-Check 'selftest-probe-without-video-stream-rejected' $(if ((-not $noStream.ok) -and ($noStream.why -match 'no video stream')) { 'PASS' } else { 'FAIL' }) $noStream.why
    $neg = Micros '-40.040000'
    $na = Micros 'N/A'
    Add-Check 'selftest-negative-and-unparsable-durations-rejected' $(if ($neg -lt 0 -and $na -lt 0) { 'PASS' } else { 'FAIL' }) ('negative=' + $neg + ' unparsable=' + $na)
    $ticks = New-TickFacts -DurationTs '256256' -TimeBase '1/12288' -Frames 1001 -Num 48 -Den 1
    $ticksBad = New-TickFacts -DurationTs '-7' -TimeBase '1/12288' -Frames 1001 -Num 48 -Den 1
    $ticksOver = New-TickFacts -DurationTs ([string][int64]::MaxValue) -TimeBase '1/30000' -Frames 1200 -Num 30000 -Den 1001
    Add-Check 'selftest-tick-identity-accepts-a-real-48fps-clip' $(if ($ticks.exact) { 'PASS' } else { 'FAIL' }) ($ticks.why)
    Add-Check 'selftest-tick-identity-rejects-bad-overflow-and-negative-inputs' $(if ((-not $ticksBad.exact) -and (-not $ticksOver.exact) -and ($ticksOver.why -match 'overflow')) { 'PASS' } else { 'FAIL' }) ('negative=' + $ticksBad.why + ' maxvalue=' + $ticksOver.why)
    $tagDir = Join-Path $scratch 'tags'
    [void](New-Item -ItemType Directory -Path $tagDir)
    $ff = (Get-Command $Ffmpeg).Source
    $base = @('-hide_banner', '-n', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=48/1', '-frames:v', '8', '-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p', '-an')
    $cleanClip = Join-Path $tagDir 'clean.mp4'
    $taggedClip = Join-Path $tagDir 'tagged.mp4'
    $muxClip = Join-Path $tagDir 'muxer-tagged.mp4'
    $r1 = Invoke-Native -Exe $ff -Argv ($base + @('-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', $cleanClip)) -Stdout (Join-Path $tagDir 'clean.out') -Stderr (Join-Path $tagDir 'clean.err')
    $r2 = Invoke-Native -Exe $ff -Argv ($base + @('-metadata', 'creation_time=2026-10-09T00:00:00.000000Z', '-metadata', 'comment=synthetic-tagged-control', $taggedClip)) -Stdout (Join-Path $tagDir 'tagged.out') -Stderr (Join-Path $tagDir 'tagged.err')
    $r3 = Invoke-Native -Exe $ff -Argv ($base + @('-map_metadata', '-1', $muxClip)) -Stdout (Join-Path $tagDir 'muxer.out') -Stderr (Join-Path $tagDir 'muxer.err')
    $p1 = Get-Probe -Path $cleanClip -Stdout (Join-Path $tagDir 'clean.probe.out') -Stderr (Join-Path $tagDir 'clean.probe.err')
    $p2 = Get-Probe -Path $taggedClip -Stdout (Join-Path $tagDir 'tagged.probe.out') -Stderr (Join-Path $tagDir 'tagged.probe.err')
    $p3t = Get-Probe -Path $muxClip -Stdout (Join-Path $tagDir 'muxer.probe.out') -Stderr (Join-Path $tagDir 'muxer.probe.err')
    $t1 = if ($p1.ok) { Test-ClipTags (Get-TagPairs $p1) } else { [pscustomobject]@{ ok = $false; why = $p1.why } }
    $t2 = if ($p2.ok) { Test-ClipTags (Get-TagPairs $p2) } else { [pscustomobject]@{ ok = $false; why = $p2.why } }
    $t3 = if ($p3t.ok) { Test-ClipTags (Get-TagPairs $p3t) } else { [pscustomobject]@{ ok = $false; why = $p3t.why } }
    Add-Check 'selftest-clean-clip-tags-are-inspected' $(if ($r1.rc -eq 0 -and $t1.ok) { 'PASS' } else { 'FAIL' }) $t1.why
    Add-Check 'selftest-tagged-clip-metadata-is-rejected' $(if ($r2.rc -eq 0 -and (-not $t2.ok) -and ($t2.why -match 'creation_time')) { 'PASS' } else { 'FAIL' }) $t2.why
    Add-Check 'selftest-muxer-encoder-tag-is-rejected' $(if ($r3.rc -eq 0 -and (-not $t3.ok) -and ($t3.why -match 'muxer encoder tag')) { 'PASS' } else { 'FAIL' }) $t3.why
    $stripped = Invoke-Quiet -Exe $script:fp -Argv @('-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'json', $cleanClip)
    $t4 = [pscustomobject]@{ ok = $false; why = 'stripped probe did not run' }
    if ($stripped.rc -eq 0) { $o4 = ConvertFrom-Json $stripped.text; $t4 = Test-ClipTags (Get-TagPairs ([pscustomobject]@{ obj = $o4; stream = @($o4.streams)[0] })) }
    Add-Check 'selftest-omitted-tag-sections-cannot-pass' $(if ($stripped.rc -eq 0 -and (-not $t4.ok)) { 'PASS' } else { 'FAIL' }) $t4.why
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
if ($pilot) {
    $script:manifestName = 'pilot-manifest.json'
    $script:pendingName = 'pilot-manifest.pending.json'
    $script:verdictName = 'pilot-final-verdict.json'
}
if (Test-Path -LiteralPath $root) { Stop-All ('refusing an existing root: ' + $root + ' - every run owns a fresh empty directory and never overwrites') }
$guard = Test-RootAllowed -Root $root
if (-not $guard.ok) { Stop-All $guard.why }

$ffCmd = Get-Command $Ffmpeg -ErrorAction SilentlyContinue
$fpCmd = Get-Command $Ffprobe -ErrorAction SilentlyContinue
if (-not $ffCmd) { Stop-All ('ffmpeg not found on PATH: ' + $Ffmpeg + ' - no download is performed') }
if (-not $fpCmd) { Stop-All ('ffprobe not found on PATH: ' + $Ffprobe + ' - no download is performed') }
$verF = Invoke-Quiet -Exe $ffCmd.Source -Argv @('-hide_banner', '-version')
$verP = Invoke-Quiet -Exe $fpCmd.Source -Argv @('-hide_banner', '-version')
if ($verF.rc -ne 0 -or $verP.rc -ne 0) { Stop-All ('tool version probe failed: ffmpeg rc=' + $verF.rc + ' ffprobe rc=' + $verP.rc) }
$script:provenance = [ordered]@{
    git_program     = (Get-Command $Git -ErrorAction SilentlyContinue).Source
    ffmpeg_program  = $ffCmd.Source
    ffprobe_program = $fpCmd.Source
    ffmpeg_version  = @($verF.text -split "\r?\n")[0]
    ffprobe_version = @($verP.text -split "\r?\n")[0]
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
    $recheck = Test-RootAllowed -Root $root
    if (-not $recheck.ok) { Stop-All ('the created root failed the repository check: ' + $recheck.why) }
    $script:rootReady = $true
    $script:log = Join-Path $root $(if ($pilot) { 'pilot.log' } else { 'make-b-gui-fixtures.log' })
}
Say ('start_utc=' + (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))
Say ('mode=' + $(if ($pilot) { 'pilot' } else { 'pool' }) + ' root=' + $root)
Say ('ffmpeg=' + $script:provenance.ffmpeg_version + ' at ' + $ffCmd.Source)
Say ('ffprobe=' + $script:provenance.ffprobe_version + ' at ' + $fpCmd.Source)
Say ('root_guard=' + $guard.why)
Say 'cleanup=none this script never deletes or replaces any file'
Say 'side_effects=media, logs and two manifest files inside the fresh root only; no temporary scratch is created in any mode'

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
    Add-Check ('duration-us-tolerant-' + $s.file) $(if ($durOk) { 'PASS' } else { 'FAIL' }) ('rounded probe duration: probe_us=' + $us + ' frames*den*1e6=' + $rhs + ' scaled_abs_delta=' + [Math]::Abs($lhs - $rhs) + ' tolerance=2*' + $s.num + ' (tolerant on purpose; duration-ts-exact is the strict one)')
    $decoded = IntOrMinus ([string]$st.nb_read_frames)
    $tfSpec = New-TickFacts -DurationTs ([string]$st.duration_ts) -TimeBase ([string]$st.time_base) -Frames ([int64]$s.frames) -Num ([int64]$s.num) -Den ([int64]$s.den)
    Add-Check ('duration-ts-exact-' + $s.file) $(if ($tfSpec.exact) { 'PASS' } else { 'FAIL' }) ('integer container ticks against the requested count: ' + $tfSpec.why)
    $tfDec = New-TickFacts -DurationTs ([string]$st.duration_ts) -TimeBase ([string]$st.time_base) -Frames $decoded -Num ([int64]$s.num) -Den ([int64]$s.den)
    Add-Check ('container-ticks-' + $s.file) $(if ($tfDec.exact -and $tfDec.perFrame -gt 0) { 'PASS' } else { 'FAIL' }) ('decoded frame count against the integer ticks: ' + $tfDec.why)
    $pairs = Get-TagPairs $pr
    $tags = Test-ClipTags $pairs
    Add-Check ('metadata-tags-' + $s.file) $(if ($tags.ok) { 'PASS' } else { 'FAIL' }) $tags.why
    $longOk = ($decoded -ge 0) -and (($decoded * [int64]$s.den) -ge ([int64]$MinClipSeconds * [int64]$s.num))
    if ($pilot) {
        Add-Check ('window-' + $s.file) 'SKIP' ('decoded ' + $decoded + ' frames at pilot size; the delivered pool is ' + $PoolFrames + ' frames') 'observed'
    } elseif ($longOk) {
        Add-Check ('window-' + $s.file) 'PASS' ('decoded nb_read_frames ' + $decoded + ' x ' + $s.den + ' >= ' + $MinClipSeconds + ' s x ' + $s.num + ', so 3/5/8 s windows plus both 4 s edge penalties fit') 'observed'
    } else {
        Add-Check ('window-' + $s.file) 'FAIL' ('decoded ' + $decoded + ' frames is shorter than the window plus edge requirement') 'observed'
    }
    $clipFlicks = [int64]$s.frames * $flicks[$rateTxt]
    $script:clips += [pscustomobject]@{
        group = $s.group; file = $s.file; pattern = $pattern; ffmpeg_argv = $argv; rate = $rateTxt; frames = $s.frames
        hue_degrees = $s.hue; clip_flicks = $clipFlicks; sha256 = (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash
        bytes = (Get-Item -LiteralPath $out).Length; tags_inspected = $pairs
        probe_codec = $st.codec_name; probe_pix_fmt = $st.pix_fmt; probe_size = ($st.width.ToString() + 'x' + $st.height.ToString())
        probe_r_frame_rate = $st.r_frame_rate; probe_avg_frame_rate = $st.avg_frame_rate; probe_time_base = $st.time_base
        probe_duration_ts = $tfDec.ts; probe_ticks_per_frame = $tfDec.perFrame; container_tick_identity = $tfDec.lhs; container_tick_expected = $tfDec.rhs
        container_tick_identity_for_requested = $tfSpec.lhs; container_tick_expected_for_requested = $tfSpec.rhs
        probe_nb_frames = $st.nb_frames; probe_nb_read_frames = $st.nb_read_frames; probe_duration_us = $us
    }
}

if ($DryRun) {
    $bad = @($script:checks | Where-Object { $_.status -ne 'PASS' }).Count
    Say ('dryrun_checks_total=' + @($script:checks).Count + ' dryrun_checks_failed=' + $bad + ' media_not_generated=1 manifest_not_written=1 files_created=0')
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
    Add-Check 'pool-total-gt-150s' 'SKIP' 'pilot mode: the delivered pool is not being sized here' 'observed'
    Add-Check 'pool-batch-headroom' 'SKIP' 'pilot mode: the delivered pool is not being sized here' 'arithmetic'
} else {
    Add-Check 'pool-total-gt-150s' $(if ($matched -gt $sought) { 'PASS' } else { 'FAIL' }) ('decoded pool frames=' + $poolFrames + '; frames*den=' + $matched + ' > 150s*num=' + $sought) 'observed'
    Add-Check 'pool-batch-headroom' $(if (@($pool).Count * $CandidatesPerSource -ge $BatchLimit) { 'PASS' } else { 'FAIL' }) ('' + (@($pool).Count * $CandidatesPerSource) + ' candidate slots >= BatchLimit ' + $BatchLimit + ' (constant arithmetic, not a measured plan)') 'arithmetic'
}

Write-VerdictManifest
Write-FinalVerdict
$failed = @($script:checks | Where-Object { $_.status -eq 'FAIL' }).Count
$observed = @($script:checks | Where-Object { $_.kind -eq 'observed' -and $_.status -eq 'PASS' }).Count
$arithmetic = @($script:checks | Where-Object { $_.kind -eq 'arithmetic' -and $_.status -eq 'PASS' }).Count
$skipped = @($script:checks | Where-Object { $_.status -eq 'SKIP' }).Count
Say ('checks_total=' + @($script:checks).Count + ' observed_pass=' + $observed + ' arithmetic_pass=' + $arithmetic + ' skipped=' + $skipped + ' checks_failed=' + $failed)
Say ('authoritative_sentinel_root=' + $root)
if ($failed -gt 0) { Say 'FIXTURES_OVERALL=1'; exit 1 }
Say 'FIXTURES_OVERALL=0'
exit 0
