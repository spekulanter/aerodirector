# AeroDirector — DJI Media

> **Reference only.** The DJI format facts here are still useful. Its Phase 0 requirements (ledger, egress budgets, SQLite state domains, extractor registry) are superseded by [PLAN.md](PLAN.md).

- **Status:** planning baseline, 2026-10-05. **No DJI clip has been probed yet.** Every per-model claim marked UNVERIFIED waits on the sample corpus (§8, owner **Q3**, spike **SP-08**).
- **Sources:** [`research/dji-skycut-nle.md`](archive/phase0/research/dji-skycut-nle.md) (R-DJI) §A; proposal §6.1–6.3 and §7; C01, C04, C06, C10, C11, C16 and D#4, D#13, D#18, D#19 in [`proposal/CLAUDE_RESPONSE.md`](archive/phase0/proposal/CLAUDE_RESPONSE.md); brief §5, §11, §13, §35, §43.
- **Related:** [PRODUCT_SPEC.md](archive/phase0/PRODUCT_SPEC.md) · [AI_DIRECTOR.md §1](archive/phase0/AI_DIRECTOR.md) (Footage Intelligence) · [UI_UX.md §4](archive/phase0/UI_UX.md)

> Optimize for DJI, but never restrict to it (brief §5). Non-DJI MP4/MOV goes through the same path with fewer claims.

---

## 1. Format matrix

The full per-model table, with links to spec pages, is in R-DJI §A.1 (VERIFIED from dji.com spec pages unless marked). Summary of what the engine must handle:

| Characteristic | Range across current models | Handling |
|---|---|---|
| Container | MP4 (all); MOV (Mavic 3 Pro ProRes); **OSV** (Avata 360 360° mode) | Demuxer whitelist `mov,mp4,m4a,3gp,3g2,mj2` (C16 I-4). **OSV is unsupported** in the MVP and shown as a matrix row. |
| Video codec | H.264, H.265/HEVC, H.264 **ALL-I** (Mavic 4 Pro), ProRes 422 HQ/422/LT (Mavic 3 Pro Cine) | FFmpeg LGPL decoders in workers. ProRes and ALL-I always get timeline proxies. |
| Bit depth / chroma | 8-bit 4:2:0; 10-bit 4:2:0 (dominant pro mode); **10-bit 4:2:2** (ALL-I, ProRes) | 4:2:2 is not hardware-decodable on most consumer GPUs (UNVERIFIED per GPU) → software decode + proxy. Any 10-bit source with an 8-bit proxy gets the *approximate color* badge (C11). |
| Resolution | up to 6K 6016×3384 (Mavic 4 Pro), 5.1K 5120×2700, DCI 4K, 4:3 sensor modes (3840×2880), vertical 1512×2688 / 1080×1920 | Sequence size is independent of source size; scaling is resolution-independent (C07) |
| Frame rate | 24/25/30/48/50/60 + high fps 100/120/200/240, integer and NTSC (1000/1001) | Sequence rates are whitelisted rationals (C01). High-fps sources offer the **conform** choice: *Slow motion* (speed = seq/src) or *Real time*. The choice is remembered per project and can be overridden per clip. |
| Color mode | Normal, D-Log (Mavic 3/4 Pro), D-Log M, HLG | Detection cascade §4; technical input transform §6 |
| Bitrate | 75 Mbps … 200 Mbps H.26x; 1.2 Gbps ALL-I; ~3.8 Gbps ProRes HQ | Per-volume IO tokens in the scheduler; full-hash and proxy jobs share the volume budget (C06, C15) |
| Audio | Usually none on drones; present on some models and non-DJI media | Handled by the audio contract; speed ≠ 1× mutes audio by default |
| Sidecars | `.SRT` (only if "Video Subtitles/Captions" was on), `.LRF` (low-res H.264, about 720p, fps per model UNVERIFIED) | §5, §7 |

## 2. Extractor plugin architecture

