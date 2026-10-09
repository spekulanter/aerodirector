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
whose path is shallow or trailing-separator-confusing (depth is checked after normalization, which
uses the PowerShell location for relative paths), any ancestor carrying the `ReparsePoint` attribute
(junction, symlink or `subst` cannot hide a repository), a root inside a git repository (ancestor
`.git` walk plus, when `git.exe` is on PATH, `git rev-parse --is-inside-work-tree` re-run after the
directory is created), and a malformed `-RepoSha`. `-RepoSha` is optional but validated as 40
lowercase hex when present. Generation and probing run `ffmpeg -n` and `ffprobe` with argv arrays,
stdout and stderr to separate retained files, `$ErrorActionPreference` lowered only around the
native call and restored after it, and a non-zero native rc or unparsable probe JSON is recorded as
a `FAIL` check, written into the manifest verdict, then aborts with `FIXTURES_OVERALL=1`. It never
deletes or replaces a file.

## Self-test (committed, offline, no app and no GUI)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-b-gui-fixtures.ps1 -SelfTest `
  -OutRoot C:\dev\aerodirector-reviews\b-synthetic-fixtures\selftest-<stamp>\scratch
```

Sixteen checks, ending in `SELFTEST_OVERALL=0` or `=1` with the exit code to match. They prove the
guards actually fire instead of trusting them: dry run prints no success marker and creates nothing;
an in-repository root, an existing root and a shallow or trailing-separator root are refused and the
pre-existing sentinel file in the existing root stays untouched; a generation whose native tool
writes to stderr and exits non-zero keeps its `gen-*.stderr.log` and produces a manifest with
`overall = FAIL`; a probe that returns non-JSON with rc 0, a probe with no video stream, a negative
duration string and a malformed `-RepoSha` are all rejected; and the metadata rule is tested against
a real tagged clip (`creation_time`) plus a probe that omits the tag sections, so the clean-clip case
cannot pass vacuously.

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

A pool run records 64 checks and prints them split by kind, because they are not equally strong:
59 are `observed` on produced artifacts and 5 are `arithmetic` on repo constants. A pilot run records
51 observed, 4 arithmetic and 9 `SKIP` (the seven `window-` checks and the two pool-sizing checks
cannot be judged on pilot clips).

Observed, per clip: generation native rc plus the retained stderr size; `r_frame_rate` and
`avg_frame_rate` equal the requested rational; `nb_frames` and the decoded `nb_read_frames` equal the
requested integer; codec, size and pixel format; duration consistency by integer cross-multiplication
(`probe_us * num` against `frames * den * 1_000_000`, tolerance two microseconds scaled by `num`);
`container-grid-`, which divides the probed `time_base` duration into whole container ticks by
integer `DivRem` and requires `ticks_per_frame * num = den * time_base_denominator` - so an uneven or
variable frame rate fails rather than passing by construction (this replaces an earlier check that
reduced to `(frames * F) % F == 0` and could never fail); and `metadata-tags-`, which asks ffprobe for
the real `stream_tags` and `format_tags` sections and rejects a forbidden key
(`creation_time`, `location`, `com.apple.quicktime.location.ISO6709`, `title`, `comment`, `date`,
`author`, `copyright`, any `GPS*`), a key outside the allow-list (`language`, `handler_name`,
`encoder` for the stream; `major_brand`, `minor_version`, `compatible_brands` for the format), a
format-level `encoder` that would leak the muxer build, and any value shaped like an ISO timestamp,
a coordinate or a host path. If ffprobe returns no tag section at all, that check fails too: an
omitted section is not evidence of clean metadata.

Observed, global: unique SHA-256 per clip, decoded pool frame total above the 150 s the hard batch
limit needs, and a manifest read-back that re-parses the written JSON and compares `overall` and
`checks_failed` with the run's own counters.

Arithmetic, global: `705_600_000 * den` divisible by `num` for both rates (`aero-core/src/time.rs:19`),
`F(48/1) = 14 700 000 != 23 543 520` (the hardcoded manual fallback), `gcd(1001, 1000) = 1`, and the
5 x 12 candidate-slot headroom over `MAX_BATCH_COMMANDS = 50`.

`fixtures-manifest.json` carries the verdict (`overall`, `abort_reason`, `checks_total`,
`checks_passed`, `checks_failed`, `checks_skipped`, `observed_pass`, `arithmetic_pass` and every
check with its id, status, kind and detail), the mode, per-clip facts including the full FFmpeg argv
and the inspected tag pairs, and explicit tool provenance: resolved `ffmpeg` and `ffprobe` paths, both
version lines, the PowerShell version, `-RepoSha` and which root-guard method ran. A failed run still
writes the manifest, marked `overall = FAIL`, so a failed root never looks like a passing one. Every
path in it is this script's own output root; no owner path, size, hash or mtime appears.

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
checks, and the summary prints observed, arithmetic and skipped counts separately. The manifest is
written before `manifest-readback` runs, so its own `checks_total` is one lower than the log line
(63 against 64 in a pool run); the read-back compares `overall`, `checks_failed`, `checks_total` and
the clip count against the pre-read-back state, which is exactly what it can honestly check.

## Relationship to the existing generator

`tools/fixtures/gen_fixtures.py` covers the Phase-0 codec matrix (SP-02/03/05/06/07): 15 clips of
72 to 240 frames (2-3 s) with barcode and drawtext overlays plus sample-accurate audio clicks,
H.264/HEVC encoders, verified by its own barcode oracle. Its durations are far below the 20 s the
candidate windows need, it carries no `48/1` clip, and its fixtures are keyed to the encode-route
verification manifest. This script is a separate, minimal generator for GUI clip counts and rates;
it does not modify that matrix, and the accepted A0 harness scripts stay frozen.
