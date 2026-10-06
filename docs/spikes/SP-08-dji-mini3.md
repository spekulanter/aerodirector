# SP-08 slice 1 — DJI Mini 3 on owner footage

Status: slice 1 implemented and validated on 2026-10-05; slice 2 (resolver,
ffprobe JSON, telemetry series, fuzz gate) is documented at the end of this file;
**full SP-08 remains open**. Base: `spike/sp-09-core-model` at `a70c316`. The six owner-identified
Mini 3 originals were opened read-only in their existing private folder. No
footage, original boxes, thumbnails, coordinates, serials, owner paths or raw
probe output are committed. `aero-core` is unchanged.

## Per-file results

All files have SAR 1:1, progressive 4:2:0, limited range and BT.709
primaries/transfer/matrix. FPS is the exact **30000/1001**, not 30. The bitrate
column is ffprobe's video-stream average in bit/s; durations distinguish video
from container (the subtitle track rounds coverage up to whole seconds).
`M` = raw `moov/udta/©mdl` value `FC3682` (Certain), mapped to **DJI Mini 3**
(High, owner-labelled corpus map v1). `C` = **Normal** (High) from that model's
[official capability table](https://www.dji.com/mini-3/specs), not a recorded
color-mode field. `T` = embedded telemetry subtitle, 1 Hz, with the listed
sample count; no `djmd`/`dbgi`.

| File | Resolution | FPS | Codec / profile / depth | Video bitrate | Video duration s | Container duration s | Model | Color + provenance | Telemetry |
|---|---|---|---|---:|---:|---:|---|---|---|
| DJI_0171.MP4 | 3840×2160 | 30000/1001 | H.264 High L5.1 / 8-bit | 100044910 | 81.147733 | 82 | Mini 3 (M) | Normal (C) | T, 82 samples |
| DJI_0174.MP4 | 3840×2160 | 30000/1001 | H.264 High L5.1 / 8-bit | 100077770 | 46.479767 | 47 | Mini 3 (M) | Normal (C) | T, 47 samples |
| DJI_0179.MP4 | 3840×2160 | 30000/1001 | H.264 High L5.1 / 8-bit | 100011935 | 114.214100 | 115 | Mini 3 (M) | Normal (C) | T, 115 samples |
| DJI_0181.MP4 | 3840×2160 | 30000/1001 | H.264 High L5.1 / 8-bit | 99939408 | 53.653600 | 54 | Mini 3 (M) | Normal (C) | T, 54 samples |
| DJI_0183.MP4 | 3840×2160 | 30000/1001 | H.264 High L5.1 / 8-bit | 100096043 | 47.580867 | 48 | Mini 3 (M) | Normal (C) | T, 48 samples |
| DJI_0184.MP4 | 3840×2160 | 30000/1001 | H.264 High L5.1 / 8-bit | 99916472 | 75.475400 | 76 | Mini 3 (M) | Normal (C) | T, 76 samples |

Video frame counts are respectively 2432, 1393, 3423, 1608, 1426 and 2262.
Native video timebase is 1/30000; video durations are exact native ticks in the
probe, with decimal presentation above. There is no audio in any file.

## What is actually embedded

Windows-native **ffprobe 9.0.1-full_build-www.gyan.dev** was discovered with
PowerShell `Get-Command ffprobe,ffmpeg,exiftool`; ffmpeg 9.0.1 was also found,
ExifTool was not installed. Each file was probed with an executable plus argv:

```text
ffprobe.exe -v error -show_format -show_streams -show_data -of json SOURCE.MP4
```

All stream/format tags and codec extradata were inspected locally. Raw outputs
stay outside the repository. Format tags include brand `avc1`, compatible
brands `avc1isom`, creation time, location and a DJI comment containing a serial.
The comment's `Type` describes shooting mode and `HQ=Normal` describes quality;
**neither is used as color evidence**. No model is exposed by ffprobe's ordinary
format tags, which is why the atom parser is needed.

A read-only seek walker enumerated every top-level box and the metadata
container children. All six share this structure (offsets/sizes differ):

```text
ftyp, wide, mdat, moov
  moov: mvhd, udta, trak (video), trak (private data), trak (subtitle)
  udta: ©xyz, ©xsp, ©ysp, ©zsp, ©fpt, ©fyw, ©frl,
        ©gpt, ©gyw, ©grl, ©rec, ©res, meta, Xtra,
        ©uid, ©mdl, ©csn, ©aud, ©mux, ©mdt, free
    meta: hdlr, ilst → ©cmt
  video trak: tkhd, edts/elst, mdia/mdhd/hdlr/minf
    minf: vmhd, dinf/dref, stbl
    stbl: stsd → avc1 → avcC, stts, ctts, stsc, stsz, stco, stss
  private trak: tkhd, mdia/mdhd/hdlr/minf
    minf: gmhd, dinf/dref, stbl → stsd/priv, stts, stsc, stsz, stco
  subtitle trak: tkhd, edts/elst, mdia/mdhd/hdlr/minf
    minf: gmhd, dinf/dref, stbl → stsd/text, stts, stsc, stsz, stco
```

No XMP, `colr`, `djmd`, `dbgi` or protobuf metadata track was found. No hidden
telemetry was inferred inside arbitrary compressed video bytes. ffprobe exposes
three streams, with handler names prefixed by byte 0x10:
`DJI.AVC` (`avc1`), `DJI.Meta` (`priv`), `DJI.Subtitle` (`text` / mov_text).

The `priv` track has respectively 83/48/116/55/49/77 samples. Its first sample
contains JPEG thumbnail material and an `mijd` marker; it is opaque to this
parser and is never a fixture. All remaining samples in each file are identical
250-byte status records: u16 length 248, ASCII `N3 00 00`, then zero padding.
The `stts` delta for every private sample is zero. This is **not evidence of
per-frame telemetry**. ffprobe `-select_streams 1 -show_packets -show_data`
returned no private packets, so the sample tables were read directly.

The `text` track contains **422 samples total**, each 256 bytes: big-endian u16
length **254**, telemetry text and trailing NUL padding. Each sample has duration
30000 ticks at timescale 30000. PTS starts at zero and increases by 30000;
identity edit lists do not shift it. The last subtitle may outlast the last video
frame, so consumers must intersect subtitle coverage with the video interval.
The anonymized shape is:

```text
F/1.7, SS 800, ISO 100, EV 0, DZOOM 1.0,
GPS (longitude, latitude, unlabelled-third), D …m, H …m, H.S …m/s, V.S …m/s
```

Every sample's eleven parsed quantities (lat/lon, raw GPS third component,
aperture, shutter, ISO, EV, D, H, H.S, V.S) and native PTS were checked against
an independent Python `Fraction`/field reader. `©xyz` equals the first subtitle
fix in every file, independently confirming longitude/latitude order for this
legacy family. Coordinates have four decimal places; they are not promoted to
extra precision. D and both speeds are **recorded**, not derived. DZOOM is
present but currently ignored by the parser.