- **Crates.** The work is split along the architecture's dependency rules ([ARCHITECTURE.md](archive/phase0/ARCHITECTURE.md)):
  - **`aero-dji`** holds the pure parts: the `MetadataExtractor` trait, `Claim` types, the resolver, and the pure parsers (filename, udta atoms, SRT, djmd, LRF sibling matching). No FFmpeg, no Win32, no I/O beyond the bounded reader it is handed. Fuzzed; compiles and tests on Linux (WSL lane).
  - **`aero-media`** holds the adapters that need FFmpeg or a probe: the `ffprobe` extractor (libav probe), LRF validation against the original's probe, and the parser for the optional `exiftool` output. It implements the `aero-dji` trait.
  - **`aero-platform`** launches every process: the frame worker and, when enabled, `exiftool`. It uses argument arrays, Job Objects and Low IL. No extractor starts a process itself.
- **Where it runs.** All untrusted bytes are parsed **in the persistent frame worker** (`aerod-frameworker`, Low IL, launched by `aero-platform`) as part of the probe batch. The worker links `aero-dji` and `aero-media`. The parent receives typed claims over IPC.

  > This applies C16 I-1 ("no untrusted parsing in the app process") to metadata as well as decode. The proposal ran extractors in-process.

```rust
trait MetadataExtractor {
    fn id(&self) -> &'static str;                  // "ffprobe", "dji.filename", "dji.udta", "dji.capabilities", "dji.srt", "dji.djmd", "dji.lrf", "exiftool"
    fn version(&self) -> u32;
    fn applies(&self, ctx: &ProbeContext) -> bool; // cheap: extension, make atom, sidecar presence, track handler
    fn extract(&self, ctx: &ProbeContext, budget: ReadBudget) -> Result<Vec<Claim>>;
}
struct Claim { field: Field, value: Value,
               confidence: Confidence,   // Certain | High | Guess
               provenance: Provenance }  // extractor id@version + location, e.g. "SRT frame 1", "djmd sample 0 field ColorMode"
```

**Registration and merging:**

- Extractors are registered **statically** at compile time; there is no dynamic loading.
- A **resolver** merges claims into `MediaMetadata` using per-field precedence, then confidence. It keeps *every* claim, which powers the provenance tooltip ("D-Log M — from SRT `color_md`, frame 1").
- Re-running an extractor with a new version replaces only its own claims.

**Shipped extractors:**

| Extractor | Crate | Reads | Notes |
|---|---|---|---|
| `ffprobe` (libav probe in the worker) | `aero-media` | Container, streams, VUI tags, rotation, SAR, edit lists, `tmcd` | Forced format per probed type; no manifest demuxers (C16 I-4) |
| `dji.filename` | `aero-dji` | `DJI_YYYYMMDDhhmmss_NNNN_D` and legacy `DJI_NNNN` | Weak evidence (Guess or High) |
| `dji.udta` | `aero-dji` | Make and model atoms | Layout UNVERIFIED → SP-08 |
| `dji.capabilities@1` | `aero-dji` | Resolved model and versioned model capability table | Post-model-resolution inference, separate from recorded metadata. A supported non-Guess DJI Mini 3 model claim emits Normal with High confidence, no source PTS, and the specification URL/date in provenance. Unknown models emit no color claim; recorded color evidence and user overrides retain precedence (§4). |
| `dji.srt` | `aero-dji` | Tolerant tokenizer for families 1, 2, 2b, 2c, 3, 3b (R-DJI §A.4) | HTML stripped. `[k: v]` groups with multiple pairs, `NAME(a,b,c)`, `NAME:valueM`. Per-family unit rules (e.g. `fnum: 280` → f/2.8, sanity rule >30 ⇒ ×100). |
| `dji.djmd` | `aero-dji` | Protobuf timed-metadata track (`djmd`, handler `DJI meta`/`CAM meta`) | `prost` with `.proto` schemas vendored from telemetry-parser (MIT/Apache, git-pinned). Mini/Air/Mavic field paths are **ported from ExifTool's tag tables as facts, never as code**. Model is taken from the first field `1-1-1` (protocol name, e.g. `dvtm_Mini4_Pro.proto`). |
| `dji.lrf` | `aero-dji` (matcher), `aero-media` (validator) | Sibling `.LRF` | The pure matcher pairs files; the validator compares probes (§5) |
| `exiftool` | `aero-media` (output parser), `aero-platform` (process) | `-ee` djmd/dbgi | **Optional, off by default.** A separate process at version ≥13.59, using a user-pointed install (not bundled in the MVP; the bundling decision belongs to the licence audit). It fills gaps for models our djmd reader doesn't know yet. |

