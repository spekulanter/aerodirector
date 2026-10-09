# B native GUI synthetic fixtures

`scripts/make-b-gui-fixtures.ps1` pre-generates the synthetic clip pool the pending B native GUI
rows need, so those rows no longer wait on owner footage. It writes media outside the repository,
verifies every clip with `ffprobe`, and records only synthetic facts. It runs no product code: no
app, no cargo, no CDP/UIA, no native analysis.

## Usage (Windows PowerShell 5.1)

```powershell
# from C:\dev\aerodirector-wt\<worktree>
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-b-gui-fixtures.ps1 `
  -OutRoot C:\dev\aerodirector-reviews\b-synthetic-fixtures\fixtures-<stamp> `
  -RepoSha <sha-under-test>
```

`-DryRun` prints the exact FFmpeg argv arrays (JSON-quoted) and the arithmetic checks, creates
nothing, writes no manifest, and ends with `FIXTURES_DRYRUN=0` - never with the success marker.
`-PilotFrames <n>` generates the same seven file shapes at 320x240 with `n` frames into a
`pilot-` named manifest, for cheap verification; a pilot run is labelled `pilot, NOT the delivered
pool` and the two pool-sizing checks report `SKIP`, so it can never be mistaken for the pool. Pilot
runs keep the pool file names (including `b-grid-48-1001f.mp4`), so a pilot root is identified by its
`pilot-manifest.json` and `mode` field, never by the clip names - do not hand a pilot directory to a
run as if it were the pool.

The script refuses: a root that already exists (so every run owns a fresh, empty directory), a root
that is shallow after normalization (depth is checked after `GetUnresolvedProviderPathFromPSPath` and
`GetFullPath`, so a trailing separator or an embedded `..` cannot fake the depth), any ancestor
carrying the `ReparsePoint` attribute (a junction or symbolic link pointing into a repository is
refused outright), a root inside a git repository (ancestor `.git` walk plus
`git rev-parse --is-inside-work-tree`, re-run after the directory is created), and a malformed
`-RepoSha`. A mapped or substituted drive carries no reparse attribute on its own, so the git check is
what catches it. A custom git can be provided via `-Git`; if it is not on PATH the script refuses to run. The git guard strictly accepts only exit code 128 with text "not a git repository" and refuses every other failure or text. `-RepoSha` is optional but validated as 40 lowercase hex when present. Generation and
probing run `ffmpeg -n -nostdin` and `ffprobe` with argv arrays, stdout and stderr to separate retained
files, `$ErrorActionPreference` lowered only around the native call and restored after it, and a
non-zero native rc or unparsable probe JSON is recorded as a `FAIL` check, written into the manifest
verdict, then aborts with `FIXTURES_OVERALL=1`. It never deletes or replaces a file. Tool version and
git checks run without writing anything, so a dry run, a refused run and a self-test create no
temporary scratch anywhere; all output stays inside the single fresh root.

The retained native stderr files are PowerShell-wrapped, not byte-raw: under PS 5.1 `2> file` writes the
first native stderr line as an ErrorRecord (`exe : message`, then the script line), so they carry the
tool text plus PowerShell's own decoration.

## Self-test (committed, offline, no app and no GUI)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-b-gui-fixtures.ps1 -SelfTest `
  -OutRoot C:\dev\aerodirector-reviews\b-synthetic-fixtures\selftest-<stamp>\scratch
