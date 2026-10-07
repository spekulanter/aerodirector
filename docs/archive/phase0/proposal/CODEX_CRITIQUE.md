# AeroDirector — independent Codex technical critique

**Planning loop:** step 4, Claude proposes → Codex challenges → Claude responds → Polly synthesizes.  
**Date:** 2026-10-05. **Verdict:** retain the architectural direction, but do not adopt the proposal unchanged. Five correctness or safety contracts block adoption; nineteen further major issues need amendments or explicit feasibility gates. One minor issue concerns the development checkout.

This is a critique, not an implementation or an amended proposal. The authoritative requirements are `Hlavny Prompt.txt`; all four reports under `docs/research/` were read. Proposal references below use `ARCHITECTURE_PROPOSAL.md` line numbers at review time. `R-PV`, `R-CX`, `R-AI`, and `R-DJI` denote the corresponding research reports. Research recommendations are evidence to challenge, not authority to rubber-stamp.

**Severity:** BLOCKER means the architecture cannot promise its stated correctness/safety or baseline functionality until this is resolved. MAJOR means substantial engineering, reliability, or delivery risk. MINOR means a bounded amendment. A blocker here does not mean a prototype is forbidden: a spike can resolve it.

**Evidence limits:** existing machine smoke tests are not new benchmarks. Additional primary documentation/source checks and exact arithmetic were performed for this critique; no editor, GPU integration, installer, inference session, or media job was executed. Proposed thresholds below are acceptance contracts, not measured results. Claims of current library/API behavior should ultimately be pinned to the spike's actual versions.

## The five deliberately contentious choices

| Choice | Independent judgment |
|---|---|
| wgpu/WGSL instead of D3D11-first | A defensible proxy-first candidate, not yet a winning backend. R-PV itself allows measured CPU proxy uploads. Reject the argument that parity is free and export readback automatically acceptable; benchmark an end-to-end export and a small D3D11 control. C07–C08. |
| AI branches, replay on accept | Endorse isolated drafts and one-step undo. Reject replay based only on valid IDs and bounds: it can silently overwrite valid human edits. Start with accept only on an unchanged editable base. C02–C04. |
| Rec.709 display-referred v1 | Endorse SDR delivery and model-specific user LUTs; ACES is not necessary. Specify encoded versus linear domains and preserve adjustable source data before a clipping input transform. C10. |
| One OS process per media job | Endorse per-job isolation for long transcodes and exports. Small reads need batching, heavyweight inference benefits from a persistent bounded worker, and Job Objects do not contain a shared GPU reset or sandbox a decoder exploit. C15–C16. |
| MCP and drafts in Phase 1 before UI | MCP is required by the brief's MVP criteria, so moving it earlier is justified. A broad tool catalog and branch machinery are not prerequisites for proving usable playback/edit/export. Keep a small MCP slice beside a minimal UI vertical slice. C19, C21–C22. |

## Findings

### C01 — MAJOR — Flicks are useful common ticks, not a lossless source-time model

**Proposal:** §4.1, lines 278–281; §4.3, lines 324–325; §4.8, line 357.

**Problem and evidence:** the common-rate arithmetic is correct: a 29.97 frame is 23,543,520 flicks, a 48 kHz sample 14,700, and a 44.1 kHz sample 16,000. However, a microsecond is 705.6 flicks and a nanosecond 0.7056. R-DJI §C.2, lines 287–295, explicitly preserves media's native time base. Quantizing every source PTS contradicts the claim that rounding can *never* change interval selection. For a boundary at 2 µs, nearest conversion produces 1,411 flicks; that instant is actually slightly *before* 2 µs, but comparison with the rounded boundary selects the next interval. This is a counterexample to the guarantee, not a claim that ordinary DJI frames regularly fail.

The proposal also gives two selection rules: interval containment in §4.1, nearest frame in §4.3. They differ at mixed-rate cuts. `{frames}` does not state whether it refers to sequence frames or source frames when trimming. Returning only video frame/timecode positions loses sample-accurate audio positions. Drop-frame numbering, MP4 edit-list origin, negative PTS, and the last-frame interval are unspecified. `i64` flicks span about 414 years; JavaScript's exact integer range spans only about 147.75 days, so epoch timestamps cannot share an ordinary JSON-number representation.

**Amendment:** use sequence frame indices plus rational sequence rate for video edits, sample indices plus rate for audio, and native `(pts, time_base, frame identity)` for sources. Keep flicks as a derived/common scheduling coordinate if useful. Compare rational source boundaries with checked `i128` intermediates; quantize only at explicit output/edit boundaries. Define half-open ranges, one selection policy, timecode numbering, separate source/sequence `TimeArg` schemas, and safe JSON serialization. Property-test fractional rates, VFR, edit lists, high-fps conform, and timestamps around every rounding boundary. No need to invent a fully general per-track timeline if the sequence frame grid is enough.

### C02 — BLOCKER — Replay-on-accept does not detect semantic conflicts or preserve inverse correctness

**Proposal:** §3.3, lines 244–252; §14.1 A7, line 1159.

**Problem and evidence:** ID-based addressing detects a deleted item, not a concurrent valid edit. Base exposure is 0; a user changes it to +1; the draft sets it to −0.5. The draft op validates and silently overwrites the user's +1. If its precomputed inverse restores 0, undo also destroys the human edit. Base clip A starts at 10 s; a ripple command expands into moves for A/B/C. The human inserts X earlier; replaying the old absolute moves can place valid clips at unintended positions. A moved item can still have a valid trim, so the proposal's example conflict is not guaranteed to be reported by bounds validation. Brief §9, lines 510–535, and §44, lines 1850–1852, require safe review and protection of manual decisions.

“Accept the rest” is dangerous when later ops depend on a rejected split, insert, ripple, or transition. Submitted drafts can be immutable while main keeps changing, but an acceptance diff must then show *current main → proposed result*, not only the original branch diff.

**Alternative:** MVP accepts a draft only if the **editable** main revision equals its base. Otherwise preserve the draft, show comparison, and offer regeneration from current main or an explicit reviewed replacement of a range. Manual editing stays available throughout. This needs no merge engine or long lock. If stale acceptance is later required, compute a three-way field diff against base, detect write/write and structural read dependencies, apply dependency-complete groups, validate the final candidate, and generate inverse ops from **current main** inside the acceptance transaction. Re-check main before commit. Non-HEAD revert needs these same conditions. Add the concrete exposure/ripple/split scenarios above to the acceptance suite before implementing replay.

### C03 — MAJOR — A stale revision is not an idempotency receipt

**Proposal:** §3.2, lines 229–240; §9.3, lines 760–767.

**Problem and evidence:** a lost reply followed by `STALE_REVISION` could mean the original edit committed, or another writer committed while the original edit failed. `last_txn_summary` cannot distinguish these. With optional `expected_rev`, duplication remains possible. The envelope includes a client-generated command ID, but the MCP mutation catalog omits it and the database schema has no explicit deduplication record. The 24-hour lifetime also does not cover indefinitely resumed conversations. R-CX §13, lines 532–538, calls for operation identities and safe retries separately from revision checks.

**Amendment:** require a stable `request_id` on mutations and job starts, scoped to an authorized project/task; the retry must reuse it. Persist request ID, input digest, target, and exact committed result atomically with the transaction. Return that receipt **before** checking a stale precondition on retries; reject reused IDs with different inputs. Keep receipts for the task/project retention period and expose a receipt query. Require `expected_rev` for ordinary draft edits. Test commit-then-disconnect, reconnect, concurrent writers, and application restart. Server-minted batch handles are an option when models cannot reliably retain request IDs.

### C04 — MAJOR — Undo, branch snapshots, and durable background jobs need distinct state domains

**Proposal:** §3.3–3.4, lines 245–266; §4.7, lines 348–351; §5.2–5.3, lines 400–436.