**ffprobe text vs ffprobe process (SP-08 slice 2):** `aero-dji::parse_ffprobe_json` is the *pure* part of the `ffprobe` extractor. Its input is the bounded text of `ffprobe -show_streams -show_format -of json`, produced elsewhere (the worker adapter in `aero-media`, or an operator for the inspector); it never launches anything. It returns facts, not claims: codec/profile, `pix_fmt` → bit depth, size, `r_frame_rate`/`avg_frame_rate` as reduced rationals, color primaries/transfer/matrix tags, video-stream and container duration and bit rate, and the container creation time. Missing, `N/A`, `unknown` and implausible values are `None`. Tags that can carry identity (location, serial comment) are never read.

**Safety:**

- Fuzz targets: SRT tokenizer, djmd decoder, `.cube` parser.
- Reads are bounded by `ReadBudget`.
- Malformed input yields **fewer claims, never a panic**.
- SRT text, filenames and atom strings are untrusted. They reach agents only as typed data fields ([MCP_DESIGN.md §4](archive/phase0/MCP_DESIGN.md)).

## 3. Telemetry normalization

```
RecordedTelemetry {                       // Registry domain
  source: Srt | Djmd | Merged, extractor@version,
  time: per-sample SrcTime (native rational, relative to the media's source origin — C01 §3),
  channels: { lat, lon, abs_alt_m, rel_alt_m, speed_h_mps, speed_v_mps, heading_deg,
              gimbal_pitch_deg, gimbal_yaw_deg, gimbal_roll_deg, drone_pitch_deg, drone_yaw_deg, drone_roll_deg,
              iso, shutter_s, fnum, ev, ct_k, tint, color_md, focal_mm, home_lat, home_lon },
                                          // only channels the file actually recorded
}
DerivedTelemetry {                        // Derived domain
  from: RecordedTelemetry key, deriver@version,
  channels: { speed_h_mps?, speed_v_mps?, heading_deg?, dist_home_m?, … }   // computed, never recorded
}
```

The two names are deliberate: **recorded** telemetry is what the drone wrote, and it is registered with the media; **derived** telemetry is computed by us and is a cache.

**Normalization rules:**

- **Units** are normalized per SRT family plus the sanity rules.
- **Absolute time:** djmd `GPSDateTime` (UTC) wins over SRT local time.
- **Sample times** are mapped onto source time through the SRT frame counter or the djmd sample PTS, never by assuming a constant cadence.

**Derived channels:**

- Speed, heading and distance-from-home are **derived** from GPS deltas (1 s smoothing; home = first fix unless a HOME field exists) when the file did not record them.
  - *Implemented in `aero-dji::telemetry` (slice 2):* speed (m/s), heading (° clockwise from true north, direction of travel, not yaw) and cumulative distance (m) from **consecutive** fixes with exact rational times and integer arithmetic only (formula and units in the module docs). Every such value carries `Derivation::Derived`, never `Certain`. No smoothing is applied yet (at 1 Hz consecutive fixes already are the 1 s window); distance-from-home is not derived yet. Recorded `H.S`/`V.S` stay separate fields. Fixes more than 5 s apart are a gap (nothing derived across it), steps faster than 100 m/s are rejected as GPS glitches, and steps under 0.5 m have speed and distance but no heading.
- Derived channels live only in `DerivedTelemetry`, so the UI and agents can never present them as recorded. Every value shown or returned says *recorded* or *derived*.

