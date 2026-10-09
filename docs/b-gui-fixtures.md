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

`-DryRun` prints the exact FFmpeg argv arrays and the arithmetic checks without creating anything.
The script refuses a root that is inside a git repository, a shallow root, a non-empty root, or any
path whose target file already exists (`ffmpeg -n`). It never deletes or replaces a file.
Exit `0` means every check passed; the log ends with `FIXTURES_OVERALL=0`.

## What it produces

| group | files | rate | frames each | role |
|---|---|---|---|---|
| `pool-2997` | 5 clips, `b-pool-2997-01..05.mp4` | `30000/1001` | 1200 (40.04 s) | footage rate == sequence rate, so the planner lattice step is 1 |
| `grid-48` | 2 clips, `b-grid-48-1001f.mp4`, `b-grid-48-1000f.mp4` | `48/1` | 1001 and 1000 | coprime pair: the manual grid is exactly one frame |

Fixed pattern for every clip: `testsrc2=size=1920x1080:rate=<num>/<den>,hue=h=<degrees>` with the
hue offsets `0/72/144/216/288` (and `0/180` for the grid pair), encoded `-c:v mpeg4 -q:v 4
-pix_fmt yuv420p -an -map_metadata -1 -fflags +bitexact -flags:v +bitexact`, frame count set by
`-frames:v <exact integer>`. `testsrc2` is the pattern the analysis integration test
(`crates/aero-analysis/tests/ffmpeg_integration.rs`) and the B.1 review run used to produce
candidates. The two independent runs of this script produced byte-identical clips, so the manifest
hashes are reproducible.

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

Per clip: generation exit status, `r_frame_rate` and `avg_frame_rate` equal the requested rational,
`nb_frames` and decoded `nb_read_frames` equal the requested integer, size and pixel format,
duration consistency by integer cross-multiplication (`probe_us * num` versus
`frames * den * 1_000_000`, tolerance two microseconds scaled by `num`), exact flick grid
(`705_600_000 * den` divisible by `num`, `aero-core/src/time.rs:19`), length at least 20 s, and no
`creation_time` or GPS key in the probe output. Globally: unique SHA-256 per clip, pool total above
150 s, batch headroom, `gcd(1001, 1000) = 1`, and `F(48/1) = 14 700 000 != 23 543 520`, the
hardcoded manual fallback, so the 48/1 arms cannot pass vacuously.

`fixtures-manifest.json` in the output root records the tool version, per-clip pattern, rate,
frames, flicks, SHA-256, size and probe facts. Every path in it is this script's own output root;
no owner path, size, hash or mtime appears.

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

## Relationship to the existing generator

`tools/fixtures/gen_fixtures.py` covers the Phase-0 codec matrix (SP-02/03/05/06/07): 15 clips of
72 to 240 frames (2-3 s) with barcode and drawtext overlays plus sample-accurate audio clicks,
H.264/HEVC encoders, verified by its own barcode oracle. Its durations are far below the 20 s the
candidate windows need, it carries no `48/1` clip, and its fixtures are keyed to the encode-route
verification manifest. This script is a separate, minimal generator for GUI clip counts and rates;
it does not modify that matrix, and the accepted A0 harness scripts stay frozen.