```

Twenty-eight checks, ending in `SELFTEST_OVERALL=0` or `=1` with the exit code to match, and measured
with zero bytes on stderr. They prove the guards fire instead of trusting them.

Negatives: a dry run prints `FIXTURES_DRYRUN=0` and no `FIXTURES_OVERALL` at all, and creates nothing;
an in-repository root, an existing root, a shallow root, a trailing-separator root and a `..`-collapsed
root are each refused before anything is written; a root under a real system junction
(`C:\ProgramData\Application Data`) is refused as an aliased ancestor; a malformed `-RepoSha` is
rejected; git failures (exit code non-128 or outputting 'false') are explicitly refused via mock `-Git`; the native program replaced by `ffprobe.exe` keeps a non-empty `gen-*.stderr.log`, records
the failing `gen-` id and writes `overall = FAIL`; `ffprobe.exe` replaced by `ffmpeg.exe` reaches the
probe failure path; a tag-section-less probe cannot pass; and a pre-existing sentinel file in a refused
root is left byte-identical with no log, manifest or verdict written next to it. A baseline count of
`%TEMP%\b-gui-*` entries is taken before the cases and re-taken after, so "no temporary scratch" is
asserted rather than claimed.

Positives: one end-to-end pilot run at `-PilotFrames 8` must return rc 0, print
`FIXTURES_OVERALL=0`, produce `pilot-manifest.json` with `overall = PASS` and `checks_failed = 0`,
produce `pilot-final-verdict.json` agreeing with the sentinel, and contain all 63 required per-clip
check ids (`gen-`, `rate-`, `frames-`, `dims-`, `duration-us-tolerant-`, `duration-ts-exact-`,
`container-ticks-`, `metadata-tags-`, `window-` for each of the seven clips) with none of the required
ticks or metadata checks skipped. Eight frames is deliberate: 8 is not a multiple of 3, so its exact
duration is not a whole number of microseconds and the microsecond-based tick reconstruction that this
replaced could not have passed. Tag inspection runs positively against a clean clip (its six real tags
are printed in the check detail) and negatively against a clip carrying `creation_time` and against a
clip muxed without `+bitexact`, whose format-level `encoder` tag is rejected.

## What it produces

| group | files | rate | frames each | role |
|---|---|---|---|---|
| `pool-2997` | 5 clips, `b-pool-2997-01..05.mp4` | `30000/1001` | 1200 (40.04 s) | footage rate == sequence rate, so the planner lattice step is 1 |
| `grid-48` | 2 clips, `b-grid-48-1001f.mp4`, `b-grid-48-1000f.mp4` | `48/1` | 1001 and 1000 | coprime pair: the manual grid is exactly one frame |

Fixed pattern for every clip: `testsrc2=size=1920x1080:rate=<num>/<den>,hue=h=<degrees>` with the
hue offsets `0/72/144/216/288` (and `0/180` for the grid pair), encoded `-c:v mpeg4 -q:v 4
-pix_fmt yuv420p -an -map_metadata -1 -fflags +bitexact -flags:v +bitexact` with `-nostdin`, frame
count set by `-frames:v <exact integer>`. `testsrc2` is the pattern the analysis integration test
(`crates/aero-analysis/tests/ffmpeg_integration.rs`) and the B.1 review run used to produce
candidates. Two independent runs on this machine produced byte-identical clips
(`analysis-probe-*` and `selftest-*` roots hold that evidence off-repo); reproducibility therefore
holds for the same FFmpeg build, options and hue offsets, and is not claimed across FFmpeg versions
or hosts - re-running elsewhere is expected to change the hashes, not the verified rates, frame
counts and durations.

Why those numbers: the analyzer emits only exact 3, 5 and 8 second windows
(`crates/aero-analysis/src/lib.rs:448`) and keeps candidates scoring `>= 350`
(`:465`), with a `-320` penalty inside 4 s of either end (`:356`); `rank_candidates` caps one
source at 12 candidates (`:526`); `MAX_BATCH_COMMANDS` is 50
(`crates/aero-core/src/history.rs:81`). So 5 sources x 12 candidate slots is the smallest pool with
headroom over the 50-clip batch limit, and 5 x 40.04 s is 200.2 s, above the 150 s a 50-clip
Highlight plan needs. A clip shorter than 20 s cannot host all three window lengths plus both edge
penalties, hence 1200 frames. Mixing a drop-frame source with an integer sequence rate makes one
lattice step longer than 8 s, which yields zero candidates, so each group keeps one rate end to
end.

## Checks per run

Two phases plus a verdict file, because the manifest must not be able to look successful by accident.
The run first writes `<name>.pending.json`, then re-parses that file and compares `overall`,
`checks_total`, `checks_failed` and the clip count against its own counters
(`manifest-pending-verified`), and only then promotes the exact verified bytes to the final `fixtures-manifest.json` (or
`pilot-manifest.json`). If the pending copy does not verify, the final
name is never created, `manifest-final-withheld` FAILs, and the run ends `FIXTURES_OVERALL=1`. The bytes of a
manifest that reads `PASS` have therefore always survived an independent re-parse. A last
`final-verdict.json` (or `pilot-final-verdict.json`) records `overall`, the exact log sentinel it
agrees with, every counter and the clip list, written after both manifest phases so it is the complete
tally; both the pending and final manifest `checks_total` are two lower than the verdict and log line because `manifest-pending-verified` and `manifest-final-written` are appended after the manifest file is copied. The root is marked ready only after the post-creation
repository re-check passes, so a root refused at that point cannot receive a manifest or a verdict at
all.

Measured at this head with `-PilotFrames 8`: 72 checks, 59 `observed` PASS, 4 `arithmetic` PASS,
9 `SKIP`, 0 FAIL (`selftest-v3-*/scratch/child-positive/pilot.log`). The nine SKIPs are the seven
`window-` checks plus `pool-total-gt-150s` and `pool-batch-headroom`, which cannot be judged on pilot
clips; SKIP is never counted as a pass, and the committed positive case FAILs if any required per-clip
check is missing or skipped.

Observed, per clip: generation native rc plus the retained stderr size; `r_frame_rate` and
`avg_frame_rate` equal the requested rational; `nb_frames` and the decoded `nb_read_frames` equal the
requested integer; codec, size and pixel format; `duration-us-tolerant-`, which cross-multiplies
ffprobe's six-decimal `duration` string (`probe_us * num` against `frames * den * 1_000_000`, tolerance
two microseconds scaled by `num`) and exists only to catch a gross mismatch; `duration-ts-exact-`, the
strict integer check against ffprobe's `duration_ts`; `container-ticks-`, the same identity evaluated
with the decoded frame count; and `metadata-tags-`.

The integer identity is

```
duration_ts * time_base_numerator * rate_numerator == frames * rate_denominator * time_base_denominator
```

with every multiplication overflow-checked (`[bigint]` widening, never `/`, which is
floating point in PowerShell). For the delivered shapes it reads
`256256 * 1 * 48 == 1001 * 1 * 12288` at `48/1` with time base `1/12288` (256 ticks per frame) and
`1201200 * 1 * 30000 == 1200 * 1001 * 30000` at `30000/1001` (1001 ticks per frame). An earlier version
of this check rebuilt the tick count from the already-rounded microseconds and demanded a zero
remainder, a condition satisfied only when the exact duration is a whole number of microseconds: it rejected correct `48/1` clips and every 8-frame
pilot, which is why a `-PilotFrames 30` run (0.625 s at 48/1) looked green while an 8-frame run does not. The
microsecond-based predicate is gone; `duration_ts` is authoritative and the tolerant microsecond check
is kept separate and labelled tolerant on purpose.

`metadata-tags-` asks ffprobe for the real `stream_tags` and `format_tags` sections and rejects a
forbidden key (`creation_time`, `location`, `title`, `comment`, `date`, `author`, `copyright`,
`encoder_path`, plus anything matching `gps`, `latitude` or `longitude`), a key outside the allow-list
(`language`, `handler_name`, `encoder` for the stream; `major_brand`, `minor_version`,
`compatible_brands` for the format), a format-level `encoder` that would leak the muxer build, and any
value shaped like an ISO timestamp, a coordinate or a host path. If ffprobe returns no tag section at
all the check fails too: an omitted section is not evidence of clean metadata.

Observed, global: unique SHA-256 per clip, the pool frame total above the 150 s the hard batch limit
needs (summed from decoded `nb_read_frames`, not the requested count), and the two manifest phases.

Arithmetic, global: `705_600_000 * den` divisible by `num` for both rates (`aero-core/src/time.rs:19`),
`F(48/1) = 14 700 000 != 23 543 520` (the hardcoded manual fallback), `gcd(1001, 1000) = 1`, and the
5 x 12 candidate-slot headroom over `MAX_BATCH_COMMANDS = 50`.

`fixtures-manifest.json` carries the verdict (`overall`, `abort_reason`, `checks_total`,
`checks_passed`, `checks_failed`, `checks_skipped`, `observed_pass`, `arithmetic_pass` and every
check with its id, status, kind and detail), the mode, per-clip facts including the full FFmpeg argv
and the inspected tag pairs, and explicit tool provenance: resolved `ffmpeg` and `ffprobe` paths, both
version lines, the PowerShell version, `-RepoSha` and which root-guard method ran. Paths in it are either
this script's own output root or the tool paths recorded for provenance; no owner media path, size, hash or mtime appears.

## Which pending row uses which group

| row | group | why it fits |
|---|---|---|
| rate-compatible One Tap | `pool-2997` | create the project at `30000/1001` (the modal default, `apps/desktop/ui/src/project/NewProjectModal.tsx:47`) and the lattice step is 1, so 3/5/8 s windows survive |
| regeneration no-op (tail <= 25) | `pool-2997` | Highlight caps a clip at 3 s (`aero-planner/src/lib.rs:37`), so the 60 s preset asks for about 20 clips |
| `BatchLimit` shortfall (26-49) | `pool-2997` | the 90 s preset asks for about 30 clips |
| hard `BatchLimit` (exactly 50) | `pool-2997` | `MAX_BATCH_COMMANDS = 50` with `select()` filling a 150 s custom target (Custom accepts any positive whole seconds, `oneTapModel.ts:7-17`) needs 50 three-second clips; 5 sources x 12 candidate slots is 60, so the limit is reachable rather than starved |
| cold-cancel | `pool-2997` | never-imported files in a fresh project, so the first generation carries the analysis and proxy work; poll the post-state readout, never a fixed wait |
| manual frame grid | `grid-48` | project at `48/1`, two clips whose gcd is 1, so the manual grid is one frame (`F = 14 700 000` flicks) and differs from the `23 543 520` fallback |

These are reachability arguments from the constants, not observations: the clip counts above depend
on the analyzer accepting the content, which only a native run can show.

## What this does not prove

`ffprobe` proves container facts only. Nothing here shows that analysis produced candidates, that
proxies were built, or that any GUI row passed - those stay with the native runs under
`native-ui-smoke.ps1` / `native-ui-b-acceptance.ps1`. Resolution is 1920x1080 while the modal new
project is 3840x2160; that mismatch is the accepted A0 harness condition.

`SKIP` is a result, not a pass: pilot runs skip the seven `window-` checks and the two pool-sizing
checks, and the summary prints observed, arithmetic and skipped counts separately. Read the tallies in
this order: `final-verdict.json` is the complete one (72 checks in the measured pilot run), the log line
matches it, and both the pending and final `fixtures-manifest.json` report 70 because the final manifest is an exact byte-for-byte copy, and both are serialized before the `manifest-pending-verified` and `manifest-final-written` checks are recorded in the verdict file. Nothing in the tree overwrites another artifact to make those numbers agree.

## Relationship to the existing generator

`tools/fixtures/gen_fixtures.py` covers the Phase-0 codec matrix (SP-02/03/05/06/07): 15 clips of
72 to 240 frames (2-3 s) with barcode and drawtext overlays plus sample-accurate audio clicks,
H.264/HEVC encoders, verified by its own barcode oracle. Its durations are far below the 20 s the
candidate windows need, it carries no `48/1` clip, and its fixtures are keyed to the encode-route
verification manifest. This script is a separate, minimal generator for GUI clip counts and rates;
it does not modify that matrix, and the accepted A0 harness scripts stay frozen.