**Storage** (state domains as in [PROJECT_FORMAT.md](archive/phase0/PROJECT_FORMAT.md)):

- **Registry domain:** the L0 **presence + summary** (duration covered, max altitude, distance, GPS bbox) written at import, and the full `RecordedTelemetry` as a zstd columnar blob (f64/f32, with a version header), keyed by `(source_generation, extractor@version)`. Like the other DJI claims, it is project-global and audited, and never part of the undoable edit history.
- **Derived domain:** `DerivedTelemetry`, keyed by `(recorded key, deriver@version)`. It can be deleted and recomputed at any time.
- Full decode of recorded telemetry is a background per-job worker task.

**Exposure:**

- The telemetry UI (graphs under the viewer) and `media_get_telemetry` arrive in Phase 2. Burned-in overlays and the flight map arrive in Phase 6.
- Toward agents, telemetry is metadata egress: location is minimized by default (2 decimals, no home point or serial numbers) and every result is recorded in the ledger ([MCP_DESIGN.md §7](archive/phase0/MCP_DESIGN.md)).
- **Optional:** absence of telemetry never blocks anything (brief §35).

## 4. Color-profile detection cascade

Evaluated in order; stops at the first **Certain** answer. Each step emits a Claim with provenance (R-DJI §A.2).

| # | Signal | Result | Confidence |
|---|---|---|---|
| 1 | SRT `color_md` (`default` / `dlog_m` / `hlg`) | Normal / D-Log M / HLG | Certain |
| 2 | djmd `ColorMode` (`DLOG_M=19`, `HLG=9`, `D_LOG=2`, …) when populated | as enum | Certain (per-model population UNVERIFIED → SP-08) |
| 3 | VUI transfer `arib-std-b67` → HLG; `smpte2084` → PQ (not a camera mode; post-processed file) | HLG / PQ | High |
| 4 | Model capability table (a model without log modes, e.g. Neo or Neo 2) | Normal | High |
| 5 | Image-statistics heuristic for 10-bit HEVC tagged BT.709 with no SRT and no djmd ColorMode: about 10 frames, luma 1st/99th percentile compression + low mean chroma | "D-Log M?" | **Guess**, shown as *D-Log M? — confirm* |
| 6 | **User override**, per clip or per batch ("all clips from this card") | as chosen | Certain (user) |

**Rules:**

- **VUI tags are not trusted for D-Log M.** Community reports say D-Log M is tagged BT.709/BT.709/BT.709 (VERIFIED-community).
- **D-Log M decode is provisional.** It is decoded as limited-range BT.709 matrix until the corpus says otherwise (C10 C-1).
- **User overrides are permanent.** An override is an **interpretation override in the Editable domain** (undoable, C04). It **always wins** and is never overwritten by re-probe, analysis or an agent. Agents can propose a different profile only inside a draft.
- **Accuracy targets:** 100% correct where SRT or djmd is populated; heuristic accuracy is reported, not gated (SP-08).

**Resolver as implemented (`aero-dji::resolve_summary`, SP-08 slice 2):**

- Per field, candidates are ranked: permanent user override, then Certain source claims (recorded metadata or probe), then High source claims, then capability claims (`dji.capabilities`), then Guess. The best rank wins and keeps its confidence, origin and first provenance; `superseded` counts lower-ranked candidates that disagreed.
- Two or more candidates of the *best* rank with different values are a **conflict**: the field stays unknown and a `Conflict` is reported. Nothing breaks a tie by guessing; a user override resolves it.
- Capability color is derived only from the *recorded* model, never from a user model override, and unknown or Guess models give none. VUI transfer is trusted only for `arib-std-b67` → HLG at High (step 3); BT.709 tags prove nothing and PQ is not mapped. Unknown stays unknown.
- Only model and color profile accept overrides today. The raw model code is a recorded fact and is not overridden.
- Media-card duration and bit rate are the **video stream's** values; the container's cover the data and subtitle tracks (DJI rounds subtitle coverage up to whole seconds, so a container duration can exceed the video) and are used only when the stream has none. The provenance says which one was used.