`H` is retained as **Height**, in meters. It appears consistent with height
relative to takeoff, but its datum was not independently verified. The integer
third GPS component varies from 23 to 32 in this corpus; it might be a satellite
count, and **is not asserted to be GPS altitude**. The parser preserves it as
`GpsThird` with scalar units. Absolute altitude cannot be reliably recovered
here. A documented SRT family with explicit `abs_alt`/`rel_alt` remains typed
as those fields; generic family GPS altitude has no implied geodetic datum.

`©mdl` is raw NUL-padded ASCII (24-byte payload), without a QuickTime language
header. Six attitude atoms use u16 length + u16 language + signed decimal text.
They provide one **file-level snapshot**, not sampled gimbal motion. The field
mappings are factual tag names from the
[ExifTool QuickTime table](https://github.com/exiftool/exiftool/blob/master/lib/Image/ExifTool/QuickTime.pm):
`©gpt/©gyw/©grl` → camera pitch/yaw/roll and `©fpt/©fyw/©frl` → drone attitude.
No ExifTool implementation was copied. Attitude interpretation is High confidence;
there is no timed attitude in the subtitles or decoded private status records.

## Model and color conclusions

Model detection is **6/6 correct against owner labels**: the parser recognizes
`FC3682` from the actual atom, not from filenames, resolution or codec. The raw
code is Certain; its friendly mapping is High because this is a corpus-backed
map, not an authenticated device identity. Unknown `FC…` codes are retained
without guessing a friendly model or color. Remuxed files lacking the atom
remain unknown; a DJI filename alone cannot meet the model gate.

The Mini 3 must not inherit Mini 3 **Pro** or Mini 4 Pro capabilities.
[DJI's Mini 3 specifications](https://www.dji.com/mini-3/specs) explicitly list
MP4/H.264 and **Normal only**, with HDR imaging at certain frame rates. HDR
imaging is not evidence of HLG encoding. These files' BT.709 tags agree with
Normal, but BT.709 by itself does not identify a camera color mode. No HLG,
D-Cinelike, D-Log or D-Log M mode is claimed for Mini 3.

The emitted Normal claim is **High, `dji.capabilities@1`**, with the spec URL,
lookup date and model map in provenance. This is 6/6 capability-consistent
results, **not six Certain color detections**. No subtitle `color_md` and no
populated djmd ColorMode exists in this corpus. Thus the roadmap's 100% correct
color gate **where SRT/populated djmd supports it has zero eligible real samples
in this slice**; it cannot be declared passed. SRT synthetic tests cover Certain
Normal/D-Log M claims; other enum strings are supported without inferring model
capabilities. Real populated color fixtures still need validation. Pixel
heuristics were unnecessary for this Normal-only camera and were not implemented
or measured: heuristic accuracy is **not measured**, not 100%.

The must-support GPS/altitude behavior needs a legacy subtitle path for Mini 3,
not an invented Mini 3 djmd schema. GPS and recorded height are demonstrated;
**djmd GPS/altitude decoding is unexercised because these files have no djmd**.
Full SP-08's literal djmd-for-every-model gate and ten-minute fuzz-per-family gate
remain open; the owner/orchestrator must resolve the absent format with more
samples or an explicit evidence-backed gate interpretation. No V1 exception is
silently granted by this slice.

## telemetry-parser evaluation

Upstream [telemetry-parser](https://github.com/AdrianEddy/telemetry-parser) was
cloned and built separately at immutable commit
`d45ebf2afce85fa691838fd32b3da8ae2fcac773` (package version 0.3.0). Its manifest
and SPDX headers say **MIT OR Apache-2.0**. The local harness called
`Input::from_stream_with_options` on read-only `File` handles with
`dont_look_for_sidecar_files: true`, real byte size, no-op progress and a false
cancellation flag. All six files returned **`Unsupported file format`**.
No private values were printed. The upstream build had one unrelated deprecation
warning in `cooke/mod.rs`; no patches were applied.

The [pinned DJI detector](https://github.com/AdrianEddy/telemetry-parser/blob/d45ebf2afce85fa691838fd32b3da8ae2fcac773/src/dji/mod.rs)
requires `djmd` plus `DJI meta`/`CAM meta`, or recognized CSV headers. Those are
absent here. Its generated schemas are for other DJI devices; the crate also
uses IO and broader multi-camera dependencies. It is therefore **not added to
`aero-dji`**. It remains a useful future schema reference for actual djmd inputs.

Evaluation command (all six existing MP4 paths supplied as separate arguments):

```bash
CARGO_TARGET_DIR="$HOME/.cache/aerodirector/target-sp08-eval" \
  cargo build --manifest-path /tmp/sp08-eval/Cargo.toml
"$HOME/.cache/aerodirector/target-sp08-eval/debug/sp08-telemetry-eval" SOURCE_1.MP4 … SOURCE_6.MP4
```

## Implementation and limits

`crates/aero-dji` is the new pure workspace member. It has no filesystem,
process, FFmpeg, Win32 or `aero-core` dependency. It parses supplied `udta` and
`moov` bytes, bounded sample tables, legacy text samples and SRT families
1/2/2b/2c/3/3b. Claims carry confidence, extractor ID/version, location and
optional exact source PTS. `None` time explicitly means a snapshot/capability.
All numbers use reduced integer rationals, including shutter seconds; SRT times
are exact integer milliseconds. Unknown/invalid fields produce no claims.
Serials/comments are ignored. No resolver, user override handling, djmd decoder,
LRF matcher, worker integration or ffprobe adapter is implemented in this slice.

The standalone IO tool in `tools/spikes/sp08` seeks over video/thumbnail `mdat`,
reads bounded `moov` and text samples, validates sample ranges, and prints typed
JSON with coordinates omitted by default. Limits: 16 MiB `moov`, 16 MiB text
reads, 100,000 metadata samples/claims and 4,096 boxes per sibling list. It
supports unfragmented MP4, one sample description, `stco`/`co64` chunk offsets,
`stsc` chunk runs, uniform/variable `stsz`, `stts`, and identity edit lists.
Fragmentation, nonidentity edits and metadata composition offsets are rejected.
Arbitrary unsupported djmd/dbgi tracks are enumerated but not decoded. Consumers
must apply DJI_MEDIA's color precedence and permanent user overrides; capability
claims alone are not a resolved color decision.

Fixtures are entirely authored synthetic data: six SRT texts, a small `udta`
payload, a text sample and a tiny MP4 with two text samples and synthetic private
status. SRT GPS/home use distinct synthetic values; binary GPS is zero. Dates
are 2000-01-01; privacy sentinels are synthetic.
No real bytes are required for automated tests.

## Validation

All commands ran from this worktree with Rust 1.99.0 and
`CARGO_TARGET_DIR=$HOME/.cache/aerodirector/target-sp08` on ext4:

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo fmt --manifest-path tools/spikes/sp08/Cargo.toml --check
cargo clippy --manifest-path tools/spikes/sp08/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path tools/spikes/sp08/Cargo.toml
```

Workspace checks cover `crates/aero-core` (existing, unchanged) and
`crates/aero-dji/src/{lib,capabilities,mp4,srt}.rs`,
`crates/aero-dji/tests/{parsers,no_panic}.rs` and the synthetic fixtures.
The DJI suite has 19 example/regression test functions (one in `lib.rs` and
18 in `tests/parsers.rs`) and seven property test functions. Six property
functions have **10,000 generated cases each** (20,000 SRT and 40,000 MP4/sample
cases). A seventh generates **128** slash/dot tokens of 64–128 KiB, accepted
under the default ReadBudget. This meets the slice's ≥10k no-panic gate; it is
not a ten-minute campaign per family. Targeted cases include 0/1/extended box
sizes, u64::MAX largesize, and stsz/stco/stsc counts around both the small test
budget and default 100,000-sample budget. The deterministic regression parses
100,000 slashes without recursion. The tool has two integration test functions
and two unit test functions; the latter distinguish exact claim-budget fits
from actual truncation. Typechecking is included in Clippy. No frontend changed.

The dev tool also ran successfully on all six private clips, with 422/422
samples × 11 parsed fields agreeing with the independent exact-value reader.
Normal/model claims and file-level attitude were present on every file.

## Dependency licenses

No new third-party crate is introduced to the root lockfile beyond already
available workspace dependencies: production `aero-dji` uses serde; tests use
proptest with `std` only, no fork/timeout runner. The tool uses serde/serde_json.
Their direct licenses are **MIT OR Apache-2.0**; choose Apache-2.0.
The table records all 40 registry packages in the union of the workspace and
tool metadata, including existing core dependencies and target-specific packages:

| Declared license | Packages |
|---|---|
| MIT OR Apache-2.0 | `arrayvec 0.7.8`, `bitflags 2.13.2`, `cc 1.6.0`, `cfg-if 1.0.5`, `cpufeatures 0.3.1`, `find-msvc-tools 0.1.14`, `getrandom 0.3.4`, `itoa 1.0.18`, `libc 0.2.190`, `num-traits 0.2.19`, `ppv-lite86 0.2.21`, `proc-macro2 1.0.107`, `proptest 1.11.0`, `quote 1.0.47`, `rand 0.9.5`, `rand_chacha 0.9.0`, `rand_core 0.9.5`, `rand_xorshift 0.4.0`, `regex-syntax 0.8.11`, `serde 1.0.229`, `serde_core 1.0.229`, `serde_derive 1.0.229`, `serde_json 1.0.151`, `shlex 2.0.1`, `syn 2.0.119`, `syn 3.0.6`, `thiserror 2.0.21`, `thiserror-impl 2.0.21`, `unarray 0.1.4` |
| Apache-2.0 OR MIT | `autocfg 1.5.1` |
| CC0-1.0 OR Apache-2.0 OR Apache-2.0 WITH LLVM-exception | `blake3 1.8.7` |
| CC0-1.0 OR MIT-0 OR Apache-2.0 | `constant_time_eq 0.4.2` |
| Unlicense OR MIT | `memchr 2.8.3` |
| MIT OR Apache-2.0 OR LGPL-2.1-or-later | `r-efi 5.3.0` |
| (MIT OR Apache-2.0) AND Unicode-3.0 | `unicode-ident 1.0.26` |
| Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | `wasip2 1.0.4+wasi-0.2.12`, `wit-bindgen 0.57.1` |
| BSD-2-Clause OR Apache-2.0 OR MIT | `zerocopy 0.8.59`, `zerocopy-derive 0.8.59` |
| MIT | `zmij 1.0.23` |

Apache-2.0 is selected wherever offered; MIT for memchr/zmij and Unicode-3.0
for unicode-ident's additional data license. All are Apache-2.0-compatible.

The external telemetry-parser experiment was isolated from product lockfiles:
its 106-package metadata (including the local harness) includes MIT/Apache-2.0, MIT, BSD-3-Clause,
Apache-2.0, Unicode-3.0 combinations and **MPL-2.0** for the mp4parse fork
(`ff910c61`); fc-blackbox (`de08350b`) is MIT OR Apache-2.0.
The MPL file-level terms must be audited if any of that fork is ever vendored;
no such source is copied here. The installed Windows ffprobe is **GPL-3.0-or-later**
(`--enable-gpl --enable-version3`, confirmed by `-L`), used only as the owner's
external inspection tool. It is not linked, copied, bundled or adopted as the
default product artifact; SP-02 owns that artifact audit. ExifTool was not used.

## Missing samples / owner follow-up

No `.SRT` or `.LRF` exists beside these six clips; that **does not mean there is
no telemetry**, as the embedded 1 Hz subtitles prove. Please supply a path to
a newly recorded Mini 3 clip with Video Subtitles explicitly enabled and all
matching sidecars from the SD card, and any `.LRF` files still on that card.
A captions-off comparison is useful too. If the camera does not produce a
separate SRT/LRF, record that observed result rather than assuming it must.
Needed next: subtitle-on/off and firmware coverage, real sidecar parsing if
available, LRF frame/PTS/color validation, and an independent check of H's datum
and the GPS third component. No subtitles-on/off conclusion is inferred from
missing sidecars. The full-format djmd/color gates remain as described above.

## Review round 1

B1: rational parsing now accepts at most one slash and parses both sides as
plain decimals without recursion. B2: private fingerprint/timestamp evidence is
kept outside git under Windows LocalAppData; the public statement below has no
file hashes, sizes or mtimes. M1: targeted large-input and boundary-count
properties exercise default budgets in addition to the original no-panic suite.

SS integers/decimals are reciprocals; SS fractions already denote seconds.
Capability inference is a separate post-model-resolution function in
`capabilities.rs`, with provenance `dji.capabilities@1`; `udta` emits no color
claim. The inspector runs that step after resolving its supported model.
`DJI_MEDIA.md` now registers the post-model-resolution `dji.capabilities@1`
extractor and its High-confidence capability provenance. ISO 6709 accepts lat/lon with
optional signed altitude, which is ignored pending datum validation. SRT cues
split on whitespace-only lines and support LF, CRLF and bare CR. The inspector
uses one lookahead claim to detect actual truncation and permits exact fits.
SRT fixtures use distinct nonzero lat/lon to catch order swaps.

## Corpus preservation evidence

6/6 files unchanged before = after (size, mtime, SHA-256), verified 2026-10-05; evidence kept privately.

## Review round 2 — bounded SRT allocation

Gemini 3.1 Pro (High) closed B1/B2/M1 and requested M2: the whole-file
line vector amplified a newline-dense 16 MiB SRT into hundreds of MiB of
pointer storage. Cue blocks now stream through the line iterator; malformed
headers consume their complete block. Cue text accumulates without a line
vector. The telemetry tokenizer uses cloned iterators with three-token
lookahead, and timestamp parsing reads four components without a vector.
Thus short-token and timestamp-delimiter floods cannot recreate that pointer
amplification in adjacent parser paths. All six family semantics, blank-line
recovery, LF/CRLF/bare-CR handling and exact timestamps are preserved.

Two new regression tests exercise the default 16 MiB budget: pure newlines,
blank-line prefixes followed by valid cues, a long cue of short unknown tokens
followed by an ISO claim, malformed blocks and a million-delimiter timestamp.
Workspace tests: **67 passed, 0 failed**; inspector tests: **4 passed, 0 failed**.
Workspace and inspector fmt/Clippy (-D warnings) remain required gates.

A separate WSL debug process parsed an authored 16,777,216-byte newline input
before and after the change. `/usr/bin/time -v` recorded peak RSS **313,492 KiB
before**, **51,096 KiB after** (process totals include the input and normalized
copies). These are single synthetic pure-parser observations, not Windows
media evidence, allocator guarantees or full SP-08 performance gates. No
private footage was read for this fix.

## Slice 2 — media summary resolver, telemetry series, SRT fuzz gate

Base: `main` at `f9aaf30` (PR #3 merged; this slice does not depend on the still
unmerged `aero-media`, which is untouched). `aero-dji` stays pure: the only new
dependency is `serde_json`, already in the license table above (MIT OR
Apache-2.0, Apache-2.0 chosen), now a production dependency of `aero-dji`.
No `aero-core`, SQLite/receipt or fixture code changed.

### What was added

- `ffprobe.rs`, `parse_ffprobe_json`: pure, bounded (`ReadBudget::max_bytes`,
  serde_json's 128-level nesting limit) parser of `ffprobe -show_streams
  -show_format -of json` text. Typed errors `Budget`, `Utf8`, `Syntax`,
  `NoVideoStream`, `MissingCodec`; the serde message is dropped because it can
  quote input. It reads the first non-thumbnail video stream: codec, profile,
  `pix_fmt` → exact bit depth (unknown formats such as `yuv420p11le` stay
  unknown), size, `r_frame_rate`/`avg_frame_rate` as reduced rationals (`0/0`
  is "no rate"), color primaries/transfer/matrix (`unknown` → `None`),
  video-stream and container duration/bit rate, and a validated container
  creation time. Location/serial/comment tags are never read.
- `resolver.rs`, `resolve_summary`: one `MediaSummary` per clip with model code
  and friendly model, resolution, exact rational fps, codec, bit depth, color
  profile, duration, bit rate, creation time and telemetry availability. Every
  field carries confidence, origin and provenance. Precedence is user override >
  Certain source > High source > capability > Guess (rules in
  [DJI_MEDIA §4](../DJI_MEDIA.md)); equal-rank disagreement is reported as a
  `Conflict` and the field stays unknown. Probe fields without a probe stay
  unknown.
- `telemetry.rs`, `build_telemetry_series`: time series keyed by exact rational
  source time from the claims of SRT cues / legacy text samples. Speed, heading
  and cumulative distance are derived from consecutive fixes with integer
  arithmetic only (local tangent plane on the mean-radius sphere, 1° cosine
  table with interpolation, 1/256 arctangent table; formula, units and error
  bounds are in the module docs) and are always `Derivation::Derived`. Gaps
  (> 5 s), duplicate claims, glitch jumps (> 100 m/s), zero motion (no heading
  below 0.5 m) and antimeridian crossings are handled and counted.
- Inspector: `--summary [--ffprobe-json FILE]` prints the `MediaSummary` JSON.
  It never includes coordinates and refuses `--include-location`; the tool still
  launches no process (the operator supplies the ffprobe JSON).

### Real-corpus aggregate (6 owner Mini 3 clips, read-only)

Windows-native ffprobe 9.0.1 (`-v error -show_format -show_streams -of json`)
and the inspector's `--summary` ran on all six originals. Raw ffprobe JSON and
summaries were written only to the private LocalAppData corpus folder. Outcome
(6 of 6 files in each row, 0 conflicts, 0 tool errors):

| Field | Result | Confidence / origin |
|---|---|---|
| Model code / model | `FC3682` / DJI Mini 3 (6/6) | Certain (udta) / High (corpus map v1) |
| Resolution | 3840×2160 | Certain (ffprobe) |
| Frame rate | 30000/1001 exactly (`r_frame_rate`) | Certain (ffprobe) |
| Codec / depth | H.264 High / 8-bit | Certain (ffprobe) |
| Color profile | Normal | **High, capability** — not a Certain detection |
| Duration | 46.48–114.21 s, from the video stream | Certain (ffprobe) |
| Video bit rate | 99.9–100.1 Mbit/s, from the video stream | Certain (ffprobe) |
| Creation time | present | Certain (ffprobe) |
| Telemetry | present, GPS fix in every sample: 82, 47, 115, 54, 48, 76 samples (422 total) | recorded |

The video durations and bit rates equal the slice-1 values, and the sample
counts equal slice 1's. A real-data finding fixed in this slice: the container
duration is rounded up to whole seconds by the subtitle track (for example
82 s against a 81.15 s video) and the container bit rate counts the data and
subtitle tracks, so the resolver prefers the video stream's figures and records
which was used. The color result is still the 6/6 capability-consistent
outcome of slice 1; zero real samples carry SRT `color_md` or djmd ColorMode,
so the roadmap's color gate remains **not passable** from this corpus.

### Fuzz gate

`cargo-fuzz` is not installed here and only stable toolchains are installed
(`cargo fuzz` → "no such command"), so it was not attempted. The gate is
`crates/aero-dji/tests/fuzz_gate.rs`: a seeded, deterministic mutation runner
(bit flips, byte replacement, deletion, chunk duplication, grammar tokens,
cross-family splices, truncation, random Unicode) over the six synthetic family
fixtures. Each iteration parses with `parse_srt` and `parse_telemetry_text`,
then builds the telemetry series and resolves a summary; a panic is caught,
printed with seed and iteration, and fails the run. It is `#[ignore]`d in normal
test runs. Command (one process per family, release build, seed `0x5EED0008`
= 1592590344):

```bash
AERO_FUZZ_FAMILY=<1|2|2b|2c|3|3b> AERO_FUZZ_SECONDS=600 \
  cargo test --release -p aero-dji --test fuzz_gate -- --ignored --nocapture
```

The six families ran in parallel in WSL2 (24 logical CPUs) against the final
committed library sources; actual wall-clock time per family was **600.0 s**:

| Family | Iterations | Panics | Exit |
|---|---:|---:|---|
| 1 | 13,808,448 | 0 | 0 |
| 2 | 15,223,744 | 0 | 0 |
| 2b | 20,688,640 | 0 | 0 |
| 2c | 11,443,200 | 0 | 0 |
| 3 | 10,405,504 | 0 | 0 |
| 3b | 10,800,960 | 0 | 0 |
| **Total** | **82,370,496** | **0** | |

Iteration rates differ by family and were shared with a concurrent native
Windows build for part of the window; they are not a performance benchmark. An
earlier run of the same harness was stopped after about three minutes, before
this result, because a resolver change followed from the real-corpus finding
above; it is not counted. The campaign is a random-mutation search, not
coverage-guided: it demonstrates no panic in 82 million inputs, not absence of
bugs. It covers the SRT/text, telemetry and resolver paths only. The MP4 box
parser and ffprobe parser are covered by 10,000-case property tests, not a
ten-minute campaign, and there is no djmd decoder to fuzz.

### Validation

Commands and observed results (Rust 1.99.0, `CARGO_TARGET_DIR=$HOME/.cache/aerodirector/target-sp08-s2`):

| Command | Result |
|---|---|
| `cargo fmt --all --check` | exit 0 |
| `cargo clippy -p aero-core -p aero-dji --all-targets -- -D warnings` | exit 0 |
| `cargo test -p aero-core -p aero-dji` | all pass: aero-core 81 test functions (14+23+4+19+3+7+11); aero-dji 33 unit + 18 `parsers` + 10 `no_panic` test functions, plus 1 `fuzz_gate` ignored |
| inspector `cargo fmt/clippy -D warnings/test --manifest-path tools/spikes/sp08/Cargo.toml` | exit 0 / 0 / 6 passed (2 unit + 4 integration) |
| native Windows `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/win.ps1 -Task test` | exit 0 in 283.24 s: pnpm typecheck and lint, `cargo test --workspace --all-targets --locked`, `cargo clippy --workspace --all-targets --locked -- -D warnings`; aero-dji 33/18/10 passed, 1 ignored |
| native Windows inspector fmt/clippy/test (separate workspace, target outside the repo) | exit 0 / 0 / 6 passed |

`no_panic` now has 10 property test functions: 9 × 10,000 generated cases plus
128 long-token cases, i.e. 90,128 cases (the three new ones cover arbitrary
ffprobe bytes, mutated ffprobe JSON, and arbitrary/extreme claims through the
series and resolver with ordering, derived-marking, monotone-distance and
override invariants).

### Limits and unverified

- Derived speed/heading/distance are validated only against synthetic tracks
  with known answers, **not** against the real clips (no real run compared
  them with recorded `H.S`), and no djmd, `color_md`, LRF or real SRT sidecar
  was available. Full SP-08 gates (djmd GPS/altitude, 100% color where
  supported, LRF classification) remain open.
- The ffprobe JSON parser has been exercised on real Windows ffprobe 9.0.1
  output for six Mini 3 files only. HEVC/HLG and 4:2:2 behavior is covered by
  authored synthetic JSON, not real files.
- User overrides cover model and color profile only; storing them
  (Editable-domain, undoable) is outside this crate.
- The 5 s gap, 100 m/s glitch and 0.5 m heading thresholds are conservative
  engineering defaults, not tuned on real flights.