**Problem and evidence:** checkpoints contain `timeline_json`, but the revisioned model also depends on sequence settings, imported LUTs/fonts, media IDs, profile overrides, and audio normalization. Some live in mutable tables outside that snapshot. The proposal does not say which changes are branch-local, which are global, and which old revisions pin. A relink or profile change during export can change the pixels for an unchanged revision. `SetProxyReady` as a system edit can advance HEAD while an agent works, produce irrelevant stale conflicts, or enter undo. A durable edit followed by an in-memory enqueue can lose its promised job if the app crashes between them.

Append-only undo transactions plus `undo_cursor` do not alone define undo-after-undo, redo invalidation, accepted-draft grouping, and system-edit skipping. Archiving old ops at migration makes old undo history unusable unless explicitly rebuilt/reset. SQL/pure `apply∘inverse` tests cannot establish these policies without a defined state model.

**Amendment:** separate editable project revisions from derived media/cache/job status. One actor can still serialize both. Store a complete versioned editable snapshot or clearly specified referenced versioned entities; pin source identity, profile, LUT/font contents, node versions, and settings in each render job. Keep cache readiness outside editable revision/undo. Define the undo cursor as a stack of eligible user transactions, clear redo on a new edit, and state migration's undo-reset behavior with a backup. Persist job intent/outbox in the same DB transaction as the triggering change, dispatch after commit, and reconcile on restart. Atomically persist head, ops/inverses, receipt, and outbox before publishing an in-memory snapshot.

### C05 — MAJOR — The SQLite choice is sound; its durability, lock, and sync contracts are inconsistent

**Proposal:** §3.1, line 217; §5.1, lines 381 and 394; §5.3–5.4, lines 436–447; S8 and MVP #13.