## 5. LRF as proxies

C11 defines two proxy roles:

- **Browse proxy.** The LRF of any fps, or our filmstrip. Used for media-card hover-scrub, filmstrips, thumbnails, and L1 analysis input. **Never placed on the timeline unless promoted.** A card with a matched LRF appears almost instantly (target ≤1 s).
- **Timeline proxy.** Frame-accurate and mapped, with precision recorded. An LRF is **promoted** to timeline use only when **all** of these match the original:
  - frame count;
  - the rational PTS map, normalized to the source origin;
  - rotation;
  - SAR;
  - color state (log or not, corpus-verified per model).

  Until promotion, or if it fails, the LRF stays browse-only and a generated proxy is queued under the user's proxy mode (Off/540p/720p/1080p).

**Generated proxies:**

- **Codec:** chosen by measurement in **SP-07**. The expected outcome is HEVC Main10 through a validated hardware route for log, H.264 short-GOP otherwise; DNxHR is measured but unlikely.
- **Format:** default 720p. GOP sized so that decode-to-target stays within about 0.25 s of frames. Intra-only for >60 fps if SP-07 requires it.
- **Never graded:** proxies have no LUT baked in.
- **Verification:** the proxy manifest records source frame ids, the PTS map, slow-motion/conform state, 4:2:2→4:2:0 conversion and color tags. Verification compares **rational** timestamps. The proxy is *provisional* until the asynchronous per-frame scan passes.

**Export always uses originals.**

## 6. LUT workflow (user-imported only)

