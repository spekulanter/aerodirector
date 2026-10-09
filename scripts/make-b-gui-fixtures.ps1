<#
    Synthetic fixture pool for the pending B native GUI rows (no owner footage).
    Fixed lavfi patterns only, exact integer frame counts, ffprobe verified with
    integer/rational arithmetic. Writes outside the repo, never overwrites,
    never deletes, and runs no product code. See docs/b-gui-fixtures.md.
#>
param(
    [Parameter(Mandatory = $true)][string]$OutRoot,
    [string]$Ffmpeg = 'ffmpeg.exe',
    [string]$Ffprobe = 'ffprobe.exe',
    [string]$RepoSha = '',
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'

$FlicksPerSecond = [int64]705600000   # aero-core/src/time.rs:19
$ManualFallbackFlicks = [int64]23543520  # the hardcoded grid the 48/1 pair must differ from
$Width = 1920
$Height = 1080
$DropNum = 30000; $DropDen = 1001      # footage rate == sequence rate
$IntNum = 48; $IntDen = 1
$PoolFrames = [int64]1200
$PoolClips = 5
$Hues = @(0, 72, 144, 216, 288)
$BatchLimit = 50                       # MAX_BATCH_COMMANDS, aero-core/src/history.rs:81
$CandidatesPerSource = 12              # rank_candidates cap, crates/aero-analysis/src/lib.rs:517-521
$MinClipSeconds = 20                   # 3/5/8 s windows plus the 4 s edge penalties

$script:checks = @()
$script:log = ''
$script:fp = $Ffprobe

function Say { param([string]$line) Write-Output $line; if ($script:log -ne '') { Add-Content -LiteralPath $script:log -Value $line } }
function Add-Check {
    param([string]$id, [string]$status, [string]$detail)
    $line = ('{0} {1} {2}' -f $status.PadRight(4), $id.PadRight(42), $detail)
    $script:checks += [pscustomobject]@{ id = $id; status = $status; detail = $detail }
    Say $line
}
function Stop-All { param([string]$reason) Add-Check 'abort' 'FAIL' $reason; Say 'FIXTURES_OVERALL=1'; exit 1 }
function Gcd { param([int64]$a, [int64]$b) while ($b -ne 0) { $t = $b; $b = $a % $b; $a = $t }; return [Math]::Abs($a) }
function Micros {
    param([string]$text)
    if ([string]::IsNullOrWhiteSpace($text) -or $text -notmatch '^-?\d+(\.\d+)?$') { return [int64](-1) }
    $p = $text.TrimStart('-').Split('.')
    $w = [int64]::Parse($p[0])
    $f = '000000'
    if ($p.Length -gt 1) { $f = $p[1].PadRight(6, '0').Substring(0, 6) }
    return ($w * 1000000 + [int64]::Parse($f))
}
function Get-Probe {
    param([string]$path)
    $argv = @('-v', 'error', '-select_streams', 'v:0', '-count_frames',
        '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,time_base,nb_frames,nb_read_frames,duration',
        '-show_entries', 'format=duration,nb_streams', '-of', 'json', $path)
    $raw = (& $script:fp @argv 2>&1) | Out-String
    if ($LASTEXITCODE -ne 0) { return $null }
    $o = ConvertFrom-Json $raw
    if (@($o.streams).Count -lt 1) { return $null }
    return [pscustomobject]@{ json = $raw; obj = $o; stream = @($o.streams)[0] }
}

$spec = @()
for ($i = 1; $i -le $PoolClips; $i++) {
    $tag = ('{0:D2}' -f $i)
    $spec += [pscustomobject]@{ group = 'pool-2997'; file = ('b-pool-2997-' + $tag + '.mp4'); num = $DropNum; den = $DropDen; frames = $PoolFrames; hue = $Hues[$i - 1] }
}
$spec += [pscustomobject]@{ group = 'grid-48'; file = 'b-grid-48-1001f.mp4'; num = $IntNum; den = $IntDen; frames = [int64]1001; hue = 0 }
$spec += [pscustomobject]@{ group = 'grid-48'; file = 'b-grid-48-1000f.mp4'; num = $IntNum; den = $IntDen; frames = [int64]1000; hue = 180 }

if (-not (Get-Command $Ffmpeg -ErrorAction SilentlyContinue)) { Stop-All ('ffmpeg not found on PATH: ' + $Ffmpeg + ' (no download is performed)') }
if (-not (Get-Command $Ffprobe -ErrorAction SilentlyContinue)) { Stop-All ('ffprobe not found on PATH: ' + $Ffprobe + ' (no download is performed)') }
$verLine = @(& $Ffmpeg -hide_banner -version 2>&1 | Select-Object -First 1)[0]

$root = [System.IO.Path]::GetFullPath($OutRoot)
if ($root.Split('\').Count -lt 3) { Stop-All ('refusing a shallow root: ' + $root) }
$anchor = $root
while ($anchor -and -not (Test-Path -LiteralPath $anchor)) { $anchor = Split-Path -Parent $anchor }
$probeDir = Get-Item -LiteralPath $anchor
$insideRepo = $false
while ($probeDir) { if (Test-Path -LiteralPath (Join-Path $probeDir.FullName '.git')) { $insideRepo = $true; break }; $probeDir = $probeDir.Parent }
if ($insideRepo) { Stop-All ('refusing to write inside a git repository: ' + $root) }
if (Test-Path -LiteralPath $root -PathType Container) {
    if (@(Get-ChildItem -LiteralPath $root -Force).Count -gt 0) { Stop-All ('refusing a non-empty root (never overwrites): ' + $root) }
} elseif (Test-Path -LiteralPath $root) {
    Stop-All ('refusing: the root exists and is not a container: ' + $root)
} elseif ($DryRun) {
    Say ('dry-run: would create ' + $root)
} else {
    [void](New-Item -ItemType Directory -Path $root)
}
if (-not $DryRun) { $script:log = Join-Path $root 'make-b-gui-fixtures.log' }
Say ('start_utc=' + (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))
Say ('tool=' + $verLine)
Say ('root=' + $root)
Say ('cleanup=none this script never deletes or replaces any file')

$flicks = @{}
foreach ($g in @(@{ n = $DropNum; d = $DropDen }, @{ n = $IntNum; d = $IntDen })) {
    $per = [int64]$FlicksPerSecond * [int64]$g.d
    $ok = ($per % [int64]$g.n) -eq 0
    $flicks[($g.n.ToString() + '/' + $g.d.ToString())] = if ($ok) { $per / [int64]$g.n } else { [int64](-1) }
    Add-Check ('flick-exact-' + $g.n + '-' + $g.d) $(if ($ok) { 'PASS' } else { 'FAIL' }) ('one frame of ' + $g.n + '/' + $g.d + ' = ' + $flicks[($g.n.ToString() + '/' + $g.d.ToString())] + ' flicks')
}
Add-Check 'grid-rate-not-fallback' $(if ($flicks['48/1'] -ne $ManualFallbackFlicks) { 'PASS' } else { 'FAIL' }) ('F(48/1)=' + $flicks['48/1'] + ' F(30000/1001)=' + $flicks['30000/1001'] + ' fallback=' + $ManualFallbackFlicks)
Add-Check 'grid-coprime' $(if ((Gcd 1001 1000) -eq 1) { 'PASS' } else { 'FAIL' }) 'gcd(1001,1000)=1 so the clip-gcd grid is exactly one 48/1 frame'

$clips = @()
foreach ($s in $spec) {
    $out = Join-Path $root $s.file
    if (Test-Path -LiteralPath $out) { Stop-All ('refusing to overwrite an existing file: ' + $out) }
    $pattern = ('testsrc2=size={0}x{1}:rate={2}/{3},hue=h={4}' -f $Width, $Height, $s.num, $s.den, $s.hue)
    $genLog = Join-Path $root ('gen-' + $s.file + '.log')
    $argv = @('-hide_banner', '-n', '-v', 'error', '-f', 'lavfi', '-i', $pattern,
        '-frames:v', [string]$s.frames, '-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p',
        '-an', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', $out)
    if ($DryRun) { Say ('dry-run: ' + ($argv -join ' ')); continue }
    $t0 = Get-Date
    (& $Ffmpeg @argv 2>&1) | Out-File -LiteralPath $genLog -Encoding utf8
    $code = $LASTEXITCODE
    $sec = [int][Math]::Round(((Get-Date) - $t0).TotalSeconds)
    $ok = ($code -eq 0) -and (Test-Path -LiteralPath $out -PathType Leaf) -and ((Get-Item -LiteralPath $out).Length -gt 0)
    Add-Check ('gen-' + $s.file) $(if ($ok) { 'PASS' } else { 'FAIL' }) ('exit=' + $code + ' seconds=' + $sec)
    if (-not $ok) { Stop-All ('generation failed for ' + $s.file) }
    $pr = Get-Probe $out
    if ($null -eq $pr) { Stop-All ('ffprobe failed for ' + $s.file) }
    $st = $pr.stream
    $rateTxt = ($s.num.ToString() + '/' + $s.den.ToString())
    Add-Check ('rate-' + $s.file) $(if ($st.r_frame_rate -eq $rateTxt -and $st.avg_frame_rate -eq $rateTxt) { 'PASS' } else { 'FAIL' }) ('r=' + $st.r_frame_rate + ' avg=' + $st.avg_frame_rate + ' expected=' + $rateTxt)
    $framesOk = ($st.nb_frames -eq $s.frames) -and ($st.nb_read_frames -eq $s.frames)
    Add-Check ('frames-' + $s.file) $(if ($framesOk) { 'PASS' } else { 'FAIL' }) ('nb_frames=' + $st.nb_frames + ' nb_read_frames=' + $st.nb_read_frames + ' expected=' + $s.frames)
    $dimsOk = ($st.width -eq $Width) -and ($st.height -eq $Height) -and ($st.pix_fmt -eq 'yuv420p') -and ($st.codec_name -eq 'mpeg4')
    Add-Check ('dims-' + $s.file) $(if ($dimsOk) { 'PASS' } else { 'FAIL' }) ($st.codec_name + ' ' + $st.width + 'x' + $st.height + ' ' + $st.pix_fmt)
    $us = Micros ([string]$st.duration)
    $lhs = $us * [int64]$s.num
    $rhs = [int64]$s.frames * [int64]$s.den * [int64]1000000
    $durOk = ($us -ge 0) -and ([Math]::Abs($lhs - $rhs) -le ([int64]2 * [int64]$s.num))
    Add-Check ('duration-' + $s.file) $(if ($durOk) { 'PASS' } else { 'FAIL' }) ('probe_us=' + $us + ' frames*den*1e6=' + $rhs + ' scaled_delta=' + [Math]::Abs($lhs - $rhs))
    $clipFlicks = [int64]$s.frames * $flicks[($s.num.ToString() + '/' + $s.den.ToString())]
    $latOk = $clipFlicks -gt 0 -and ($clipFlicks % $flicks[($s.num.ToString() + '/' + $s.den.ToString())]) -eq 0
    Add-Check ('lattice-' + $s.file) $(if ($latOk) { 'PASS' } else { 'FAIL' }) ('clip = ' + $clipFlicks + ' flicks = ' + $s.frames + ' frames at ' + $s.num + '/' + $s.den)
    $longOk = ([int64]$s.frames * [int64]$s.den) -ge ([int64]$MinClipSeconds * [int64]$s.num)
    Add-Check ('window-' + $s.file) $(if ($longOk) { 'PASS' } else { 'FAIL' }) ('length >= ' + $MinClipSeconds + ' s so 3/5/8 s windows and both 4 s edge penalties fit')
    $noTs = (-not $pr.json.Contains('creation_time')) -and (-not $pr.json.Contains('GPS'))
    Add-Check ('metadata-clean-' + $s.file) $(if ($noTs) { 'PASS' } else { 'FAIL' }) 'probe json carries no creation_time or GPS key'
    $sha = (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash
    $clips += [pscustomobject]@{
        group = $s.group; file = $s.file; pattern = $pattern; rate = ($s.num.ToString() + '/' + $s.den.ToString()); frames = $s.frames
        hue_degrees = $s.hue; clip_flicks = $clipFlicks; sha256 = $sha; bytes = (Get-Item -LiteralPath $out).Length
        probe_codec = $st.codec_name; probe_pix_fmt = $st.pix_fmt; probe_size = ($st.width.ToString() + 'x' + $st.height.ToString())
        probe_r_frame_rate = $st.r_frame_rate; probe_avg_frame_rate = $st.avg_frame_rate; probe_time_base = $st.time_base
        probe_nb_frames = $st.nb_frames; probe_nb_read_frames = $st.nb_read_frames; probe_duration_us = $us
    }
}

if ($DryRun) { Say 'FIXTURES_OVERALL=0'; exit 0 }

$unique = @($clips | Select-Object -ExpandProperty sha256 | Sort-Object -Unique).Count
Add-Check 'distinct-content' $(if ($unique -eq $clips.Count) { 'PASS' } else { 'FAIL' }) ('' + $unique + ' of ' + $clips.Count + ' clips have a unique SHA-256')
$pool = @($clips | Where-Object { $_.group -eq 'pool-2997' })
$poolFrames = [int64]0
foreach ($c in $pool) { $poolFrames += [int64]$c.frames }
$matched = $poolFrames * [int64]$DropDen
$sought = [int64]150 * [int64]$DropNum
Add-Check 'pool-total-gt-150s' $(if ($matched -gt $sought) { 'PASS' } else { 'FAIL' }) ('pool frames=' + $poolFrames + ' so seconds=' + $poolFrames + '*' + $DropDen + '/' + $DropNum + '; ' + $matched + ' > ' + $sought)
Add-Check 'pool-batch-headroom' $(if (@($pool).Count * $CandidatesPerSource -ge $BatchLimit) { 'PASS' } else { 'FAIL' }) ('' + (@($pool).Count * $CandidatesPerSource) + ' candidate slots >= BatchLimit ' + $BatchLimit)

$manifest = [ordered]@{
    schema                 = 'aerodirector-b-gui-fixtures/1'
    generated_utc          = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    repository_sha         = $RepoSha
    generator              = 'scripts/make-b-gui-fixtures.ps1'
    tool                   = $verLine
    fixture_root           = $root
    asset_placement        = 'outside the repository; only this manifest and the logs are text'
    media_kind             = 'synthetic lavfi only: no owner footage was read, copied or referenced'
    clips                  = $clips
    pool_total_frames      = $poolFrames
    flicks_per_frame       = $flicks
    analysis_prerequisites = [ordered]@{
        window_seconds          = @(3, 5, 8)
        score_threshold         = 350
        candidates_per_source   = $CandidatesPerSource
        batch_limit             = $BatchLimit
        min_clip_seconds        = $MinClipSeconds
        quality_thresholds      = 'mean_luma >= 55, clipped_per_mille <= 30, sharpness >= 18, 2 <= motion <= 45, minus 320 inside 4 s of either end (crates/aero-analysis/src/lib.rs quality/rank_candidates)'
        pattern_provenance      = 'testsrc2 is the pattern the analysis integration test and the B.1 review run used to produce candidates'
        measured_by_this_script = $false
        note                    = 'ffprobe proves rate, frame count and duration only; it cannot prove analyzer scores, proxy generation or any GUI outcome'
    }
    not_proven             = @('analysis produced candidates', 'One Tap or regeneration ran', 'any GUI, CDP or UIA interaction', 'proxy or render caching')
}
$json = $manifest | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText((Join-Path $root 'fixtures-manifest.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
Add-Check 'manifest-written' 'PASS' 'fixtures-manifest.json (UTF-8 without BOM) holds only synthetic facts'
$failed = @($script:checks | Where-Object { $_.status -ne 'PASS' }).Count
Say ('checks_total=' + @($script:checks).Count + ' checks_failed=' + $failed)
if ($failed -gt 0) { Say 'FIXTURES_OVERALL=1'; exit 1 }
Say 'FIXTURES_OVERALL=0'
exit 0
