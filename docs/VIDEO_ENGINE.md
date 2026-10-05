# AeroDirector video engine

Decisions follow [C01, C07–C16, C24](proposal/CLAUDE_RESPONSE.md#1-verdicts-per-critique-item) and [Ruling 1](proposal/POLLY_SYNTHESIS.md#ruling-1--renderer-tie-break-wgpu-vs-d3d11-control). The contracts below are requirements; [Phase 0](ROADMAP.md) has not demonstrated them yet.

## Ingest, decode and derived media

Probe in the persistent Low-IL frame worker or pinned Low-IL ffprobe process; no user-supplied media parses/decodes in the app. Capture streams, codec/profile, dimensions/rotation/SAR, bit depth/chroma, native timebases/PTS, color tags, audio layout/edit lists and DJI L0 metadata with provenance. Register protected source/sidecar file identities, sampled digest and source generation. Show media cards from browse assets while proxy/hash/telemetry jobs proceed. Input protocols/demuxers are restricted by [security](SECURITY.md#paths-filenames-and-injection).

Decoder contexts belong to active **clip instances**, pooled by `(media,tier,device)` with last-position affinity; reuse only for forward requests within the GOP. Serialize seek/decode within each context. Two instances of one source at distant times need separate contexts. The v1 live set is at most seven: four active streams (two video tracks, one transition each), two prefetch streams, one paused-original lane. Beyond this, compile a cached section.

Preview admission budgets default to RAM 2 GiB / VRAM 1.5 GiB, covering decoded frames, DPB estimate `(refs + threads + extra_hw_frames) * frame_bytes`, queues, staging and textures before opening a decoder. These ceilings do not relax SP-03's stricter fixed-workload process-tree RAM gate. Cache frames by `(source_generation,stream,frame_id/PTS,tier)`. Generation tokens travel through decode/upload/compose/present/original-still replacement; cancelled GPU resources survive until their fence completes. **SP-05** gates seek identity, pool/memory behavior and shared-memory originals.

### Proxies, including DJI LRF

Browse proxies (LRF at any fps, filmstrips) serve hover/analysis; timeline proxies must be frame-accurate and fully mapped. Default generated resolution is 720p, with user quality tiers 540p/720p/1080p and Proxy Off. Never bake grading into the proxy. **SP-07** selects codec by measured decode cost, seek latency, size/hour and banding: short-GOP H.264 8-bit, validated-route HEVC Main10, or audited DNxHR. GOP targets approximately 0.25 seconds of frames, cap 30; >60 fps uses intra-only if measured playback would otherwise skip frames. Every 10-bit → 8-bit proxy, including Normal footage, carries **approximate color**.

Manifest records source frame IDs, rational PTS map relative to origin, source fps, slow-motion/preconform state, rotation/SAR, chroma conversion, color state and output tags. Compare rational timestamps across different container timebases. Until an asynchronous full per-frame scan passes, a generated proxy is provisional/browse-only. LRF promotion additionally requires corpus-verified per-model color equivalence, matching frame count, PTS map, rotation and SAR. Unknown/mismatched LRF stays browse-only. Full export uses originals.

Thumbnails/filmstrips use the same source containment rule as export; batch requests by media/folder. Waveforms are multiresolution peaks from worker-decoded PCM, with exact source origin/sample mapping. Store all artifacts under the [content/provisional cache key](PROJECT_FORMAT.md#content-keyed-cache-and-relink), including interpretation and generator version. UI loads sprites/peaks through `aero://`, not bulk JSON/base64. A strong hash is required before cross-source reuse.

## Scheduler and capability detection

Long export/proxy/hash/waveform/telemetry jobs use per-job workers. Persistent `aerod-frameworker` handles short probes/stills/original playback and recycles after 500 requests or 2 GiB RSS. All workers run under Job Objects at Low IL, with the **SP-10** GPU fallback and limitations documented in [security](SECURITY.md).

Single scheduler thread atomically acquires the entire vector `{decode_slots[adapter],encode_sessions[adapter],cpu_threads,ram_est,vram_est,io_tokens[volume]}`; never hold partial reservations while waiting. Preview permanently reserves one hardware decode slot, two CPU cores and one IO token per active volume. Prioritize interactive preview/seek, foreground export, proxies, then background analysis/hash. Cap FFmpeg threads to the admitted allocation. During playback pause background work at safe segment boundaries or cancel/restart jobs that cannot pause; priority alone is insufficient.

Cancel acknowledgment ≤200 ms; allow 1.5 s grace, stop process tree ≤2 s total, clean indexed owned outputs ≤5 s after exit. Record each timestamp. Partial outputs publish only through parent OutputCapability. Device loss is handled by host and workers; CPU crash containment cannot contain a shared GPU reset.

An encoder listed by FFmpeg is only a candidate. For each required route, run bounded **encode → mux → ffprobe → decode** tests with known H.264/HEVC Main10 fixtures, dimensions/rates/bit depths/tags/PTS, within 10 s per probe. Validate decode routes with actual hardware pixel formats. Cache by FFmpeg artifact hash + adapter LUID + driver + tested configuration; include transfer/format route. First-launch/background tests and pending first-export validation expose unknown/pass/fail separately, with re-test. Invalidate affected routes after driver/artifact change or runtime failure. Machine research observed NVENC/QSV pass and listed AMF fail; that does not certify other hardware or higher dimensions (**SP-02**).

## Render plans and renderer selection

Compile immutable branch@revision snapshot + settings into a pull-based RenderPlan: exact sequence output clock; active layers and mapped native source times; resolved versioned node chains, transition handles and normalized spatial parameters; deterministic sample-position audio graph. Validate online/unchanged source pins, asset hashes, known node versions and supported effects. Hash the full pinned job manifest plus backend, adapter LUID and driver. Record settings, engine/FFmpeg/encoder route identities and sanitized configuration in every export log.

For output frame k, sample `k * frame_duration`, select source by native rational half-open PTS containment, decode, upload, run per-layer chains and composite. Preview adds overlays/presents; export converts/reads back/encodes. AI provides typed presets/Commands, never FFmpeg argv. Effects unsupported by the selected backend need a passing canonical cached section or are excluded through an approved scope change.

**SP-03 bake-off:** wgpu is the primary candidate, compared with a small D3D11 control on a locked workload (two sources including distant-time instances, fixed LUT, transform, crossfade, title, audio; source specification omits title from the control). Record common-subset performance as well as full-workload results so the omission cannot become an undocumented gate waiver. No second complete effect library is built before selection.

Apply fixed gates before preference: 1080p60 two-proxy composition p95 ≤8 ms, missed ≤0.5%/10 min, edit→visible p95 ≤100 ms; process-tree RAM ≤1.5 GiB / VRAM ≤2 GiB, growth <100 MiB over last 20 minutes of 30-minute churn; 4K30 HEVC Main10 export ≥15 fps; cancel/UI response ≤2 s; G9 parity and independent oracle checks; correct 30-second 1080p30 WARP render with measured speed. A renderer failing any fixed gate is out. **Ruling 1:** if both pass, choose wgpu only when export throughput and preview frame-time p95 are both within 15% of D3D11; otherwise choose the faster eligible renderer. If neither passes, implement/test a CPU-assisted substitute or obtain owner scope change. A mixed speed result must be resolved in the pre-registered SP-03 comparison protocol, not by post-measurement preference.

Texture contract: NV12/P010 decode in system memory (hardware originals download in v1) → source-encoded `rgba16float` upload → f16 processing/composition → `bgra8unorm` preview. Export performs GPU output matrix/range/dither conversion to NV12/P010 **before** asynchronous readback into ≤3 staging frames; encoder consumes system memory. Spatial parameters use normalized sequence-height units, blur/sharpen sequence pixels × render scale; title layout is sequence-relative and rasterized at render size.

No v1 zero-copy promise. Route identity includes decode/compositor/encoder devices + LUIDs, formats and transfer mode. Prefer same adapter; validated QSV may explicitly choose Intel. Cross-adapter transfer uses system memory and is labeled. Zero-copy G7 work is later.

## Preview/export parity gates

Use the same plan/compiler, source rule, color/node math and mixer. Proxy playback is approximate; after pause replace with an original still (p95 ≤300 ms in SP-05). Quality ladder sheds video load first: proxies/lower resolution, cheaper preview effects with visible approximation, cached sections, deterministic proxy switch ≤5 s when originals cannot sustain playback. Do not change timeline duration or hide audio drift.

G9 compares originals at the same 1080p output size over ≥100 frames: exact source/transition boundary identity; pre-encode per-channel mean error ≤1/255 and p99 ≤3/255, including repeated same-backend runs. Separately compare to independent f64 color/LUT and rational-time oracles; two matching shader paths alone cannot establish correctness. Test ramps for monotonicity and preserve Main10 precision before grading. Report proxy precision differences separately and final lossy decoded export separately from pre-encode parity. Preview overlays never enter export.

## Audio Engine Contract v1 — C13, A-1…A-19

| ID | Required behavior |
|---|---|
| A-1 Internal format | 48,000 Hz f32 stereo master; fixed sequence audio rate, no internal clipping of mix headroom. |
| A-2 Positions | Absolute sample index `n = ceil(t_flicks / 14700)`, with sample instants inside half-open ranges. Counts derive from absolute endpoints, never rounded samples/frame. At 29.97 fps from k=0, successive counts **1602/1602/1601/1602/1601** sum to 8008 per five frames; this corrects C13's printed pattern to match its ceiling formula. |
| A-3 Source decode | Worker libavcodec honors edit lists and skip-samples/priming/padding. Native rational PTS relative to first presented video frame (first sample for audio-only). PTS discontinuity >1 ms inserts silence/drops samples to preserve that timeline. AAC priming fixture click lands within ±1 sample before resampling. |
| A-4 `chmap@1` | Mono duplicates at 0 dB, no pan law; stereo identity. 5.1: `Lo=L+0.7071*C+0.7071*Ls`, `Ro=R+0.7071*C+0.7071*Rs`, drop LFE. Other layouts use first two channels and item warning. |
| A-5 `resampler@1` | Persistent swr per clip instance to 48 kHz: filter_size=32, phase_shift=10, cutoff=0.97, no compensation; compensate `swr_get_delay`. Seek preroll is max(codec seek_preroll,2048 samples) + resampler delay; align input start to resampling period relative to origin (147 input samples for 44.1→48 kHz), discard output before target. SP-06 targets sample-exact seek vs continuous output after preroll. If it fails, export continuously from range start and disclose preview approximation. |
| A-6 Signal chain | Decode → channel map → resample → static normalization → per-sample gain envelope (interpolate dB, convert linear) → fades → mute → track sum → track volume/mute/solo → master sum → true-peak limiter → output. Fades: linear amplitude, equal-power sin/cos, or exponential −60 dB. Limiter: −1 dBTP, 4× detection, 1.5 ms lookahead, 50 ms release, deterministic continuous state. Video crossfade generates same-duration equal-power audio crossfade for overlapping audio. |
| A-7 Item speed | Non-1× source speed defaults to mute. Opt-in constant-speed pitch-preserving `atempo@1` operates on worker-decoded PCM via libavfilter; ramps and conformed slow motion always mute. |
| A-8 Normalize | BS.1770-4 integrated LUFS and 4× true peak measured on **used source range**, after channel map/resample, before gain/fades. Defaults target −14 LUFS, ceiling −1 dBTP; gain=min(target−LUFS,ceiling−TP). Cache by source generation, stream, source range, chmap/resampler/analyzer versions. Trim invalidates measurement: show normalize pending, preview retains last gain, export waits. ±0.5 LUFS criterion applies to isolated item; program loudness is later. |
| A-9 Mixer thread | Render 1024-frame blocks on worker thread; samples depend on absolute position, not segmentation. Same thread performs preview-only 48 kHz→device-rate conversion and stereo→device map (other channels silent). Lock-free SPSC device-format ring: capacity 250 ms, fill target 100–150 ms; segments tagged generation, sequence-sample start, rate, device-frame start. |
| A-10 Device | Own WASAPI shared-mode event-driven adapter via windows-rs, using IAudioClock and IMMNotificationClient. Callback copies ring into device buffer only: no allocation, lock, decode or resample. CPAL predicted timestamps are not the clock contract. |
| A-11 Master clock | Audible sequence time correlated to QPC using IAudioClock position and segment tags. Fit last second of samples by least squares; video follows device drift. Predict display QPC using next vblank/DXGI frame statistics + one present frame, calibrated in SP-06; evaluate sequence time there and floor to output frame. Repeat/count unavailable frames. Do not add device latency twice. Endpoint audibility assumptions need external SP-06 validation, particularly Bluetooth. |
| A-12 Fallback | Position-anchored QpcClock for absent/failed endpoint and shuttle/reverse; clock switches are position-continuous. Muted/audio-less projects keep silent device stream, so mute cannot change the master. |
| A-13 Underrun | Callback fills silence and skips missing ring positions, preserving sequence-time progression. Count underruns; >3 in 2 s invokes video quality reduction first. |
| A-14 Transport | Seek advances generation, flushes ring/resets contexts with preroll; callback drops stale data. Preview seek uses 5 ms fade-out/in. Play primes ≥60 ms; pause fades/drains for 5 ms then freezes clock. |
| A-15 Shuttle | Playback rate other than forward 1× mutes audio and uses QpcClock × rate. This transport rule is separate from A-7 constant-speed item processing. Scrub audio deferred. |
| A-16 Device changes | On invalidation/default-device change, position-continuous QpcClock while rebuilding/repriming new endpoint with new generation; hand back when first clock sample arrives. Video continues; audio gap target ≤500 ms; no endpoint continues silently. |
| A-17 Export | Same A-1…A-8 mixer/limiter continuously from range start; no device adapter/de-click/shuttle. Sample count=`ceil(end/14700)-ceil(start/14700)`. FFmpeg native AAC-LC, 48 kHz stereo; muxer signals 1024-sample priming via MP4 edit list. Audio/video PTS start at output zero. Same plan/build gives bit-identical **pre-encode** samples; encoder determinism measured. Decoded duration within one output video frame after priming/padding. |
| A-18 Parity | Identical decode/origin/map/resampler/normalization/limiter/sample positions. Preview-only device map/resample, seek de-click, underrun skip, shuttle mute; export-only AAC/priming edit list. |
| A-19 Gate | SP-06: three mixed-rate/layout tracks; external A/V ±20 ms/10 min, seek resync ≤200 ms, zero steady underruns, callback never blocks, exact pre-encode counts and repeat render, AAC click ±1 sample before resample, isolated normalization −14±0.5 LUFS / ≤−1 dBTP, hot-unplug gap ≤500 ms, no-device playback and Bluetooth ±40 ms. |

## Color pipeline v1 — C10, C-1…C-8

V1 is **SDR Rec.709 display-referred** in f16, with no HDR mastering/ICC claim.

1. **C-1 Decode:** VUI matrix/range converts Y′CbCr to source-encoded RGB; untagged ≥720 lines uses BT.709, lower BT.601, limited range. Corpus/model overrides handle DJI tags. Bilinear 4:2:0 chroma upsample honors siting (default left). Preserve super-whites/sub-blacks without clamping.
2. **C-2 Source adjust:** optional encoded offset/gain before technical transform. Log UI says “Exposure (log, approximate)”; D-Log curve from whitepaper, D-Log M estimate from corpus. This can recover values otherwise clipped by a LUT; it is not a physical scene-exposure claim.
3. **C-3 Technical transform:** Normal identity; D-Log M uses user's official `.cube` at full strength; D-Log whitepaper math/user LUT; HLG uses C-7. No intensity, only bypass. LUT domain bounds clamp inputs with clipping indicator. Output is Rec.709 encoded, BT.1886/γ2.4 intent. Do not bundle DJI LUTs without permission.
4. **C-4 Domains:** `lin(x)=sign(x)*abs(x)^2.4` and inverse delimit nodes. Display-linear: basic exposure, diagonal temperature/tint, blur, multiplicative vignette. Encoded: contrast/pivot, luma highlights/shadows/whites/blacks, Rec.709-weight saturation, sharpen, geometry/resampling, creative LUT (encoded mix intensity), crossfade/dips, premultiplied title/alpha over. Version every node's domain/math; compiler inserts conversions only at changes.
5. **C-5 Output:** encoded clamp [0,1], BT.709 Y′CbCr limited range; 8-bit TPDF ±0.5 LSB, 10-bit round without dither. Write/verify `bt709/bt709/bt709/tv` tags.
6. **C-6 Present:** non-sRGB `bgra8unorm` swapchain; document BT.1886 signal vs sRGB-ish desktop shadow mismatch. Advanced Color DWM maps SDR using user SDR-white. Paused originals and Bypass input transform are available; no v1 ICC management.
7. **C-7 HLG recipe `aero.input.hlg_to_sdr@1`:** inverse BT.2100 OETF → OOTF with 1000 cd/m² peak and system gamma 1.2 → linear BT.2020-to-709 matrix → scale 203 cd/m² to 1 → BT.2390 EETF on max RGB with ratio-preserving knee mapping [0,1000/203] to [0,1] → soft gamut desaturation toward luminance → inverse display-linear gamma 2.4. Freeze exact knee/gamut math against independent oracle in SP-07; changed peak/knee requires @2.
8. **C-8 Correctness:** independent CPU f64 references for transforms and tetrahedral `.cube` interpolation; legal/full ranges, super-whites, ramps, saturated/alpha patches, crossfades, actual model LUTs. Mean ≤1/255, p99 ≤3/255, monotonic ramps, no premature 8-bit Main10 quantization. Separate from G9 parity.

## Export tiers and presets — C12

**Guaranteed baseline:** H.264 High/Main **8-bit SDR**, AAC-LC 48 kHz stereo, MP4 through `h264_mf -hw_encoding 0` on every declared supported system. “Baseline” names the availability tier, not the H.264 Baseline profile. Support Windows 11 x64 Home/Pro/Enterprise; N editions require detected Media Feature Pack. Advertised dimensions/rates must pass SP-02, with ceilings ≤3840×2160 / ≤60 fps; 1080p30 and 2160p30 are mandatory GPU-less VM tests. SSIM ≥0.97 at locked preset bitrates, no gross sky/foliage/motion crop artifacts, measured speed. Failure requires an owner decision on evaluated OpenH264, Q1-gated GPL route or scope; never waive software availability.

Hardware H.264 and HEVC Main/Main10 are **validated-only**, not universal promises. If unavailable, show codec/bit-depth unavailability and require an explicit click to H.264 8-bit at higher bitrate or DNxHR HQX 10-bit MOV (only after SP-02 licensing audit). Never silently substitute or offer retry without a validated route.

| Preset | Requested route/format | Geometry/rate |
|---|---|---|
| YouTube 4K | Validated HEVC Main10; explicit H.264 choice if absent | 3840×2160, supported sequence rate |
| YouTube 1080p | H.264 High/Main SDR + AAC | 1920×1080, supported sequence rate |
| Social 9:16 | H.264 SDR + AAC | 1080×1920, ≤60 fps and route-tested |
| High Quality Archive | Validated HEVC Main10, high bitrate/CQ | Sequence size/rate within route limits |
| Custom | Only validated codec/profile/depth combinations | Explicit tested limits |

Preset bitrate tables are unresolved **SP-02**: lock them before quality tests and publish them with the support matrix. Show bitrate×duration estimates (CQ range). Export worker renders originals offscreen, converts to encoder input, muxes MP4 `+faststart`, and publishes a create-new output with sanitized plan/route/timing log. Agent final export requires human confirmation.

## FFmpeg build profiles and licensing

One pinned shared artifact set (headers/import libs/DLLs/EXEs) with SHA-256, runtime ABI checks, source archive, build configuration and per-file license record. FFmpeg 9.0.x / ffmpeg-next 9.x are proposal candidates, not presumed obtainable/compatible: **SP-02** verifies the coherent artifact and hardware FFI; raw binding fallback remains inside `aero-media`. A mismatched installed GPL probe build is never a shipping dependency.

Default is **LGPL-compatible under audited conditions in third_party**, excluding GPL/AGPL/non-commercial dependencies and `--enable-gpl`/`--enable-nonfree`. Required routes include MF, D3D11VA and relevant NVENC/QSV/AMF support, validated on actual hardware. Before public release, reproducibly build pinned sources in CI and provide notices/source/build/replacement instructions; DLLs reside beside the app and remain replaceable. Product license is open Q1. Optional GPL/x264/x265 software routes need that decision and a separate audited distribution profile; they are not a runtime checkbox. OpenH264 runtime distribution and DNxHR are evaluated/audited candidates, not accepted licensing conclusions. [Video research](research/preview-video-engine.md#73-licensing-and-bundling) supplies the investigation trail.