- **No DJI LUTs are bundled or redistributed.** DJI publishes per-model "D-Log M to Rec.709" LUTs with no redistribution grant (R-DJI §A.6). DJI has never published the D-Log M curve or gamut.
- **First use per model.** When a D-Log M clip from a model without a library LUT is detected, the ingest summary shows: *"Download the official LUT for DJI Mini 4 Pro from DJI ↗"* (a deep link to DJI's download center) plus a drop zone. AeroDirector does not download it.
- **Library.** A dropped `.cube` goes to `%LOCALAPPDATA%\AeroDirector\lut-library\`, keyed by `(model, color_mode)` and used automatically for future clips.
- **Projects copy by hash.** Each project that uses the LUT gets a copy in `assets/luts/<sha256>.cube` and references it by hash (C04: editable-domain assets by content hash). This keeps projects portable. It is a copy of the user's own file inside the user's own project folder, not redistribution.

  > R-DJI §A.6 suggested storing only a hash + path. CLAUDE_RESPONSE C04 takes precedence.

- **Two distinct LUT roles (C10):**

| Role | Node | Controls | Default |
|---|---|---|---|
| **Technical input transform** | `aero.input_transform@1` (system-managed) | **No intensity.** *Bypass* is the only alternative. D-Log M = the user's official LUT at full strength. D-Log = whitepaper math or a user LUT. HLG = fixed recipe C-7 (BT.2100 → BT.2390 EETF → Rec.709). Normal = identity. | Assigned automatically by detected profile. A missing LUT → a *No LUT* warning badge on the clip and a `timeline_lint` issue. |
| **Creative LUT** | `aero.color.lut@1` | **Intensity** = mix in Rec.709-encoded space | None; added by the user or an agent |

- **Exposure for log sources.** *Exposure (log, approximate)* (`aero.color.source_adjust@1`) sits **before** the technical transform. It is the only place to pull down highlights that a technical LUT would clip. It is labelled approximate for D-Log M.
- **Clipping indicator.** A LUT's `DOMAIN_MIN/MAX` clamps its input; the monitor shows this as a clipping indicator.
- **LUT engine:**
  - Our own fuzzed `.cube` parser: 1D + 3D, `DOMAIN_MIN/MAX`, sizes up to 65³.
  - **Tetrahedral** interpolation in the compositor, identical for preview and export. FFmpeg `lut3d` is not used.
  - Validated against f64 oracles and real model LUTs (SP-07).
- **Grade in log** (grading before the input transform) is a Phase 6 toggle.

## 7. Media card fields

```
DJI_0048.MP4                                            ★★★★☆  ⚑ Pick
DJI Mini 4 Pro · 4K 3840×2160 · 50 fps · H.265 Main10 · 10-bit 4:2:0 · 01:42
D-Log M ✓ (SRT)   ·  LUT: Mini 4 Pro D-Log M → 709 ✓
Telemetry ✓ (djmd + SRT)  ·  Proxy 720p ✓  ·  LRF browse  ·  Analysed —
```

| Field | Source | Badge states |
|---|---|---|
| Filename | registry | offline (red), *Verifying* (relink, weak match), changed on disk (`SOURCE_CHANGED`) |
| Rating / pick / reject | user (Review) | AI labels sit **beside** them in amber (Phase 2) |
| Drone model, camera | resolver | provenance on hover; *unknown model* |
| Resolution · fps · codec/profile · bit depth/chroma · duration | `ffprobe` claims | high-fps → conform icon; 4:2:2 → *proxy required* |
| Color profile | cascade §4 | ✓ Certain (+ source) / ? Guess "confirm" / ✎ user override |
| LUT | library match | ✓ assigned / ⚠ *No LUT — download* / bypassed |
| Telemetry | L0 summary | ✓ (djmd/SRT/merged) / — none (neutral, not a warning) |
| Proxy | jobs | queued %, provisional, ✓, *approximate color* (10-bit → 8-bit) |
| LRF | matcher | browse / timeline (promoted) / mismatch |
| Analysed | Phase 2 | —, running, ✓ L1–L4 |

**Filters (brief §43):** drone model, resolution, fps, color profile, rating, pick/reject, analysed, labels (Phase 2), telemetry present, offline.

## 8. Sample corpus requirements (owner Q3 → SP-08)

**SP-08 is blocked until the owner names the must-support models and supplies the footage.** Must-support gaps block V1; other models become documented matrix rows.

**Coverage:**

- One clip per **model × color mode × codec × SRT on/off**, plus each clip's `.LRF`.
- Suggested candidates (R-DJI §E.1): Mini 4 Pro, Mini 5 Pro, Air 3S, Mavic 4 Pro (including **H.264 ALL-I 4:2:2**), Avata 2, Neo/Neo 2. Add Mavic 3 Pro (D-Log, ProRes MOV) if in scope.
- Also include, per must-support model:
  - a high-fps clip (100/120/240);
  - a vertical-mode clip;
  - a short (<5 s) clip;
  - a long (>10 min, multi-GB) clip;
  - a clip with audio (if the model records audio);
  - an SD-card folder structure exactly as written (`DCIM/DJI_*`).
- Short trims are acceptable only if produced **losslessly** (stream copy that preserves the `djmd` track); otherwise use full originals.

**Capture per clip,** stored with the expected-metadata JSON:

- `ffprobe -show_streams -show_format -of json`;
- `exiftool -ee -G3 -a -u` (dev machine only);
- telemetry-parser dump;
- VUI tags, YUV range, udta atoms, djmd ColorMode population, SRT family, LRF resolution/fps/frame count/color state.

**Storage and licensing:**

- The corpus lives **outside the repository**; tests read it via the `AERO_DJI_CORPUS` environment variable.
- Expected-metadata JSON lives in a **private companion repo**.
- Tests skip with a clear *unverified* status when the corpus is absent; a skip is never reported as passed (C23).
- **Never commit DJI footage, LUTs or assets.** Synthetic SRT fixtures in every family are authored by us.
- The corpus owner's permission for test use is recorded with provenance and a SHA-256 per file.

**SP-08 pass criteria:**

- model detected on 100% of clips;
- color profile correct on 100% of clips with SRT or populated djmd, with heuristic accuracy reported for the rest;
- all SRT families parse 100% without panic (fuzzed 10 min each);
- djmd GPS/altitude decoded for every must-support model;
- LRF classification correct.