**Problem and evidence:** §5.4 correctly allows recent loss on power failure with `synchronous=NORMAL`, but also says every acknowledged transaction is durable and there is nothing to lose. SQLite documents that WAL/NORMAL survives application crashes while committed transactions can roll back after power loss; FULL adds commit synchronization. These are different product promises. A metadata `.lock` checked by PID is not an atomic project lock: simultaneous open and PID reuse remain undefined. Two app instances can each hold valid but divergent in-memory snapshots even if SQLite serializes their SQL writes. [SQLite synchronous contract](https://sqlite.org/pragma.html#pragma_synchronous).

A one-time sync-folder warning cannot make an active DB/WAL/SHM triplet safe to copy as a project. The proposal's own sync concern is justified, but automatic detection is heuristic. Long read transactions and actor-thread checkpoints can also grow WAL or create tail latency. SQLite's WAL documentation describes single-writer behavior, checkpoint tradeoffs, and shared-memory filesystem constraints. [SQLite WAL](https://sqlite.org/wal.html).

**Amendment:** default to WAL/FULL for edit commits, then measure latency; alternatively explicitly label NORMAL as app-crash safe rather than power-loss durable. Use a held exclusive OS lock on a stable project file, with `.lock` metadata only for explanation, and reject a second writer. Run rusqlite on a dedicated blocking actor thread from the beginning; never run synchronous DB work on a general Tokio executor task. Bound queues, checkpoint outside latency-sensitive actions, and handle disk-full/I/O errors without publishing a false success. Recommend projects outside sync folders; provide a consistent close/online-backup package for sync rather than promising live sync. Test process death and VM power interruption separately.

### C06 — MAJOR — The sampled fingerprint is a locator, not a content address

**Proposal:** §5.1, line 394; §5.5, lines 452–459; §6.3, line 501; §14.1 A13, line 1165.

**Problem and evidence:** xxh3 over three 1 MiB windows reads only about 0.079% of a 4 GB file. Two equal-size/equal-duration files with equal sampled windows and a changed unsampled frame have the same fingerprint **by construction**, regardless of the hash algorithm's collision probability. The proposed fallback to full BLAKE3 needs a collision detector that is not specified. Silent reuse could return the wrong proxy, analysis, or footage after relink. This critique also challenges R-DJI's sampled-identity suggestion, not just Claude's adoption.

Making a full hash mandatory on initial import would damage latency: at 100 MB/s, reading 4 GB takes at least 40 s; a 100 GB card about 1,000 s. These are bandwidth arithmetic, not measured SD performance. Source hashing and proxy generation must share the same I/O budget. Global cache identity also needs source stream selection and transformation versions, not just a file locator.

**Alternative:** use `(volume/file ID where available, size, mtime, sampled digest)` for fast discovery and a source-generation handle. Use a provisional cache namespace per discovered file; compute a streaming full BLAKE3 in a low-priority job, then safely promote verified entries. Cross-file deduplication/relink claiming identical content requires the strong identity; weak matches are candidates only. Define change detection and invalidate all dependencies if the source changes. Include stream index, timing map, decode/color interpretation, dimensions, codec settings, and generator version in artifact keys. Test two fixtures that differ only outside sampled windows and simultaneous duplicate generation/clear-cache requests.

### C07 — MAJOR — wgpu is a credible candidate, but the export cost is understated and parity is not free

**Proposal:** §6.6–6.7, lines 535–567; §6.9, line 596; S2–S4, lines 1080–1082.

**Problem and evidence:** 1080p60 NV12 upload is 186.6 MB/s per stream, a reasonable candidate for a proxy-first design. R-PV line 7 explicitly allows measured CPU uploads, so this departure need not be rejected on principle. However, the proposed working surface is **RGBA16F**, not RGBA8: 4K readback is 66.36 MB/frame, 1.99 GB/s at 30 fps, 3.98 GB/s at 60 fps. RGBA8 is the quoted 33.18 MB/frame but prematurely limits Main10 output precision. This excludes original decode download, YUV conversion, extra staging copies, and upload to NVENC/QSV/AMF. Non-realtime export still needs an agreed acceptable render time and responsive UI; S4 gives no throughput or memory ceiling.

Identical shaders help but do not fix gamma conversion, premultiplication, scaling, chroma sampling, or preview/export dimensions. Pixel-radius blur/sharpen and title metrics need a sequence-resolution contract. The plan hash omits explicit pinned source/LUT/font identities and backend details. A WARP-rendered single frame proves correctness only, not a usable CPU fallback.

**Alternative:** retain wgpu as a Phase 0 candidate and build one small D3D11 control against the same workload. Specify texture formats at every edge. Convert RGBA16F to NV12/P010 on GPU before readback if that wins, or use a bounded asynchronous staging ring and measured CPU conversion/upload. Define no more than three in-flight output frames, cancel behavior, export speed, peak RAM/VRAM, and preview degradation budgets. Define effect sizes in sequence pixels or normalized coordinates. Compare original-input pre-encode images and independent reference math; separately assess proxies and decoded final files. Record all immutable dependencies in the job manifest. Do not build two complete effect libraries before selecting a backend.

### C08 — MAJOR — D3D11VA → wgpu → hardware encoder interop is a separate architecture gate

**Proposal:** §6.7, lines 547–558; §6.9, line 596; ADR 0007.

**Problem and evidence:** the initial CPU transfer is explicit and therefore honest, but the “optimization” can determine whether full-resolution export is practical. FFmpeg D3D11 frames contain a texture and array-slice index; wgpu's Windows backend is D3D12. R-PV §4.4, lines 154–164, identifies resource flags, planes, lifetime, fences, and hybrid adapters as unresolved. A D3D11 decode surface is not automatically shareable or shader-readable; opening shared textures has API/resource constraints. [Microsoft shared-resource contract](https://learn.microsoft.com/en-us/windows/win32/api/d3d11/nf-d3d11-id3d11device-opensharedresource).

An RTX encoder, Intel decoder, and default wgpu adapter can span adapters. Adapter inventory alone does not bind a route. D3D11On12 is not evidence that an arbitrary driver-owned decoder texture can simply be wrapped/imported into safe wgpu. A CPU download path can also block the decode thread or hold scarce DPB surfaces while the GPU is busy. Export interop is not covered by the preview-only G7 claim.

**Amendment:** define route identity as decode device/LUID + compositor backend/LUID + encoder device/LUID + formats + synchronization/transfer mode. Prefer a same-adapter route. State that v1 has no zero-copy guarantee. Spike retained `AVFrame`/`AVBufferRef` ownership, decoder-array slice copies, shareable resources, native-handle import through the pinned wgpu HAL, and GPU completion fences. Trace preview **and export**, including 10,000 frames/seeks and cancellation/device loss. Count GPU copies and CPU downloads explicitly. If the bridge requires unsafe unsupported HAL behavior or export throughput fails, choose D3D11 for v1 or a documented CPU export tier; D3D12VA is a separate tested candidate, not an automatic rescue.

### C09 — MAJOR — The child-HWND airspace workaround needs an input/lifecycle contract

**Proposal:** §0 #6; §2.4, line 194; §12.2, lines 1000–1004; S2, line 1080.

**Problem and evidence:** arranging HTML around an opaque monitor and hiding it for modals is sensible; the proposal *does* address basic airspace. Its S2 reduces R-PV G6, line 439, to rectangle accuracy and a freeze swap, omitting mixed-DPI monitor moves, focus, mouse capture, keyboard routing, minimize/restore, fullscreen, and suspend/resume. CSS stacking cannot cover an independently raised HWND (R-PV lines 138–150). A child receives focus on click, so Space/J/K/L can stop reaching DOM handlers. Tooltips, drag ghosts, dropdowns, browser context menus, and native file dialogs also create overlap cases. A screenshot during playback may be stale or reveal private footage unexpectedly.

Transparent-WebView layering is not necessarily a cheaper fallback: transparency does not solve hit testing, focus, or controller hosting. A separate monitor is technically simpler but changes the premium editing UX and requires an explicitly accepted product limitation.

**Amendment:** define parent/sibling HWND topology, UI-thread ownership, z-order, clipping, focus and accelerator forwarding, mouse capture, surface recreation, and zero-sized-window behavior. Define CSS/client/physical coordinate conversion for per-monitor DPI **and WebView zoom**. Add a modal transition handshake: freeze a known presented frame, acknowledge native hide, show DOM dialog, restore geometry/focus on close; specify whether playback continues or pauses. Test monitor movement, 100/125/150/200% scaling, rapid panel resize, 80/100/125% web zoom, context menus, export/settings/file dialogs, Alt-Tab, drag/drop, and keyboard actions after clicking video. Preserve ≤1 physical-pixel settled geometry error; test restore and device loss. If embedding fails, try the separate monitor immediately; make transparent layering an optional separate spike.

### C10 — MAJOR — SDR Rec.709 is appropriate, but the proposed color math lacks a complete domain contract

**Proposal:** §4.5; §6.8, lines 571–592; §14.1 A9.

**Problem and evidence:** the unavailable D-Log M curve does not force ACES, and the official display LUT is a reasonable default (R-DJI lines 180–199). But “linear-light math inside nodes that need it” leaves encoded-vs-linear crossfades, alpha compositing, exposure, highlight handling, and LUT domains undecided. An identity Normal input transform is not an identity if the downstream target is linear. Rec.709 OETF, BT.1886 display EOTF, an sRGB swapchain, and Windows desktop/HDR presentation are not interchangeable labels. YUV matrix/range, primaries, chroma siting, metadata defaults, output tags, and final dithering must also be explicit.

After an input LUT clips highlights, lowering exposure cannot recover them. f16 storage does not undo that loss. Blending a D-Log M input transform with identity by “intensity” blends different color encodings; creative-LUT intensity is a different operation. “BT.2390-style” does not fully specify an HLG transform: reference peak, HLG system gamma/OOTF, gamut conversion, and target black/white remain needed. This is an underspecified output-transform design, not evidence that a display-referred workflow is inherently wrong.

**Alternative:** keep SDR Rec.709 delivery and the user's official LUT without claiming an invented scene-linear D-Log M transform. Specify a clear graph: source YUV interpretation → optional documented pre-transform correction → technical LUT at full strength or explicit bypass → defined display RGB → decode to linear for compositing/linear operations → defined display/output encoding. Distinguish a technical input transform from a creative LUT. Keep ungraded original/proxy samples available; add a simple before-LUT correction stage where useful and name it honestly rather than promising physical scene exposure. Document clipping and preserve out-of-range values until the intended output boundary where feasible. Write an explicit HLG-to-SDR recipe and Windows SDR/HDR-desktop presentation policy. Validate legal/full-range ramps, saturated patches, superwhites, alpha, crossfades, and actual model LUTs against independent references.

### C11 — MAJOR — Main10 HEVC proxies trade precision for CPU decode/seek cost; LRF timing and color are unproved

**Proposal:** §6.2, lines 487–495; §6.7, lines 556–567; §8.3, line 703.

**Problem and evidence:** software-decoded short-GOP Main10 HEVC at 60/120/240 fps is a different workload from the cited 1–3 ms H.264 decode estimate. Ten-bit **Normal** footage exists in R-DJI's matrix, lines 48–56, so “Normal profile → H.264 8-bit” can also approximate color; the badge should not be limited to log sources. GOP=15 is a frame count, not a constant seek-time budget. Encoder support for GOP/B-frame controls must be verified on every fallback.

LRF equality of duration/fps/frame count does not establish per-frame mapping, origin, rotation, sample aspect, or color identity. A display-transformed LRF would be double-transformed by the original's LUT/HLG transform; unknown LRFs must not win just because they are smaller. Exact equality of MP4 per-frame PTS may reject a valid proxy when the muxer changes timebase; comparing raw integers is wrong, and a full per-frame scan at ingest can violate latency. R-PV lines 249–251 and R-DJI line 70 explicitly leave mapping/runtime behavior unverified.

**Amendment:** separate browse/analysis tiers from grading-capable timeline proxies. Choose codec by measured decode/seek cost **and** required precision: compare short-GOP H.264, Main10 HEVC, and a licensed 10-bit intra/intermediate candidate on the shipping build. The fallback can be a clearly labeled 8-bit proxy plus original paused checks. Preserve source frame IDs and a rational PTS mapping, normalize edit-list origin, and compare rational timestamps; complete expensive verification asynchronously before promoting a provisional proxy to frame-accurate status. Unknown or mismatched LRFs are browse-only. Include source fps, preconformed slow motion, VFR, 4:2:2 conversion, color state, and output tags in the proxy manifest. Badge every precision/color approximation, including ten-bit Normal footage.

### C12 — BLOCKER — The LGPL software fallback does not fulfill the universal export/preset promise

**Proposal:** §1.3 W6; §1.4, line 73; §6.4, line 511; §6.9, lines 599–608; S4; MVP #12, line 1137.

**Problem and evidence:** `h264_mf` is a real potential software fallback, not a fiction. The inspected FFmpeg 9.0.2 encoder source has a hardware-encoding option defaulting to off; Microsoft documents an inbox H.264 encoder and quality/rate-control properties. That establishes an implementation path, not quality or availability for every target. [Pinned FFmpeg MF encoder](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n9.0.2/libavcodec/mfenc.c), [Microsoft H.264 encoder](https://learn.microsoft.com/en-us/windows/win32/medfound/h-264-video-encoder).

No audited unconditional HEVC Main10 CPU encoder is specified. The Microsoft HEVC reference documents Main 8-bit input/output, not an unconditional Main10 promise; newer/driver-specific transforms still require runtime proof. [Microsoft HEVC encoder](https://learn.microsoft.com/en-us/windows/win32/medfound/h-265---hevc-video-encoder). Therefore a Main10 archive/4K preset cannot promise the same declared codec/bit depth on a GPU-less system. “Retry H.265 with software” may offer no workable route. Optional GPL x264/x265 does not resolve the LGPL profile or a closed-source product automatically. R-PV lines 264 and 290–292 already warn about this gap.

**Alternative:** guarantee a tested baseline **H.264 SDR export tier** with explicit supported dimensions/rates and a measured `h264_mf -hw_encoding 0` route. Offer HEVC/Main10 only on validated routes; if unavailable, show an explicit H.264/8-bit preset change requiring user choice, not a silent format substitution or a dead retry button. If unconditional HEVC CPU output is required, resolve the encoder/license/product decision before promising it. Test the exact shipping artifact on a clean VM and Windows N/media-component variants in the declared support matrix. Measure matched-bitrate foliage, sky gradients, motion, bitrate stability, and speed against a reference; pin route-specific quality/GOP settings. OpenH264 is an evaluated alternative with artifact/distribution conditions, not an automatic BSD/patent-free fix.

### C13 — BLOCKER — The audio engine and playback clock are not specified enough to implement the promised editor

**Proposal:** §4.3, line 327; §4.6, line 344; §6.7, line 559; S3 G10; MVP #9.

**Problem and evidence:** “deterministic f32 mixer, fixed block size, one resampler setting” omits decode/sample formats, channel layouts/downmix, input rates, resampler delay, decoder/AAC priming, end padding, timeline silence, normalization scope, clipping/true-peak handling, and seek preroll/reset. At 29.97 fps a 48 kHz frame spans 1,601.6 audio samples; rounding each video frame to 1,602 accumulates error. Arbitrary device callback sizes cannot simply be assumed to equal the deterministic block size.

CPAL provides callback and **predicted playback** timestamps, not the blanket “output stream position” contract asserted here. A submitted-sample counter is not what is currently audible. WASAPI exposes a correlated device position/frequency/QPC mechanism. [CPAL timestamp API](https://docs.rs/cpal/latest/cpal/struct.OutputStreamTimestamp.html), [WASAPI audio clock](https://learn.microsoft.com/en-us/windows/win32/api/audioclient/nf-audioclient-iaudioclock-getposition). The sign and meaning of `t_audio + latency` are undefined and could double-count latency. Video-only projects, muted audio, absent devices, device changes, suspend, reverse J, and 2×/4× shuttle playback also need a clock/pitch policy. R-PV G10, line 443, requires seek recovery and no persistent crackles, not just ten-minute drift.

**Amendment:** specify 48 kHz float internal mixing, explicit channel mapping and gain/fade order, cumulative rational sample endpoints, persistent per-source libswresample contexts with delay compensation, and decoder/encoder priming rules. Normalize the defined selected range or whole asset and key the measurement accordingly; include true-peak protection and invalidation after trim/effects. Render audio on a worker into a bounded SPSC ring; the device callback only copies ready data and never allocates/locks/decodes. Export uses the same deterministic mixer and fixed sample counts; the device adapter alone resamples for hardware. Define a sample-position ↔ monotonic-time clock model using a proven CPAL/WASAPI adapter, a silent/no-device clock, underrun and seek-generation policies, and device rebuild behavior. Mute shuttle/reverse audio initially if needed. Add click/flash, 44.1↔48 kHz, multitrack fades, hot-unplug, seek, and AAC round-trip tests before declaring the engine feasible.

### C14 — MAJOR — One FrameSource per media/tier cannot serve unrelated simultaneous positions

**Proposal:** §6.7, lines 556–561; §2.4 preview controls; §3.5 event patches.

**Problem and evidence:** a timeline can place the same media in V1 and V2 at widely separated source times, or use overlapping instances during a transition. One stateful decoder context per `(media,tier)` then seek-thrashes. Scrubbing, exact thumbnails, A/B draft view, incoming-clip prefetch, and playback also compete. R-DJI §C.3, line 313, recommends a decoder pool. “Two decoders across a transition” understates the live set: two video tracks can each be crossfading, plus a paused-original request.

A 512 MiB decoded LRU does not bound decoder DPBs, libavcodec thread buffers, GPU textures, prefetch queues, original stills, and all worker processes. Rapid seek cancellation must release resources after GPU completion, not just reject a future frame. Entity patches without a revision-gap recovery protocol can leave the UI showing stale state after dropped events or subscribe/query races.

**Amendment:** own decoder contexts per active playback stream/clip instance, with a small pool keyed by media/tier/device and scheduling affinity. Bound total active decoders and bytes including DPB/queues/staging; state the supported concurrent transition set and degrade through cached sections if necessary. Serialize each context's seek/decode operations and preserve generation tokens through decode, compose, present, and original-still replacement. Key frames by source generation + native PTS/frame ID + tier. Reject late original stills after seek/play/source changes. Give UI patches `base_rev/new_rev` and a snapshot-resync route; subscribe atomically around the initial snapshot. Test same-source/different-time overlap, cut prefetch, mixed rates, and 30-minute seek churn.

### C15 — MAJOR — Process isolation is useful; job granularity and GPU admission control are incomplete

**Proposal:** §2.1, lines 123–130; §6.1–6.4, lines 480–510; §8.1 L3.

**Problem and evidence:** per-job processes suit long renders, but process creation time does not include FFmpeg initialization, adapter creation, LUT/font upload, DirectML session/model load, or antivirus scanning. A persistent model loaded for each short inference job can dominate work. The proposal already batches filmstrips per media; extend that principle to short frame/contact-sheet requests. A background job dropping CPU priority does not necessarily throttle NVENC, hardware decode, GPU compute, PCIe copies, or SD reads. A job uses multiple resources, but single “resource class” admission can admit conflicting work or deadlock if permits are acquired piecemeal.

Two processes sharing a driver can both lose devices on a GPU reset. Job Object termination is useful CPU process cleanup, not proof that a driver hang is trivially contained. Microsoft's Job Object contract concerns associated processes and resource/accounting limits. [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects). `2 s grace, then terminate` also does not meet an unconditional total `cancel ≤2 s` threshold.

**Alternative:** keep per-job export/proxy processes, batch small reads, and defer a recyclable fixed-size worker pool until measured; use a persistent bounded inference worker when L3 actually ships. Admit **resource vectors** atomically: adapter decode/encode slots, CPU threads, estimated RAM/VRAM, and physical-volume I/O. Reserve preview capacity and cap FFmpeg threads per job. Pause or cancel/restart bounded background work at safe points when GPU/IO contention harms preview; do not rely solely on process priority. Define cancel-request acknowledgment, process-tree stop, and output cleanup as separate timestamps with a total deadline. Add parent and worker device-loss recovery and test preview with already-running background jobs, not only a paused queue.

### C16 — MAJOR — The advertised malformed-media/shader boundary is weaker than the process diagram implies

**Proposal:** §2.1, line 130; §6.7, line 561; §9.10, line 874; §11.1, lines 930–935.

**Problem and evidence:** Proxy Off and paused-original checks run untrusted native decoders inside the application. LRFs may also be untrusted, and generated proxies are only low risk after validated provenance. §11.1's claim that untrusted decode is in workers therefore overstates the design. A full-user-token worker isolates ordinary crashes, but a successful decoder exploit retains that user's filesystem/network rights; typed argv and fs-guard in trusted code do not sandbox it. Process termination cannot promise containment of a GPU timeout/reset affecting the desktop and parent.

Naga validates WGSL type/resource semantics; it is not a complete execution-cost proof. A bounded outer loop with dynamic/nested bounds, recursion-like expansion, high texture-sampling cost, or enormous dispatches can still exhaust budgets unless the effect template and cost model constrain them. User approval does not make expensive GPU code harmless. Future custom shaders should not set today's compositor API choice by themselves.

**Amendment:** state the actual threat model: full-token workers provide crash containment, not hostile-code containment. Test a restricted-token/AppContainer or equivalent media-worker profile with read-only selected inputs, app-owned outputs, no network, and bounded memory/CPU; make unsupported hardware constraints explicit. At minimum move original paused-frame decode to an isolated worker and validate its returned bounded buffers. Decide whether continuous original preview is a disclosed in-process risk or isolated decoder lane before release. Restrict FFmpeg protocols **and permitted demuxers**, including dependencies a media file can reference. Defer custom shaders; when implemented, constrain the entry point, loops/call graph, textures, dimensions/dispatch, and cost, and provide device rebuild/disable behavior after a failed preview. Remove “worker crash ≠ app crash” as a GPU-hang guarantee.

### C17 — BLOCKER — Pipe ACLs do not authorize an agent, and focus-based routing can edit the wrong project

**Proposal:** §3.2, lines 230–234; §9.3, lines 760–775; §9.4, lines 779–788; §9.9; §11.1, line 929.

**Problem and evidence:** an owner-SID DACL and remote-client rejection are good baselines. They do not distinguish a trusted CLI from any same-user process, nor authorize draft ownership, task budgets, job cancellation, or trusted-mode export. The hello fields and envelope `actor.kind=user/system` are assertions from the caller unless explicitly bound by the server. They must never grant UI-only acceptance. R-CX lines 512–520 requires authorized instance selection/capabilities; the proposal instead selects the most recently focused instance. Focus can change while a registered external client stays connected, and implicit “current draft” can also change across reconnects.

Predictable pipes additionally need first-instance handling and client-side server verification. Microsoft documents that generic write access also grants pipe-instance creation, and recommends logon-SID restrictions for session separation. Briefly impersonating a client can identify its Windows token, but failure must deny access and impersonation must be reverted safely. [Pipe access rights](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights), [Impersonation contract](https://learn.microsoft.com/en-us/windows/win32/api/namedpipeapi/nf-namedpipeapi-impersonatenamedpipeclient), [First-instance flag](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createnamedpipea).

**Amendment:** establish an explicit immutable `instance_id/project_id` binding and return it on every overview/mutation result; require selection when ambiguous. Authorize a new connection in-app once or through an editor-owned scoped launcher; issue revocable project/task capabilities. The server creates actor identity, allowed methods, task/draft ownership, and budgets; caller provider/env hints remain unverified labels. Never accept `user/system` authority from MCP. Enforce ownership on draft edits/discard and job reads/cancel, including cancelled tasks and reconnections. Use an explicit restricted DACL, logon-session policy, first-instance creation, server PID/identity validation by the shim, and client SQOS limits to reduce impersonation risk. If impersonating for identity checks, do it briefly on a dedicated thread with guaranteed `RevertToSelf`, never across an async await. Document that this is not a defense against fully compromised same-user malware. HTTP tokens should be revocable/scoped, not a perpetual per-install all-project capability.

### C18 — BLOCKER — “Never touch source” is not enforced by checking paths before arbitrary workers write

**Proposal:** §5.6, lines 464–469; §5.4, line 448; §6.6, line 543; §11.1.

**Problem and evidence:** canonical path/file-ID checks help, but check-then-open/rename is vulnerable to reparse-point changes and destination races unless the opened object itself is constrained. Imported project manifests/cache locations are also untrusted. `ffmpeg.exe`, SQLite, and a compromised worker do not call Rust's fs-guard. Granting an ordinary worker a source/export pathname weakens the claimed “only write API” guarantee. `FILE_SHARE_DELETE` allows a pathname to be replaced while the app retains an old read handle, so hashing/probe/decode by later opens may refer to different files. A CI grep cannot establish a process-tree filesystem invariant. A sequential byte-hash test misses hardlinks, junction races, ADS, case aliases, and concurrent cache users.

Atomic output rename needs a defined same-volume destination and **no-replace** behavior. A default source path that happens to fall inside the project/cache folder must still remain protected. Handle-based path lookup for a nonexistent target cannot alone prove where a later open will write.

**Alternative:** centralize **output capabilities**, not just allowed path strings. Validate stable parent directory handles/reparse policy, create a unique output with create-new/no-follow semantics appropriate to Windows, check identity on the actual opened handle before writing, and finalize with no-replace semantics. Keep registered source/sidecar file identities protected independently of directory allow-lists. Give workers inherited read-only input handles and precreated output handles where supported; otherwise use owned private staging plus a restricted worker identity and parent-controlled finalization. Revalidate/pin source generation across probe/hash/render; refuse export if the source changed. Restrict deletion to owned indexed objects not currently leased by other jobs/projects. Test hardlink aliases, source-inside-project, swapped junctions, Unicode/ADS/device paths, simultaneous output collisions, and interrupted finalization. A protocol whitelist blocks network protocols; it does not stop `file:` from referencing an unrelated local file through a permitted manifest demuxer.

### C19 — MAJOR — MCP names are good; implicit handles and raw-op batching undermine the shared-command design

**Proposal:** §9.2–9.5, lines 733–793; §3.1, line 223; §0 #10.

**Problem and evidence:** snake_case namespaces, IDs, typed schemas, compact results, and asynchronous jobs are appropriate. But §9.3 names 46 tools, including Phase 2 entries, rather than the risk table's “~30”; several have overlapping sugar or analysis-dependent MVP behavior. Most mutations have optional revision/draft handles; this relies on connection state while R-AI lines 236–245 describes explicit handles in the newer stateless contract. MCP request IDs must remain scoped to a client stream, so the pipe server must not multiplex different clients into one unqualified ID namespace.

`timeline_edit_batch` accepts “op shapes” and is generated from op definitions, while §3.1 says only `aero-edit` constructs Ops. A raw `MoveItem` is not a `RippleMove` intent with the necessary dependent validation. Cheap test coverage comes from the direct command harness already listed in §9.1, not from MCP itself. Job/image generation tools also need honest annotations: “read-only project state” does not mean they perform no writes/resource consumption. The offline shim changes tools from `app_status` to the real catalog with no reconnection/list-refresh contract.

**Amendment:** ship a small first tool set: overview/media query, timeline query, explicit draft creation, **atomic batch of typed Commands**, draft submit/discard, frame/contact sheet, preview job, job status/wait/cancel. Add fine-grained sugar only from measured model tasks, generated from the same command schema. Require project/draft/revision/request handles on mutations; keep explicit tool-result byte/token caps and paged frame metadata. Define per-connection framing/ID isolation, cancellation, and bounded backpressure. Maintain a stable offline status tool or require a clear client reconnect with catalog refresh after app startup. Keep newer/older protocol compatibility, but don't make client approval annotations the server's authorization mechanism.

### C20 — MAJOR — Egress consent must cover resource reads, and “redacted DB” diagnostics are unsafe by default

**Proposal:** §8.4, lines 712–715; §9.3, lines 750–769; §9.9, line 870; §11.2, lines 941–944.

**Problem and evidence:** a local MP4 `resource_link` is not proof that the client cannot read and upload it. The privacy gate and ledger must also cover resource reads, embedded images, and any later fetch, not just the producing tool. Metadata tools can expose GPS/home coordinates, serial numbers, names, paths, and titles; these also leave the PC even without pixels. Reconnecting must not reset consent/budgets unnoticed. External Mode A clients retain their own filesystem/network tools, so AeroDirector can guarantee only its own tool egress, not that an external CLI never accesses raw files.

“Project DB without media paths” is not achieved by hashing `media.path_abs`: snapshots, inverse ops, job parameters, agent sessions, JSON metadata, discarded drafts, logs, and LUT/font references can retain paths or private content. Full arguments in a seven-day debug log conflict with metadata-only observability unless deliberately opt-in.

**Amendment:** use server resource handles with identical authorization, consent, size limits, and ledgering on every read. Describe consent as permission to **return** data to a potentially cloud-backed client, not confirmed network telemetry. Gate precise telemetry separately and minimize metadata by default. Make debug argument retention opt-in with field-level redaction. Generate diagnostics from an explicit allow-listed schema into a new sanitized file; omit the raw DB and memory dumps by default. Test seeded secrets/paths/GPS in every nested store/log field and assert they are absent. State the boundary of external-client control clearly.

### C21 — MAJOR — WSL supervision and Mode B are conditional features being built before their conditions are resolved

**Proposal:** §9.6–9.7, lines 820–829; §10.1, lines 882–890; S6/S10.

**Problem and evidence:** external Mode A through a Windows shim is an excellent baseline and doesn't need a Linux process supervisor. Yet the proposal builds, packages, and tests Mode B regardless of written confirmation, while elsewhere saying it is gated until confirmation. Off-by-default Labs is still shipped functionality. R-CX lines 417–421 explicitly warns that process groups can be escaped by detached descendants and requires EOF/parent-death handling. The proposed static musl binary loaded from a mounted Windows drive also needs non-default mounts, execution/mount policy, distro/user selection, and task-identity checks.

An app-owned cwd prevents project-local hooks; it does not disable user-global hooks/configuration, other configured servers, or Codex's read-only shell reads. The research reports disagree on some CLI flags; R-CX lines 161–165 corrects R-AI's exec approval claim. Avoid turning historical help examples into a permanent protocol.

**Alternative:** ship only Mode A/assisted interactive launch for MVP; defer Mode B code, Linux supervisor packaging, HTTP if unused, and provider session machinery until a concrete supported in-app path is chosen. Keep a small environment/path boundary now. If Mode B proceeds, distinguish private spike from shipping Labs/GA, feature-detect exact selected CLI capabilities, test config/hook/tool isolation, and require supervisor control-EOF cleanup, process-group identity guards, bounded termination, and no collateral WSL shutdown. Test detached children and do not promise containment without a verified cgroup/other mechanism. Policy questions can be recorded for the owner; this critique does not send them to vendors or change authentication/configuration.

### C22 — MAJOR — Phase 0/1 are too broad and their failure rules can waive the thing being proved

**Proposal:** §1.4; §2.2, lines 136–176; §13, lines 1074–1100 and 1122–1143.

**Problem and evidence:** fourteen crates, a custom video/audio engine, magnetic multi-track editing, speed-ramp engine, multiple effects, titles, normalization, full draft branching/replay, a 46-tool catalog including deferred entries, four CLI/environment combinations, and packaging are several interacting products. There is no staffing/effort budget or critical-path estimate. “MCP costs little” and a custom FFmpeg build adding “~1 week” are unsupported estimates. Phase 1a exits after an agent builds a timeline nobody can yet play; UI/engine usability arrives later.

Phase 0 accepts “documented fallbacks,” but some are unimplemented or change promised behavior. S3 can loosen parity if “unfixable”; S4 can substitute an untested encoder; S7 can have undocumented must-support gaps. S4 lacks export speed, quality and resource bounds; S2's original-readback failure needs an operational software/proxy recovery, not simply an exemption. Brief §61–62, lines 2447–2482, prioritizes correctness and avoiding imaginary future abstractions.

**Alternative:** use thin vertical milestones: (V0) packaged app imports one real clip, plays a proxy with audio, trims/splits, exports from original, and reopens; (V1) two-track transition/color/music plus reliable undo/cache/cancel; (V2) small MCP draft workflow with accept-on-unchanged-base, human review, privacy, and both CLIs. All eighteen brief MVP criteria remain the final MVP exit; V0/V1 are intermediate milestones, not a redefinition. Defer ramp engine, broad graph schemas, multi-branch rebase, analysis-based lint, generalized agents, and unused adapter crates. Start with a few crates split by pure core/IO/engine/desktop boundaries. Budget/timebox spikes and require an implemented passing substitute or a documented product-scope change. Lock parity/correctness tolerances before measuring; report unmet gates honestly.

### C23 — MAJOR — Tests need independent oracles and exercised Windows failure paths

**Proposal:** §11.3, lines 950–960; S2–S8; §10.2 CI, line 910.

**Problem and evidence:** proptest, numbered frames, a private DJI corpus, and actual encoder validation are strong choices. But a preview/export comparison using the same buggy shader can agree while both are wrong. A LUT reference should test known interpolation and domains independently. Plain Vite+mocked IPC cannot exercise HWND z-order, focus, device clocks, DLL loading, real actor events, and source-write races. Windows WebDriver is viable, but native-surface behavior needs extra Win32 instrumentation/manual acceptance. [Tauri WebDriver support](https://v2.tauri.app/develop/tests/webdriver/).

Generating HEVC Main10 fixtures using the shipping LGPL build creates a circular dependency when no such CPU encoder is available on hosted CI. Ignored suites can silently never run; absent corpus must not become a green claimed support matrix. GPU correctness/performance on one powerful hybrid laptop does not establish low-end/iGPU/AMD capability. A self-hosted personal laptop should not execute arbitrary untrusted PR code with user/agent credentials.

**Amendment:** check in tiny independently generated redistributable synthetic bitstreams with documented provenance/hashes, including VFR/edit lists/4:2:2; use live generation for additional cases rather than bootstrap dependencies. Use rational math and CPU f64 reference color/LUT implementations as independent oracles, plus controlled external-reference renders for real model LUTs. Test lossy final decode separately from pre-encode parity. Add real app event-loss/resync, hot-unplug, simultaneous source/cache/output operations, disk-full, two-instance lock, receipt retry, cross-client authorization, and crash injection. CI commands must explicitly select required suites and fail if no intended cases run; publish skipped corpus/hardware coverage. Use a dedicated/trusted-trigger GPU runner and collect AMD and Intel-only evidence before claiming those routes.

### C24 — MAJOR — Packaging must prove one coherent FFmpeg ABI and actual dependency/license obligations

**Proposal:** §6.10, lines 613–615; §10.3, lines 914–918; S0/S1; §0 #9; Q1.

**Problem and evidence:** a BtbN-style shared build is a starting artifact, not proof of MSVC import-library compatibility, all needed SDK interfaces, DLL dependency resolution, or hardware-context binding safety. Linked DLLs need to load before application startup can locate Tauri resources if they are ordinary PE imports. Sidecar bundling is a different mechanism. Mixing headers/import libraries/EXEs/DLLs across FFmpeg majors or vendor build configurations can corrupt FFI assumptions. R-PV lines 51, 154–164, and 294–296 require the actual link/run gate.

No `--enable-gpl/--enable-nonfree` is a necessary FFmpeg check, not a complete artifact-by-artifact licensing conclusion. “GPL profile = one flag” overlooks linked application obligations and distribution choices; subprocess separation is not a universal legal escape (R-PV lines 280–292). “License-neutral” is too absolute: LGPL source/notices/replacement rights and codec-related obligations still need the release record. Signing third-party code also does not establish its provenance.

**Amendment:** pin one coherent native artifact set with source/build manifest, compatible headers/import libraries, transitive DLLs, and SHA-256s; verify the runtime libav major/version inventory. Put linked DLLs in the tested startup loader location or deliberately delay-load them with a safe explicit search policy; separately resolve sidecars without PATH. Restrict DLL search to trusted install/system locations while preserving applicable LGPL replacement rights. Test install/run/uninstall/upgrade without dev PATH, non-ASCII install paths, offline WebView2, no HEVC extension, and unsupported MF routes. Audit each actual shipped dependency and exact integration; use “LGPL-compatible default under audited conditions.” Keep GPL profile availability conditional on a compatible product/distribution decision, not simply a checkbox. Signing readiness is a release gate; unsigned local spikes can proceed.

### C25 — MINOR — Moving builds out of Nextcloud is sound; moving the canonical repo is not a technical prerequisite

**Proposal:** §10.2, lines 894–902; S0; §14.2, line 1173.

**Problem and evidence:** R-PV lines 304–318 recommends Windows-native tooling on a local Windows checkout and separate Linux artifacts. It does not prove the current planning location unusable or authorize moving/deleting it. A second checkout at `C:\dev\aerodirector` achieves the build goal while preserving uncommitted planning work and the user's sync workflow. A hardcoded `win.sh` string passed to PowerShell also mixes developer convenience with shell-quoting assumptions; it should not be copied into runtime process launch code.

**Amendment:** describe `C:\dev\aerodirector` as the local Windows build checkout, with a configurable root and separate per-OS target/dependency directories. Keep current documents intact and transfer verified content through Git when appropriate. Use a fixed trusted build script with argument parameters; production tools use argv arrays. S0 should pass on any documented unsynced Windows-native path, not a particular drive/folder. No relocation is performed by this critique.

## (a) Decisions I endorse

1. Windows 11 x64 and native Windows builds as the authoritative delivery/test lane; Tauri/React is a plausible shell pending native-monitor proof.
2. One typed command layer for UI, MCP, and tests, with intent-level Commands compiled to invertible Ops. React mirrors state and renders interaction ghosts rather than implementing editing semantics.
3. A single logical project writer, immutable read snapshots, SQLite WAL, checkpoints, online backups, and a global derived cache outside synchronized folders, with the amendments above.
4. Integer/rational time, native source PTS, frame-accurate source selection, half-open clip ranges, source handles, and explicit high-fps conform. Flicks can remain a useful common derived coordinate.
5. Proxy-first interaction, GOP-aware seeks, generation-based stale-work rejection, read-only source intent, and original-based final render.
6. A shared pull-based render plan and effect implementations for preview/export, with separate measured correctness and performance contracts.
7. SDR Rec.709 output in v1, explicit HLG-to-SDR handling, floating intermediates, tetrahedral LUT interpolation, and no bundled DJI LUTs without rights. No ACES/HDR finishing requirement for MVP.
8. Real encode → mux → probe → decode capability testing, route/driver/artifact pinning, and unknown distinct from failed.
9. Long-job worker isolation, Windows Job Objects with suspended assignment, bounded stdio, typed FFmpeg arguments, and narrowly owned temporary outputs.
10. Explicit model/color metadata provenance and user overrides; local hierarchical analysis and opt-in capped image inspection; no unlicensed SkyCut code reuse.
11. External user-owned Claude/Codex Mode A via stdio Windows shim → named pipe, independent of WSL NAT, with server-owned authorization added. No provider credential extraction.
12. Isolated AI proposals, human review, reversible grouped acceptance, final-render confirmation, server-side budgets, compact typed results, and asynchronous job tools.
13. NSIS per-user packaging, Evergreen WebView2 with offline provision, signing readiness, artifact license records, and synthetic test media.

## (b) My concrete alternative proposals

| Decision | Proposed amendment |
|---|---|
| Time | Sequence frame/sample indices with rational rates; retain native source PTS. Flicks are a scheduling coordinate, not the only persisted source authority. |
| AI acceptance | Immutable drafts accepted atomically only on unchanged editable base for MVP; stale drafts remain reviewable and can be regenerated. Three-way dependency-aware acceptance is later. |
| Revisions/store | Editable revision domain separated from cache/job status; full immutable render dependencies; durable receipts/outbox; a real held OS project lock. WAL/FULL default unless a measured, clearly disclosed NORMAL tradeoff is chosen. |
| Cache identity | Fast sampled locator for discovery; provisional per-file cache; background strong digest before cross-file dedup/relink identity claims. |
| Renderer | Timeboxed wgpu proxy-upload and D3D11 control spikes. Choose using end-to-end export, seek, mixed-adapter, and device-loss results; no future shader requirement preselects the winner. |
| Color | SDR delivery with named encoded/linear stages, defined compositing and output transfer, technical LUT separate from creative LUT, and adjustable source/pre-transform stage. |
| Proxies/export | Measured codec/precision tiers and explicit mapping; unknown LRF browse-only; guaranteed validated H.264 SDR baseline, optional validated HEVC/Main10. |
| Audio | Small explicit deterministic 48 kHz mixer/resampler contract plus device-clock adapter, ring buffer, silent clock and hot-unplug recovery. |
| Workers | Per-job long media/export work, batched short reads, persistent inference only when needed; multi-resource admission and explicit shared-GPU recovery. |
| Authorization/files | Bound project/task capabilities, trusted actor construction, pipe identity/impersonation policy, and parent-owned handle/staging finalization. |
| MVP sequence | Working manual import/play/trim/export/reopen vertical slice first; small MCP draft slice alongside it; all brief MVP criteria still required at final exit. Defer broad tool catalogs, replay, ramp engine, Mode B, and unused crates. |
| WSL/development | External WSL clients use the Windows shim now; Linux supervisor only when supported app-owned WSL tasks exist. Unsynced Windows build checkout without prematurely relocating the current planning repository. |

## (c) What cannot be settled without a spike, and how to settle it

Replay's semantic counterexample, sampled-identity collisions, actor spoofing risk, and NORMAL's power-loss limitation are already sufficient to require amendments; benchmarks cannot vote those contracts correct. The unresolved questions are runtime throughput, driver/API interoperability, presentation behavior, actual codec availability/quality, corpus-dependent mappings, and the usability/effort tradeoffs below. Vendor permission/support is a separate product/policy inquiry, not something a successful CLI test can establish.

### Common experiment contract

Run Windows **release** builds for performance and separate instrumented/debug-layer builds for ownership and API errors. Capture lockfiles; FFmpeg EXE/DLL/header hashes and build flags; OS/WebView2/driver versions; decode/composite/encode adapter LUIDs; fixture hashes, codec/profile/level/chroma/GOP/PTS; exact commands; and per-gate pass/fail/unexecuted results. Use at least 200 warm operations for seek percentiles, report cold operations separately, and run sustained workloads for ten minutes plus a thirty-minute memory-churn session. Count deliberately sampled high-fps source frames separately from missed scheduled output frames.

Use synthetic numbered/barcode frames, independent ramps/charts and click/flash media, plus a small supplied DJI corpus. Require H.264 8-bit, HEVC Main10, 29.97/59.94, VFR/edit lists, moov-at-end, vertical/rotation, source audio and music; add 5K/6K, high-fps/preconformed slow motion, and 4:2:2 where claimed. Select named must-support DJI models before interpreting S7. Missing samples/hardware are **unverified**, not passed. Baseline hosts: this hybrid NVIDIA/Intel laptop, an Intel-only host, an AMD host for AMD claims, and a clean software-path Win11 VM without developer tools/HEVC extension. Do not alter the user's current runtime/auth/networking to manufacture failure states.

### P01 — Competing renderer/export spike (C07–C08, C11–C12, C15)

Implement only source frame → fixed LUT/transform/crossfade → output, one title, and audio. Compare wgpu DX12 software-proxy upload against a small D3D11 same-adapter control; include original D3D11VA download/upload as its own route. Trace NV12/P010/RGBA16F formats, all CPU/GPU transfers, staging depth, and encoder inputs. Test two simultaneous clips and the same source at two distant timestamps. Do not port a complete effect library.

**Pass:** 1080p60 two-proxy workload meets existing G8 (GPU composition p95 ≤8 ms, missed scheduled frames ≤0.5%, ready edit→visible p95 ≤100 ms), exact boundary identity, and G11 memory bounds (process-tree private memory ≤1.5 GiB and GPU ≤2 GiB for that workload, last twenty minutes growth <100 MiB). For 4K30 hardware export, propose a baseline of ≥15 output fps for the fixed workload on this laptop; record the ratio to a minimal decode/convert/encode control and every stage's time. This target is a scope choice, not an observed speed. Bound staging to three frames; cancellation stops owned work and leaves UI responsive within two seconds. WARP must complete a 30-second 1080p30 timeline with correct output and a declared measured speed, not just one frame. Measure preview contention with one already-running proxy job.

**Interop subgate:** call a route “no CPU pixel readback” only if traced, including 10,000 frames/seeks, retained/released surfaces, fences, and debug-layer checks. Test same-adapter and explicitly selected cross-adapter routes separately. **Fail:** wgpu/export or WARP misses the agreed baseline → choose the passing D3D11/measured CPU tier, implement cached sections, or reduce declared scope; do not waive throughput or expand parity tolerance after seeing results.

### P02 — Native monitor interaction spike (C09, C14)

Create the actual Tauri/WebView2 window with a native child monitor and real menus/modals. Run 100 operations per scale at 100/125/150/200%, mixed-DPI monitor moves, panel resizing and web zoom; exercise mouse capture, viewer click followed by keyboard shortcuts, drag/drop, file/export/settings dialogs, context menus, fullscreen, Alt-Tab, minimize/restore, suspend/resume, and device recreation.

**Pass:** settled geometry ≤1 physical-pixel error, update p95 ≤one UI frame, no persistent overdraw/black region, no click/key misrouting, no focus loss after modal closure, and no late-generation frame after seek settles. Record transient freeze-swap artifacts and presentation interruption. **Fail:** adopt the separate owned monitor and explicitly accept its UX limitation; transparent layering gets a separate timebox rather than indefinite rescue work.

### P03 — Audio clock/mixer spike (C01, C13)

Mix three tracks of 44.1/48/96 kHz stereo/mono material onto 48 kHz timelines at 25/29.97/59.94. Include trim, overlap, fades, normalized range, silent sections, AAC priming/padding, atempo if offered, pause/seek, device switch/hot-unplug, no endpoint, and shuttle/reverse mute. Instrument callback and predicted/device playback timestamps against the presentation clock; use captured click/flash or loopback measurements, not solely internal submitted counters.

**Pass:** external/captured A/V offset within ±20 ms over ten minutes, seek sync recovers within 200 ms, no steady-state underruns in the fixed workload, no callback blocking/decoding, and exact expected pre-encode sample count. Repeated offline renders on the same pinned configuration produce identical mixer samples. Export duration mismatch ≤one output frame after decoder/encoder delay accounting. Normalization of the defined range meets −14 LUFS ±0.5 with the declared true-peak ceiling. **Fail:** replace the device adapter/resampler policy before UI scale-up; do not conceal drift by dropping audio or altering timeline duration.

### P04 — Color/proxy/source identity spike (C01, C06, C10–C11)

Test independent YUV/range/transfer/alpha/LUT reference math, actual imported model LUTs, HLG-to-SDR, ten-bit Normal/log sky gradients, saturated charts, and clipping behavior before/after input correction. Compare H.264 and Main10/intra proxy candidates at 30/60/high source fps for decode CPU, memory, seek latency, size, and banding. Verify LRF PTS/color/origin before timeline admission. Include a valid proxy with a different container timebase and a pair of source files identical in all sampled windows but different elsewhere.

**Pass:** G9 pre-encode mean absolute error ≤1/255 and p99 ≤3/255 against an independent specified reference over at least 100 effect/boundary frames; exact source identity; monotonic ramps without premature 8-bit quantization on the precision route. 200 proxy seeks meet p95 ≤100 ms with 100% frame identity; valid rational remux timing is accepted. Distinct full content yields distinct verified cache identities and no wrong artifact reuse. **Fail:** revise the color math/mapping or choose a lower-cost explicitly approximate proxy; never describe matching two copies of a buggy shader as proof of correct color.

### P05 — Shipping encoder/FFI/installer spike (C12, C23–C24)

Install one pinned coherent LGPL FFmpeg/FFI bundle on clean Win11. Validate software H.264 with hardware encoding forced off, optional HEVC/Main10 routes, and actual NVENC/QSV here plus AMD on AMD hardware. Encode/mux/decode at shipping dimensions/rates and verify nonempty packet/frame counts, PTS, bit depth, color tags, audio and GOP. Run a small foliage/sky/motion corpus at matched bitrates and record quality metrics plus inspected crops; agree a quality floor before adopting the fallback. Proposed H.264 fallback floor: aggregate SSIM ≥0.97 at the selected delivery bitrates, no gross banding/blocking on reviewed gradient/foliage crops; this is an initial decision threshold, not a universal perceptual guarantee. Publish speed/size and route settings.

**Pass:** actual supported baseline H.264 export completes on the GPU-less VM, independently of dev PATH; unavailable HEVC/Main10 is reported accurately and offers an explicit supported format choice. Installer handles missing/old WebView2, offline provision, Unicode paths, DLL search, uninstall and later upgrade assumptions. All artifacts have a license/source/build record; signing execution is separately unverified until credentials/provider exist. **Fail:** resolve baseline codec/product scope before claiming universal fallback. No high-quality HEVC guarantee arises from successful HEVC decode.

### P06 — Store/undo/receipt/crash spike (C02–C05, C14)

Use a 500-item project, periodic system/cache completions, two competing draft clients, and a UI patch subscriber. Exercise edit→undo→redo→new edit, grouped acceptance, stale draft rejection, non-HEAD revert conflicts, checkpoint/migration, durable job dispatch, and commit-then-disconnect retry. Force 1,000 process kills at injected commit/publish/outbox points and separately interrupt a test VM's power. Try simultaneous open, disk-full, slow commits/checkpoint, reader stalls, and patch loss.

**Pass:** one active writer; no acknowledged app-crash edit loss; no duplicate retry edit/job; exact snapshot/undo identity; no lost required outbox job; rejected stale acceptance preserves human edits. FULL meets the declared power-loss promise on the tested filesystem/storage; NORMAL results must use the weaker promise. Proposed UI edit-commit p95 ≤20 ms and p99 ≤100 ms on local SSD, with interaction rendering independent of pending persistence; report checkpoint tails rather than hiding them in an average. A missed patch triggers resync. **Fail:** fix transaction boundaries/state domains and queue ownership; do not make storage latency a reason to waive durability silently.

### P07 — Authorization/filesystem/egress spike (C16–C20)

Connect another Windows user, an unauthorized same-user client, forged `actor:user/system`, two clients/drafts/projects, a stale/cancelled task, a pipe-name squatter, and invalid tokens. Change focus while tools run; disconnect/reconnect and reuse request IDs. Attempt cross-draft/job operations. Inject hardlinks, reparse-point swaps, ADS/device paths, source-inside-project, simultaneous export names, and manifest demuxers referencing unapproved local files. Seed diagnostics and nested DB fields with known secrets/GPS/paths. Exercise image and resource reads under Ask/Always/Never.

**Pass:** zero unauthorized accepted operations, no focus-based target switch, all caller authority server-bound, failed impersonation fails closed, no source/sidecar bytes changed, no unowned output deleted/overwritten, and every allowed egress read authorized/budgeted/ledgered. Sanitized diagnostics contain none of the seeded forbidden values. Restricted-worker filesystem/network claims are either demonstrated or explicitly removed from the advertised threat model. **Fail:** block editing/export publication until the contract is repaired; a friendly error message is not a successful security boundary.

### P08 — Real MCP clients and scoped WSL follow-up (C17, C19, C21–C22)

Test Claude and Codex from native Windows and WSL through the packaged shim, with both required MCP protocol revisions, real frame/contact-sheet responses, bounded large lines, offline/start/reconnect, jobs and cancelled tasks. Record exact selected CLI versions/help and model-visible tool/result schemas. Keep a mocked protocol suite for deterministic failures and real agent runs opt-in since they consume usage.

**Pass:** each of four client/environment combinations can identify the bound project, inspect media, create/edit/submit a small draft, and have a human accept/undo it; wrong/expired identities cannot mutate. `job_wait` finishes below the chosen client timeout (≤45-second poll), no protocol text contaminates stdout, frame results are usable or explicitly degraded, and budgets survive reconnect. Ten scripted tasks per combination must produce structurally valid results without wrong-project edits; report call/latency/failure rates instead of promising “good edits” from a single happy path.

**Conditional supervisor test:** only if Mode B is supported and selected, test native kill-tree and WSL EOF/parent-crash/process-group cleanup, including detached descendants and an unrelated WSL task. Owned work stops ≤2 seconds with no collateral termination; an escape is a failed guarantee, not grounds to use `wsl --shutdown`. Otherwise formally defer the supervisor and Mode B. Vendor written-support/terms questions remain separately owned decisions.

### P09 — MVP scope/effort checkpoint (C22)

Timebox P01–P03 and the baseline P05 before broad production infrastructure. Record implementation effort, remaining failure modes, and a revised dependency/effort estimate after the first packaged import→proxy→play/audio→trim→original-export→reopen slice. Run a short real editing session on the baseline and lower-tier host. If the owned engine cannot reach its fixed workload without expanding the spike into a full editor, compare GStreamer/GES or a clearly labeled canonical cached-section fallback using the same tests, as R-PV lines 454–461 already recommends. No “accepted fallback” closes a gate until that fallback runs and passes its declared contract.
