# AeroDirector — Claude's response to the Codex critique

- **Step:** 5 of the planning loop (Claude proposes → Codex critiques → **Claude responds** → Polly synthesizes)
- **Author:** Claude (Opus 5.5) · **Date:** 2026-10-05 · **Status:** RESPONSE, input to synthesis
- **Inputs:** `ARCHITECTURE_PROPOSAL.md` (cited §N / "the proposal"), `CODEX_CRITIQUE.md` (cited C01–C25, P01–P09), `Hlavny Prompt.txt` (cited "brief §N"), `docs/research/*` (R-PV, R-DJI, R-AI, R-CX)
- **Evidence convention:** as in the proposal. Unlabelled statements are **design decisions**. Claims about runtime/API behaviour that I have not verified are marked **UNVERIFIED** and name the spike that settles them. Arithmetic is marked **(arith)**.

> **Summary.** Codex is right on every blocker. Four of the five expose real defects in my proposal: unsafe replay, an aspirational source guarantee, an authorization model that was really just transport security, and an audio engine described in one sentence. The fifth (C12) is a promise the LGPL profile cannot keep. I accept those findings and replace the defective sections with concrete contracts below. I push back where the evidence supports my original position or a different fix. That covers how the sequence side of the time model is represented, the renderer tie-break, the MVP stale-draft handling, the worker-pool deferral, and the MCP tool granularity. In one place I go further than Codex: no decoding of untrusted media in-process at all.

**Verdict counts:** 25 findings → **ACCEPT 15 · ACCEPT-MODIFIED 10 · REJECT 0 · DEFER-TO-SPIKE 0** at top level. Seven ACCEPT-MODIFIED verdicts include an explicitly **rejected sub-position** (C01, C02-timing, C07, C11, C15, C19, C22) or a part **deferred to a spike** (C07, C11, C12, C19). Zero top-level rejections reflects that the critique's findings are factually right. It does not mean I adopted every proposed fix; the "Rejected part" lines show where I didn't.

---

## 0. Positions on the five contentious choices, after critique

| Choice | Final position |
|---|---|
| wgpu vs D3D11-first | wgpu stays the **primary candidate**. SP-03 runs it against a small D3D11 control on one fixed workload, with **absolute gates fixed before anyone measures**. A failure means D3D11 or a CPU export tier wins. **Still disputed:** the tie-break when both pass (§C07). |
| AI branches, replay on accept | **Replay is withdrawn.** Accept is **fast-forward only** (`main.head == draft.base`). A stale draft is handled by a deterministic **rebase-into-a-new-draft**: commands are re-executed and every command whose footprint overlaps a human change is excluded, so the user reviews *current main → result* (§C02). |
| Rec.709 display-referred v1 | Kept. Now has a written **domain contract**: which ops are linear and which encoded, a technical vs creative LUT split, a fully specified HLG recipe and a presentation policy (§C10). |
| One OS process per media job | Kept for long jobs. Added a **persistent, recyclable, low-integrity frame worker** for short reads and for all untrusted decode. Admission control uses **atomic resource vectors** (§C15–C16). |
| MCP in Phase 1 before UI | Withdrawn in that form. The new order is a **V0 manual vertical slice first**. **Read-only MCP plus authorization** arrive in V1 and **drafts plus both CLIs** in V2. All 18 brief MVP criteria remain the MVP exit (§C22, §4). |

---

## 1. Verdicts per critique item

### C01 — MAJOR — Flicks vs lossless source time → **ACCEPT-MODIFIED**

**Justification.** Codex's counterexample is correct. A µs or ns timebase is not flick-exact (1 µs = 705.6 flicks **(arith)**), so my claim that "sub-flick rounding can never select a different frame" (§4.1) is false for MKV/ns-timebase media and any odd MP4 timescale. The common DJI/MP4 timescales (1/90 000, 1/60 000, 1/30 000, 1/24 000, 1/48 000, 1/1000, 1/600) all divide 705 600 000 exactly **(arith)**, so ordinary DJI footage would not have failed. But a guarantee has to hold for every input, so the source side moves to native rational time.

**Rejected part:** replacing flicks with frame/sample indices **on the sequence side**. Every sequence position that the model allows is a whole number of flicks *by construction*: video item boundaries are frame boundaries at a whitelisted rational rate, and audio boundaries are 48 kHz samples. No rounding happens on the sequence side, which makes flicks lossless there. Flicks also give video and audio items one comparable integer domain without per-comparison division. Frame indices alone cannot express an audio item that starts at sample 1 601 at 29.97 fps, and sample indices alone cannot express video frame boundaries at 29.97 (1 601.6 samples per frame) **(arith)**. Frame and sample indices are exact derivations of the flick value (`flicks / frame_dur`), so storing them as well would be redundant.

**Decision (replaces §4.1, ADR 0003):**
> 1. **Sequence time** is `SeqTime(i64 flicks)`. Sequence rate ∈ a whitelist of rationals that divide 705 600 000 s⁻¹ (23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 119.88, 120, 240). Validation enforces three invariants: video item `start`/`duration` are multiples of `frame_dur(seq_rate)`; audio item boundaries are multiples of 14 700 (one 48 kHz sample); sequence duration ≤ 24 h, so every value is < 2⁵³ and safe as a JSON number. Changing the sequence rate is an explicit *conform* command that re-quantizes the timeline and reports what moved.
> 2. **Source time** is native: `SrcTime { ticks: i64, time_base: Rational32 }` per stream. Clip `src_in` is stored in the selected video stream's native time base, plus a `source_generation` pin (§C06). Every comparison between source and sequence time is exact rational arithmetic in `i128` (`a.ticks·a.tb.num·b.tb.den` vs …). Flicks are **never** used to select a source frame.
> 3. **Source origin:** source time 0 = PTS of the first *presented* video frame after the edit list and skip-samples are applied. Negative/pre-roll PTS are normalized against it. The audio stream offset relative to that origin is kept, so leading silence or a trimmed head is preserved.
> 4. **One selection rule everywhere** (playback, export, remap, thumbnails): output frame *k* samples the sequence at the frame's start instant `t_k = k·frame_dur`. The mapped source instant is `s = src_in + map(t_k − item.start)`. The selected frame is the unique *i* with `pts_i ≤ s < pts_{i+1}` (half-open). The last frame's interval ends at `pts_last + frame_duration` (packet duration, else 1/avg_frame_rate). The proposal's "nearest frame under remap" (§4.3) is withdrawn; containment applies under remap too.
> 5. **Ranges** are half-open `[in, out)` everywhere: items, selections, export ranges, sample ranges.
> 6. **Agent/UI time** has two separate schemas. `SeqTimeArg = {frames} | {tc} | {seconds}` uses sequence frames. `SrcTimeArg = {frames} | {tc} | {seconds}` uses source frame index / source timecode, used by trim-to-source and `media_get_frames`. Seconds snap to the nearest frame, and the snap is reported. Results return `frames`, `tc`, and for audio-bearing positions `samples` (48 kHz).
> 7. **Timecode:** 29.97/59.94 display drop-frame (`HH:MM:SS;FF`) by default and non-drop as an option. Timecode is a display/input format, never an identity. Embedded source timecode (tmcd) is shown but not used for selection.
> 8. **Serialization:** `SrcTime.ticks` and any field that can exceed 2⁵³ are serialized as JSON **strings** in MCP results, persisted JSON and the TS mirror (specta `i64 → string`). Sequence flicks are numbers because of the 24 h bound.
> 9. **Tests:** property tests across all whitelisted rates × timebases {1/90000, 1/1000, 1/1 000 000, 1/1 000 000 000, 1001/60000}. Cover every rounding boundary (±1 tick), VFR, edit lists, negative PTS, the last frame, and conform 240→25/29.97.

### C02 — BLOCKER — Replay-on-accept → **ACCEPT-MODIFIED (blocker resolved)**

**Justification.** Codex's exposure counterexample (base 0, user sets +1, the draft sets −0.5 → silent overwrite, and an undo that also destroys the human edit) is decisive. ID-based validation only detects *existence* conflicts. Replay of precompiled absolute ops is withdrawn completely, together with "accept the rest".

**Rejected part (timing only):** Codex proposes "strict base equality + regenerate" for MVP, with dependency-aware acceptance later. My counterargument is that the brief's own workflow puts the user and the agent in the same project at the same time (brief §45 "AI assists"; Mode A runs in a separate terminal). If accept requires an untouched main, then *any* human edit made while Claude works — even nudging an unrelated title — turns every draft into a dead end that needs another agent run. That is the most common case, not an edge case. A **conservative, review-producing rebase** costs little because it never merges fields: it only *excludes* commands. I therefore put it in V2. If V2 slips, it is the first item cut, and the fallback is exactly Codex's rule.

**Decision (replaces §3.3 "Accept", "Revert", "Immutable AI revisions"; ADR 0004):**
> **D-1 Fast-forward-only accept.** Accepting draft D is allowed **only** if `main.editable_head == D.base_rev`, checked inside the actor transaction that commits the accept. The accept transaction contains D's ops exactly as compiled against `base_rev`. They were compiled against this exact state, so their inverses are correct by construction. "Editable head" is the editable-domain revision only (§C04): proxy readiness, analysis results and job state never advance it.
>
> **D-2 Drafts store intent and compiled ops.** Each draft transaction persists the `Command` (intent, original arguments) and its compiled `Op` list. Each Command's compilation also records a **footprint**: read-set R and write-set W as `(entity_id, field_path)` pairs, plus structural tokens `layout(track_id)`. `layout` is written by anything that changes item positions/durations on a track (move, trim, ripple, insert, delete, speed change). It is read by anything whose result depends on neighbouring positions (ripple, insert-at-time, snapping, "after item X"). Footprints are declared per Command type and property-tested (D-6).
>
> **D-3 Stale draft → "Rebase into new draft" (user-initiated, V2).** Let Δ = ∪ W over main's editable transactions since `D.base_rev`. The draft's Commands are re-executed in order against current main into a **new** draft D′ (`base_rev = current head`, provenance = D + rebase report).
> - Command *c* is **excluded** iff `(R_c ∪ W_c) ∩ Δ ≠ ∅`.
> - Every later command *c′* with `(R_c′ ∪ W_c′) ∩ W_excluded ≠ ∅` is excluded transitively.
> - Excluded commands are listed with the human change they collide with ("Exposure on DJI_0034: you set +1.0 at 14:02; Claude's −0.5 not applied").
> - The user may **force-include** an excluded command. It then re-executes against current state and shows up in the diff as overriding the human value, in red.
> - D′ is reviewed as **current main → D′** (never the original branch diff) and accepted under D-1. If main moves again before acceptance, the rebase can be repeated.
> - D stays immutable and viewable. Nothing is applied that the user has not seen against current main.
>
> **D-4 Partial accept** uses the same mechanism. Deselecting a command in review rebases into D′ without it, and its dependents are auto-excluded with the reason shown. "Accept the rest" without a recomputed diff does not exist.
>
> **D-5 Revert.** *Undo* is the linear stack (§C04). *"Revert to revision N"* (brief §9) creates a draft whose content is snapshot N, compiled as ops from a state diff against current main, reviewed and accepted under D-1. *Selective revert of only N's changes* re-executes N's inverse Commands with footprint exclusion as in D-3. That is Phase 2.
>
> **D-6 Required tests before V2 sign-off:** Codex's three scenarios (concurrent exposure; ripple + earlier human insert; split later depended on by a transition) must produce exclusion, never silent overwrite. Property test: *if footprints are disjoint from Δ, re-execution yields an op list identical to the original* (this proves footprint completeness). Property test: accept → undo restores the exact pre-accept snapshot hash, including after interleaved human edits that were undone first.
>
> **D-7 Regeneration** remains available: "Ask Claude to redo on current timeline" sends an AeroDirector-generated brief (request + D's diff summary + rebase exclusions) to the agent.

### C03 — MAJOR — Stale revision is not an idempotency receipt → **ACCEPT**

**Justification.** Correct. `last_txn_summary` cannot tell "my edit landed" from "someone else's edit landed". My §3.2 claim is withdrawn.

**Decision:**
> Every mutating tool and every job-start tool **requires** `request_id` (string ≤64 chars, unique per task). A `receipts` table `(grant_id, task_id, request_id, input_digest, target, result_json, txn_id|job_id, created_at)` is written **in the same SQLite transaction** as the effect.
> - A retry with the same `(grant, task, request_id)` and the same digest returns the stored result **before** any precondition is evaluated.
> - The same id with a different digest returns `REQUEST_ID_REUSED`.
> - Receipts live as long as the task, plus 30 days, and at least as long as the draft.
> - `request_get_receipt(request_id)` is a read tool.
> - `expected_rev` is **required** on draft mutations; each result returns the new rev.
> - UI commands use the same mechanism with UI-minted ids.
> - Tests: commit-then-disconnect, reconnect with a new shim, concurrent writers, app restart between commit and reply.

### C04 — MAJOR — State domains for undo, snapshots, jobs → **ACCEPT**

**Decision (amends §3.3–3.4, §4.7, §5.2–5.3):**
> **Three domains.**
> 1. **Editable** (revisioned, undoable, branch-local): timeline, sequence settings, per-media *interpretation overrides* (color profile, LUT assignment, conform choice), and project asset references by content hash (LUTs, fonts copied into `assets/` by SHA-256).
> 2. **Registry** (project-global, audited, not undoable): media rows, paths, relink history, source generations.
> 3. **Derived** (neither): proxy/cache readiness, analysis, jobs, capabilities.
>
> `SetProxyReady`-style system edits no longer exist. Derived state changes emit `MediaStatusChanged` events, never revisions.
>
> **Snapshots** contain the complete editable domain. **Render jobs pin a manifest:** branch@rev and snapshot hash; `media_id → source_generation` (locator + content id if known); LUT/font hashes; node versions; engine/FFmpeg/encoder-route ids; settings. If a pinned source generation no longer matches at job start, the job fails with `SOURCE_CHANGED`.
>
> **Undo:** per-branch `undo_stack` and `redo_stack` of eligible transaction ids (user edits, accepts, reverts). Undo appends the inverse as a `kind=undo` transaction and moves the id to redo. Redo re-applies it. Any new eligible transaction clears redo.
>
> **Migration:** a backup is written first, then the undo/redo stacks are **reset**, and the user is told.
>
> **Outbox:** jobs implied by an edit are inserted as `jobs(state=pending)` in the same transaction. A dispatcher starts them after commit, and on open, `pending`/`running` jobs are reconciled. The transaction atomically writes head + ops/inverses + receipt + outbox; only then is the snapshot published via ArcSwap and the event broadcast.

### C05 — MAJOR — SQLite durability, lock, sync → **ACCEPT**

**Justification.** My §5.4 contradicted itself ("nothing to lose" vs "power loss may drop the last few"). FULL costs one WAL sync per *user action*, not per drag frame, and commits are off the interaction path (the UI renders the ghost or optimistic state immediately). The latency cost is therefore affordable, and SP-09 measures it.

**Decision:**
> `journal_mode=WAL, synchronous=FULL, wal_autocheckpoint=0`.
> - The actor runs a PASSIVE checkpoint when idle for ≥2 s or when the WAL exceeds 64 MiB, and a TRUNCATE checkpoint on close.
> - Promise: *an acknowledged edit survives an app crash and, on local NTFS storage that honours flushes, a power loss.* NORMAL may be used only by a later ADR that states the weaker promise in the UI.
> - **The project actor is a dedicated OS thread** that owns the rusqlite connection and is fed by a bounded channel (capacity 256; full → `BUSY` to the caller). It is never a Tokio task.
> - Disk-full/I/O error → typed error, nothing published, the UI shows *Not saved*.
>
> **Lock:** `project.lock` is opened at project open and held for the session with an exclusive `LockFileEx` on byte 0. JSON metadata `{pid, instance_id, host, started}` sits at offset 4096 for explanation only. The OS releases the lock on process death, so PID-reuse heuristics are gone. A second instance gets *"Open in the other AeroDirector window?"* and never a second writer.
>
> **Volumes:** projects on network/redirected volumes are **refused**, because WAL shared memory is unsafe there. Sync folders get a **persistent** warning badge (not once), with *Move project…* and *Export sync-safe package* (online backup + manifest + assets, closed and consistent). Live-syncing an open project is unsupported and documented.

### C06 — MAJOR — Sampled fingerprint is a locator → **ACCEPT**

**Justification.** "Same value by construction" is the right objection. My A13 mitigation needed a collision detector that cannot exist for a sampled hash.

**Decision (replaces §5.5 fingerprint, §6.3 keys, A13):**
> **Identity tiers.**
> - `locator = (volume serial, 128-bit file ID, size, mtime)`. Instant; used for "same file as before".
> - `sampled = BLAKE3(size ‖ 3×1 MiB windows ‖ 16×64 KiB stride windows)`. Fast change detection and relink *candidate*.
> - `content_id = BLAKE3(full stream)`. Computed by a low-priority job on the volume's IO budget, **scheduled immediately after that file's proxy job** so it can use the warm page cache (UNVERIFIED benefit; measured in SP-07).
>
> `source_generation` increments whenever locator or sampled digest changes for a media row, and all derived artifacts of the old generation are invalidated.
>
> **Cache:** artifacts start in a provisional namespace keyed by locator + sampled digest. When content_id arrives they are promoted to `cid:` keys through the index; the bytes are not re-written. Cross-file dedup, cross-project reuse and *automatic* relink acceptance require a content_id match.
>
> **Relink:** a weak match makes the media playable immediately with a *Verifying* badge. A background full hash confirms it, or reverts it to offline with an alert.
>
> **Export** requires the locator to be unchanged since import, or a verified content_id. Otherwise: *"Verify 3 sources (≈2 min) / Export anyway"*.
>
> **Artifact key** = `(content_or_provisional_id, stream_index, timing_map_hash, color_interpretation, artifact_kind, params_hash, generator_version)`.
>
> **Tests:** two fixtures identical in every sampled window but different elsewhere; simultaneous duplicate generation and clear-cache.

### C07 — MAJOR — wgpu export cost / parity not free → **ACCEPT-MODIFIED**

**Justification.** Two of Codex's corrections are factual and I accept them:
- My readback figure used RGBA8 while the working surface is RGBA16F. 4K is 66.36 MB/frame, i.e. 1.99 GB/s at 30 fps **(arith)**.
- "Parity comes for free" was overstated. Identical shaders do not fix dimension-dependent parameters, chroma handling or transfer edges.

The fix is to convert **on the GPU to the encoder's input format before readback**. 4K P010 is 24.9 MB/frame (746 MB/s at 30 fps) and NV12 is 12.4 MB/frame **(arith)**, both comfortable over PCIe 4 and a 3-deep staging ring. I also accept the small D3D11 control. It is cheap when restricted to the same fixed workload, and it gives the measurement a yardstick.

**Rejected part:** "no future shader requirement preselects the winner". I agree that the future custom-WGSL feature must not *override* a failed gate. But when both backends pass the pre-registered absolute gates, I still choose wgpu, for reasons that hold today:
1. A safe Rust API with validation and resource lifetime tracking, instead of raw unsafe COM D3D11 across the codebase.
2. One shader IR (WGSL/naga) that the same worker can run headless.
3. A validator that already exists if Phase 5 effects ever ship.

D3D11's real advantage is a simpler zero-copy path from D3D11VA, and v1 does not depend on zero-copy (§C08). This is a genuine remaining disagreement (§5).

**Decision (replaces §6.7 rationale points 1–4, §6.9 readback):**
> **Texture-format contract.**
> - Decode output: NV12/P010 system memory, or a hardware surface downloaded to system memory in v1.
> - Upload: a compute shader converts YUV to `rgba16float`, in the **source-encoding** domain.
> - Working/composite: `rgba16float`.
> - Preview present: `bgra8unorm` swapchain.
> - Export: a compute pass writes `rgba16float` → P010 (10-bit targets) or NV12 (8-bit), applying the output matrix/range and dither (§C10), into a ring of **≤3** staging buffers. Readback is asynchronous.
> - Encoder input: system-memory frames.
>
> **Resolution independence:** every spatial parameter is defined in normalized sequence units (fraction of sequence height); blur/sharpen radii are in sequence pixels × render scale. Titles are laid out in sequence units and rasterized at render resolution.
>
> **Plan hash** covers the full render-job manifest (§C04) plus backend id, adapter LUID and driver version.
>
> **Backend selection (SP-03):** absolute gates are fixed before measurement (SP-03 table). wgpu is selected if it passes them. If wgpu fails and the D3D11 control passes, D3D11 is selected for v1 and the node library is written in HLSL. If both fail export throughput, a documented CPU-assisted export tier is used, or scope is reduced by the owner. Nobody builds two complete effect libraries before the choice.
>
> **WARP** must render a 30 s 1080p30 timeline correctly at a declared measured speed. It is a broken-driver fallback, not a performance tier.

### C08 — MAJOR — D3D11VA → wgpu → encoder interop → **ACCEPT**

**Decision:**
> **v1 makes no zero-copy claim** for originals.
>
> **Route identity** = `(decode device+LUID, compositor backend+LUID, encoder device+LUID, formats, transfer mode)`. It is recorded in capabilities and every render log. Same-adapter routes are preferred. On hybrid laptops, compositor, decode and encode are bound to the high-performance adapter unless a validated QSV route is explicitly selected. A cross-adapter route always goes through system memory and is labelled as such.
>
> Hardware-decoded frames are downloaded on a **separate copy thread** with `extra_hw_frames` sized so that DPB surfaces are released promptly. A busy GPU never blocks the decode thread.
>
> Zero-copy (shared-handle D3D11 → D3D12 import through the pinned wgpu HAL, with fences) is a post-MVP gate (G7). It must pass 10 000 frames/seeks, cancellation and device loss under the debug layer, separately for preview **and export**. D3D12VA is a separate candidate, not a rescue.

### C09 — MAJOR — Child-HWND input/lifecycle contract → **ACCEPT**

**Decision (amends §12.2, ADR 0008):**
> **Topology:**
> - The preview is a **child HWND of the Tauri top-level window**, a sibling of the WebView2 controller's host and above it in z-order.
> - It is created and owned by the UI thread. The compositor renders to its swapchain from the render thread.
> - `WS_CLIPSIBLINGS` is set on both.
>
> **Input and focus:**
> - The preview window never calls `SetFocus` and returns `MA_NOACTIVATE`.
> - Mouse events on it are translated in the core into semantic events (click, double-click, drag, wheel, with normalized monitor coordinates), forwarded to the UI over the event channel, and followed by `ICoreWebView2Controller::MoveFocus(PROGRAMMATIC)` so that Space/J/K/L keep reaching the DOM.
> - Mouse capture during drags is held by the preview HWND and released on button-up or cancel.
> - Whether WebView2 retains keyboard focus without the `MoveFocus` call is UNVERIFIED; the design does not depend on it.
>
> **Geometry:**
> - The DOM reports `getBoundingClientRect()` in CSS px. The core converts to physical px using `devicePixelRatio`, which already includes WebView zoom, plus the controller's bounds in client coordinates.
> - Updates carry a geometry generation number. A rect of zero size hides the window without destroying the swapchain.
> - `WM_DPICHANGED` and monitor moves trigger a re-query.
>
> **Modal handshake:**
> 1. The UI requests a modal.
> 2. The core pauses playback (v1 policy: modals pause), presents and captures the current frame, hides the HWND, then acknowledges with the frame URL.
> 3. The UI shows the `<img>` and the dialog.
> 4. On close the UI requests restore, and the core re-shows the window at the current geometry and restores focus to the WebView.
>
> Context menus and dropdowns are DOM elements that must open away from the monitor rect. Any that would overlap use the same handshake. Native file dialogs are modal and use it too.
>
> **Lifecycle:** minimize/restore and suspend/resume recreate the swapchain on demand; device loss rebuilds the compositor and re-renders the current frame.
>
> **Fallback order:** a separate owned monitor window (accepted UX limitation, owner sign-off). Transparent layering only as a separately timeboxed spike.
>
> **Pass criteria** are those of SP-04.

### C10 — MAJOR — Color domain contract → **ACCEPT**

**Justification.** The display-referred decision stands, and Codex endorses it. What was missing was a written contract. Here it is.

**Decision (replaces §6.8 chain; ADR 0014):**
> **C-1 Decode.**
> - Y′CbCr → R′G′B′ in the **source encoding**, using the stream's VUI matrix and range. Untagged: BT.709 for ≥720 lines, BT.601 below; limited range.
> - DJI D-Log M tagging follows R-DJI §A.7 corpus results; a model-table override is allowed.
> - 4:2:0 chroma is upsampled bilinearly honouring chroma siting (default *left*).
> - Values are **not clamped**: super-whites and sub-blacks survive in `rgba16float`.
>
> **C-2 Pre-transform stage `aero.color.source_adjust@1`** (optional, before any technical transform): offset/gain in source-encoded values.
> - For log sources the UI calls it **"Exposure (log, approximate)"**. One stop maps to a per-curve code-value offset: D-Log from the published whitepaper; D-Log M estimated from the corpus and labelled *approximate*.
> - It is the only place where highlights clipped by a technical LUT can still be pulled down. No claim of physical scene exposure is made.
>
> **C-3 Technical input transform `aero.input_transform@1`** (system-managed, **no intensity control**, *bypass* is the only alternative):
> - Normal/Rec.709: identity.
> - D-Log M: the user's official `.cube` from the LUT library at full strength. A LUT's `[DOMAIN_MIN, DOMAIN_MAX]` clamps its input, which is documented and shown as a clipping indicator.
> - D-Log: whitepaper math or user LUT.
> - HLG: recipe C-7.
> - Output of this stage = **display-encoded Rec.709 R′G′B′** (BT.1886 intent, γ 2.4).
>
> **C-4 Domains after the input transform.** Define `lin(x) = sign(x)·|x|^2.4` (display-linear) and its inverse.
> - **Display-linear ops:** `color.basic.exposure`, temperature/tint (von Kries-style diagonal on linear Rec.709), blur, vignette (multiplicative falloff).
> - **Encoded ops:** contrast/pivot; highlights/shadows/whites/blacks (fixed luma curve); saturation (Rec.709 luma weights); sharpen; **creative LUT `aero.color.lut@1`** (input domain declared Rec.709 encoded; **intensity = mix in encoded space**, which is a different operation from the technical transform); geometric transform/scaling resampling; **crossfade, dip-to-colour and title/alpha compositing** (premultiplied alpha, `over` in encoded space). Transitions are encoded-space for perceptual uniformity, matching what users of consumer editors expect. This is a declared choice, not an accident, and is versioned in the node.
> - Each node's math spec states its domain. The render-plan compiler inserts `lin` or `lin⁻¹` only at domain changes.
>
> **C-5 Output.**
> - Clamp to [0,1] encoded, convert to Y′CbCr with BT.709 matrix, **limited range**.
> - Dither: TPDF ±0.5 LSB before 8-bit quantization; 10-bit output is rounded without dither.
> - Tags written explicitly (`bt709/bt709/bt709/tv`) and verified by ffprobe in capability tests and SP-02.
>
> **C-6 Preview presentation.**
> - The encoded values go to a non-sRGB `bgra8unorm` swapchain. That is a BT.1886-intent signal on an sRGB-ish desktop, a documented mismatch in deep shadows that matches common NLE behaviour on Windows.
> - On HDR (Advanced Color) desktops, DWM maps the SDR swapchain using the user's SDR-white setting. v1 does no ICC management.
> - Paused frames re-render from originals (§6.7). A **"Bypass input transform"** toggle shows ungraded source.
>
> **C-7 HLG → SDR recipe `aero.input.hlg_to_sdr@1` (fixed parameters).**
> 1. HLG signal → BT.2100 inverse OETF → OOTF with Lw = 1000 cd/m², system γ = 1.2 → display light.
> 2. BT.2020 → BT.709 primaries matrix in linear light.
> 3. Scale so that 203 cd/m² → 1.0 (BT.2408 reference white).
> 4. BT.2390 EETF applied to max(R,G,B) with a ratio-preserving knee, mapping [0, 1000/203] → [0, 1].
> 5. Out-of-gamut soft clip by desaturation toward luminance.
> 6. `lin⁻¹` (γ 2.4).
>
> Validated against an independent f64 implementation (SP-07). Peak/knee changes become `@2`.
>
> **C-8 Oracles:** CPU f64 reference implementations of C-1…C-7 and the tetrahedral LUT, tested on ramps, legal/full-range and super-white patches, saturated patches, alpha, crossfades and real model LUTs. The preview-vs-export comparison (G9) is a *separate* test from correctness against the oracle.

### C11 — MAJOR — Proxy codec precision vs decode cost; LRF mapping → **ACCEPT-MODIFIED**

**Justification.** All LRF/mapping amendments are accepted. That includes rational PTS comparison instead of raw integers, which follows from C01. The choice of proxy codec is a measurement, so it goes to SP-07.

**Rejected part:** treating a 10-bit intra intermediate as a likely default. DNxHR HQX at 720p is a few hundred GB per ten hours of footage **(arith, rough: ~80 Mb/s)**, against a prosumer budget of 10–150 GB per trip. It is measured as a candidate for completeness, but the expected outcome is HEVC Main10 (hardware-encoded, software-decoded) for log, and H.264 otherwise.

**Decision (replaces §6.2):**
> **Two proxy roles.**
> - *Browse* proxies: LRF of any fps, or a filmstrip. Used for media hover, filmstrips and L1 analysis. Never on the timeline unless promoted.
> - *Timeline* proxies: frame-accurate and mapped, with precision recorded.
>
> **Codec selection by measured decode/seek cost and precision (SP-07).** Candidates: short-GOP H.264 8-bit; HEVC Main10 via a validated hardware encode route; DNxHR (measured, unlikely). Default resolution 720p.
> - GOP is chosen per fps so that decode-to-target stays within the seek budget (≈0.25 s of frames, cap 30).
> - Sources above 60 fps get **intra-only** proxies if SP-07 shows that real-time playback needs frame skipping.
> - Any 10-bit source (log *or* Normal) with an 8-bit proxy gets the *approximate color* badge.
>
> **Mapping.**
> - The proxy manifest stores the source frame ids, a rational PTS map normalized to the source origin, source fps, the slow-motion/preconform state, 4:2:2→4:2:0 conversion, color state and output tags.
> - Verification compares **rational** timestamps. A full per-frame scan runs asynchronously, and the proxy is *provisional* (browse-only) until it passes.
> - An unknown or mismatched LRF stays browse-only. An LRF is promoted to timeline use only when frame count, rational PTS map, rotation, SAR and color state (corpus-verified per model) all match.

### C12 — BLOCKER — LGPL software fallback vs universal export promise → **ACCEPT-MODIFIED (blocker resolved)**

**Justification.** Correct. There is no audited, LGPL-compatible, unconditional HEVC Main10 CPU encoder in the plan, and "[Retry with software encoder]" could be a dead button. There is also a point Codex did not raise. Shipping a software HEVC encoder raises **patent-pool** questions in a commercial product, independent of its copyright license. OS- and GPU-provided encoders are licensed through their vendors. That is another reason not to promise HEVC on CPU. (This is a licensing consideration for owner Q1, not legal advice.)

**Decision (replaces §6.9 fallback, MVP #12, A4):**
> **E-1 Guaranteed baseline tier:** **H.264 High/Main 8-bit SDR, AAC-LC 48 kHz, MP4.** Supported on every system in the declared support matrix through `h264_mf` with hardware encoding forced off (`-hw_encoding 0`), at the preset dimensions/rates (≤3840×2160, ≤60 fps; exact limits come from SP-02). OpenH264 (Cisco runtime-downloaded binary through `--enable-libopenh264`) is an evaluated second route, not an assumption.
>
> **E-2 Validated-only tiers:** HEVC Main/Main10 and hardware H.264 are offered only on routes that passed real encode → mux → probe → decode validation.
>
> **E-3 Unavailable codec UX:** when a preset's codec has no validated route, the preset shows **"HEVC 10-bit isn't available on this PC"** with an explicit alternative the user must click: *Export H.264 8-bit (higher bitrate)* or *Export DNxHR HQX 10-bit (.mov)*. The DNxHR option exists only if the SP-02 licence audit passes. Formats are never substituted silently, and no retry button appears without a validated route behind it.
>
> **E-4 Support matrix:** Windows 11 x64 Home/Pro/Enterprise. **N editions** are supported only with the Media Feature Pack; it is detected at startup and the user is told what is missing.
>
> **E-5 Quality floor for the software fallback (SP-02):** aggregate SSIM ≥0.97 at the preset bitrates on a foliage/sky/motion corpus, no gross banding or blocking on the reviewed gradient crops, speed recorded. Below the floor → owner decision (OpenH264, GPL profile under Q1, or scope).
>
> **MVP #12 now reads:** *"Hardware export where validated. A validated H.264 SDR export on every supported system, including a GPU-less clean VM. HEVC/Main10 presets produce the declared codec/bit depth on validated routes, and otherwise require an explicit user choice of a supported alternative. ffprobe-verified."*

### C13 — BLOCKER — Audio engine and playback clock → **ACCEPT (blocker resolved; full contract below)**

**Justification.** My §4.6/§6.7 audio was one sentence. Codex has three factual points: CPAL's timestamps are *predicted*; WASAPI's `IAudioClock::GetPosition` gives a device position correlated with QPC; and per-frame rounding to 1 602 samples accumulates **(arith: 29.97 fps → 1 601.6 samples/frame)**. The contract follows.

> ## Audio Engine Contract v1 (`aero-engine::audio`, ADR 0029)
>
> **A-1 Internal format.**
> - 48 000 Hz, `f32`, stereo (2.0) master bus. The sequence audio rate is fixed at 48 kHz in v1.
> - Internal headroom is unbounded, since f32 never clips inside the mix.
>
> **A-2 Positions.**
> - All audio events are placed by **absolute 48 kHz sequence sample index**: `n = ceil(t_flicks / 14 700)` for a boundary at flick time *t*. Sample *n* belongs to `[start, end)` iff its instant `n/48000` lies in the range.
> - Sample counts are **always computed from absolute positions**, never by summing per-frame counts. At 29.97 fps the samples per output frame are `ceil((k+1)·1601.6) − ceil(k·1601.6)`, giving the 1602/1601/1602/1601/1602 pattern = 8 008 per 5 frames **(arith)**.
>
> **A-3 Source decode.**
> - libavcodec, honouring container edit lists and `AV_FRAME_DATA_SKIP_SAMPLES` (encoder priming/padding removed by the decoder/demuxer).
> - Source sample time is computed from native rational PTS (§C01) and is relative to the media origin (the first presented *video* frame for A/V media; the first presented sample for audio-only).
> - A discontinuity >1 ms in source PTS inserts silence or drops samples to stay on the PTS timeline.
> - The `aac_priming` fixture must land a click within ±1 sample of its expected position before resampling.
>
> **A-4 Channel mapping** (explicit, versioned `chmap@1`):
> - Mono → L = R = x (0 dB, no pan law; there's no pan control in v1).
> - Stereo → identity.
> - 5.1 → `Lo = L + 0.7071·C + 0.7071·Ls`, `Ro = R + 0.7071·C + 0.7071·Rs`, LFE dropped.
> - Other layouts → first two channels, plus a warning on the item.
>
> **A-5 Resampling.**
> - Each *clip instance* has its own persistent `libswresample` context: input rate → 48 kHz with fixed parameters `resampler@1` (built-in swr, filter_size 32, phase_shift 10, cutoff 0.97, no compensation).
> - Its delay is compensated with `swr_get_delay`.
> - **Seek preroll:** decoding starts at `max(codec seek_preroll, 2048 samples) + resampler delay` before the target, aligned to an input sample index that is a multiple of the resampling period (e.g. 147 input samples for 44.1→48 kHz) relative to the source origin. Output before the target is discarded. Design target: a seek-started render equals a continuous render **sample-exactly** after preroll. SP-06 verifies this. If it fails, export always renders continuously from range start, and preview accepts the inexact result.
>
> **A-6 Per-item signal chain (fixed order):**
> 1. decode
> 2. `chmap`
> 3. resample
> 4. **normalization gain** (static, A-8)
> 5. **gain envelope** (keyframes interpolated in dB, converted to linear *per sample* from absolute sample index)
> 6. **fades** (curve ∈ {linear-amplitude, equal-power sin/cos, exponential −60 dB}; per sample)
> 7. mute
> 8. sum into track
> 9. track volume/mute/solo
> 10. sum into master
> 11. **master true-peak safety limiter** (ceiling −1.0 dBTP, 4× oversampled detection, 1.5 ms lookahead, 50 ms release; deterministic and continuous-state)
> 12. output
>
> When two overlapping items with audio sit under a video crossfade, an equal-power audio crossfade of the same duration is generated.
>
> **A-7 Speed ≠ 1×.** Audio muted by default. Constant-speed pitch-preserving `atempo` (in-process libavfilter, `atempo@1`) is opt-in; ramps and conformed slow motion are always muted.
>
> **A-8 Normalization.**
> - `normalize: {target_lufs (default −14), ceiling_dbtp (−1)}`. A job measures BS.1770-4 integrated loudness and 4×-oversampled true peak of the item's **used source range**, after `chmap` and resampling and before gain and fades.
> - Gain = `min(target − measured_lufs, ceiling − measured_tp)`.
> - The measurement is keyed by `(source_generation, stream, src_range, chmap@, resampler@, analyzer@)`. A trim invalidates it: the item shows *normalize pending*, preview keeps the last gain, and **export waits** for the new measurement.
> - MVP #9 "−14 LUFS ±0.5" refers to the item measured in isolation. Program-loudness normalization is a later feature.
>
> **A-9 Mixer threading (preview).**
> - A mixer worker thread renders 1 024-frame blocks. Output is defined per absolute sample, so it doesn't depend on block segmentation.
> - A **device-adapter stage on the same worker** resamples 48 kHz → device rate (separate swr context, preview only) and maps stereo → device channel layout (other channels silent).
> - It writes into a lock-free SPSC ring of **device-format frames** (capacity 250 ms, target fill 100–150 ms). Every ring segment is tagged `(generation, seq_sample_start, rate, device_frame_start)`.
>
> **A-10 Device adapter.**
> - Own **WASAPI shared-mode, event-driven** adapter via `windows-rs`, not CPAL. We need `IAudioClock::GetPosition(&pos, &qpc)` and `IMMNotificationClient`.
> - The render callback **only copies** from the ring into the device buffer. It never allocates, locks, decodes or resamples.
>
> **A-11 Master clock (resolves "t_audio + latency").**
> - Master = **audible sequence time** at a QPC instant. The adapter samples `(device_pos, qpc)` from `IAudioClock` every callback; the position is that of the sample *currently at the speaker*, so stream latency is already included.
> - It maps device frames → sequence samples through the ring segment tags.
> - It fits a linear model `seq_time(qpc)` by least squares over the last 1 s of samples. Crystal drift versus QPC is absorbed because video follows audio.
> - **Video presenter:** for each upcoming present, estimate its *display* QPC (next vblank from `DXGI_FRAME_STATISTICS`, + 1 frame of present latency, calibrated in SP-06), evaluate `seq_time` **at that instant**, and select output frame `k = floor(seq_time / frame_dur)`. No latency term is added twice.
> - A frame that isn't ready is repeated and counted as missed.
>
> **A-12 Fallback clocks.**
> - `QpcClock` (QPC × rate, anchored at the current position) is master when there is **no endpoint**, the device has failed, or during shuttle/reverse.
> - Muted or audio-less projects still run the device stream (silence), so clock source never changes on mute.
> - Switches between clocks are **position-continuous**: the new clock is anchored at the old clock's current value.
>
> **A-13 Underrun.** The callback writes silence for missing frames and **skips** the ring forward so A/V sync is preserved. It never stalls sequence time. Underruns are counted, and more than 3 in 2 s triggers the playback quality ladder (§6.7), which sheds video load first.
>
> **A-14 Seek and play.**
> - A seek bumps the audio generation. The mixer flushes and the contexts reset with A-5 preroll. The callback drops stale-generation frames.
> - Preview applies a **5 ms fade-out/fade-in** at seek discontinuities. This preview-only de-click is the one allowed preview/export difference besides device resampling.
> - Play primes ≥60 ms before starting the device. Pause stops feeding, drains with a 5 ms fade, and freezes the clock.
>
> **A-15 Shuttle/reverse/scrub.** In v1, audio is muted for any rate ≠ 1× forward, and the clock = `QpcClock × rate`. Scrub audio is deferred.
>
> **A-16 Device change/hot-unplug.**
> - On `AUDCLNT_E_DEVICE_INVALIDATED` or a default-device change, switch to `QpcClock` (continuous), rebuild the adapter on the new default device, re-prime from the current position with a new audio generation, and hand back to the device clock when its first `(pos, qpc)` sample arrives. Video never stops.
> - Target audio gap ≤500 ms. With no device left, playback continues silent on `QpcClock`.
>
> **A-17 Export.**
> - The export worker runs the **same** mixer (A-1…A-8, A-6 limiter included) **continuously** from range start. There is no device stage, no de-click and no shuttle.
> - Output sample count = `ceil(end/14 700) − ceil(start/14 700)`.
> - Encoded with FFmpeg native `aac` (AAC-LC, 48 kHz stereo, preset bitrate). Priming (1 024 samples) is signalled through the MP4 edit list written by the muxer. Audio PTS comes from the sample index, and video and audio both start at output t = 0.
> - **Determinism:** the same plan hash and FFmpeg build give bit-identical *pre-encode* mixer samples. Encoder determinism is checked, not assumed (SP-06).
> - Acceptance: decoded export duration within one output frame of video duration after priming/padding is accounted for.
>
> **A-18 Preview vs export.**
> - Identical: decode, origin, chmap, resampler@1, chain A-6, normalization, limiter, sample positions.
> - Preview-only: device resample/map, seek de-click, underrun skip, shuttle mute.
> - Export-only: AAC encode, priming edit list.
>
> **A-19 Pass criteria:** SP-06.

### C14 — MAJOR — One FrameSource per media/tier → **ACCEPT**

**Decision (replaces §6.7 FrameSource):**
> **Decoders.**
> - Decoder contexts belong to **active playback streams** (clip instances). They come from a pool keyed `(media, tier, device)` with affinity to the last position, and are reused only if the next request is forward within the GOP.
> - Each context serializes its seek/decode.
> - **Supported live set (v1):** 2 video tracks, each with ≤1 active transition (≤4 decoding streams), + ≤2 prefetch (next clip per track) + 1 paused-original lane = **cap 7**. Beyond that, the planner renders a cached section.
> - **Memory budget** (configurable): RAM 2 GiB and VRAM 1.5 GiB for the preview engine. It covers decoded frames, an estimated DPB `(refs + threads + extra_hw_frames) × frame_bytes`, queues, staging and textures, and is admitted before a decoder opens.
>
> **Generations and keys.** Generation tokens flow through decode → upload → compose → present → original-still replacement. GPU resources of a cancelled generation are released only after their fence completes. Frame cache key = `(source_generation, stream, frame_id/PTS, tier)`.
>
> **UI patches** carry `{base_rev, new_rev}`. A gap → client calls `timeline_snapshot(rev)`. Subscription is atomic: subscribe, then fetch the snapshot at rev R, then apply patches with `base_rev ≥ R`.
>
> **Tests:** same source at two distant times on V1 and V2, cut prefetch, mixed rates, 30-min seek churn.

### C15 — MAJOR — Job granularity, GPU admission → **ACCEPT-MODIFIED**

**Rejected part:** "defer a recyclable worker until measured". C16 moves every untrusted decode out of process, including the paused-original still that has to appear within about 150 ms, so a **persistent** worker is required in MVP. Spawning a process for each paused frame would blow that latency budget.

**Decision (replaces §2.1 worker rationale, §6.4 classes/cancel):**
> **Worker kinds.**
> 1. **Per-job workers** for long work: export, proxy, full hash, waveform PCM, telemetry decode.
> 2. **One persistent `aerod-frameworker`** (low-integrity, §C16) for short or latency-sensitive work: probe batches, contact sheets, exact thumbnails, paused originals, original/LRF playback decode (shared-memory frame transport). Recycled after 500 requests or 2 GiB RSS; restarted on crash with a visible *decoder restarted* toast.
> 3. A persistent inference worker only when L3 ships (Phase 2).
>
> Filmstrips and probes are batched per media/folder.
>
> **Admission** is by an atomic **resource vector** `{decode_slots[adapter], encode_sessions[adapter], cpu_threads, ram_est, vram_est, io_tokens[volume]}`, acquired all-or-nothing on the single scheduler thread. Preview has a permanent reservation (1 hw decode slot, 2 cores, 1 IO token on each active volume). FFmpeg threads per job are capped by the job's `cpu_threads`.
>
> **Contention:** while preview plays, background jobs pause at safe points (proxy segment boundaries) or are cancelled and restarted if they can't pause. CPU priority is only a secondary measure.
>
> **Cancel timeline:** request acknowledged ≤200 ms; process tree stopped ≤2 s total (1.5 s grace, then Job Object terminate); owned outputs cleaned ≤5 s after exit. Each is logged as a separate timestamp.
>
> **GPU reset:** both parent and workers handle device loss. A GPU reset can affect every process, so the claim "worker crash ≠ app crash" is limited to CPU-side faults.

### C16 — MAJOR — Malformed-media/shader boundary → **ACCEPT-MODIFIED (stronger than proposed)**

**Justification.** Correct: my §11.1 overstated the boundary, because originals and LRFs were decoded in-process. v1 has no zero-copy, so decoding originals in-process buys **no performance**. A shared-memory hop of 4K P010 at 30 fps is about 750 MB/s of memcpy **(arith)**, which modern machines handle comfortably. So I go further than Codex's minimum.

**Decision (replaces §2.1 "Preview stays in-process", §11.1 rows, §9.10 timing):**
> **I-1** The app process decodes **only app-generated proxies**. These are bitstreams produced by our own encoder route and verified at creation. Originals, LRFs, imported music and every other user-supplied file are decoded **only in worker processes**.
>
> **I-2 Worker token, v1:** workers run at **Low integrity level** in a Job Object. Windows' default no-write-up policy then stops them writing any medium-integrity object, which covers the user's files, sources and `%LOCALAPPDATA%`. Reads are still allowed. Outputs go to app-owned **low-labelled staging directories** (§C18). Network access is **not** blocked at Low IL; that is stated.
> UNVERIFIED and checked in SP-10: D3D11/D3D12/NVENC/QSV device creation at Low IL. If GPU work fails at Low IL, the export worker runs at medium IL with handle-only inputs (§C18), and this is disclosed as a residual risk.
>
> **I-3 AppContainer** (no network, brokered handles only) is an SP-10 stretch measurement for the frame worker. It is not an MVP commitment.
>
> **I-4 FFmpeg input hardening:**
> - `protocol_whitelist=file` (`pipe` only on our own pipes).
> - **`format_whitelist`** = `mov,mp4,m4a,3gp,3g2,mj2` for video/LRF; `mp3,wav,flac,aac,ogg` for music.
> - Explicit `-f` per probed type.
> - Manifest/playlist demuxers (concat, hls, dash, image2, tee, …) can never be selected.
>
> **I-5 Threat model wording:** "Workers give crash containment and OS-enforced *no-write* for untrusted decoding; they are not a sandbox against hostile code reading your files or using the network. A fully compromised same-user process is out of scope."
>
> **I-6 Custom shaders:** deferred (Phase 5). They don't influence the compositor decision except as the tie-break in §C07. When implemented: fixed entry point, no loops without static bounds, no recursion via call graph, bounded texture samples per invocation, bounded dispatch dimensions, a GPU-time budget, and disable-after-device-loss.

### C17 — BLOCKER — Pipe ACLs ≠ agent authorization; focus routing → **ACCEPT (blocker resolved)**

**Justification.** Correct on all counts. My design authenticated *the transport* and treated caller assertions (`actor.kind`, hello fields) as identity. Focus-based routing can edit the wrong project. Replacement below.

**Decision (replaces §9.4 instance selection, §3.2 actor field, §11.1 "other local processes"; new ADR 0030):**
> **G-1 Client grants.**
> - *Settings → AI Providers → Connect* mints a **grant** `{grant_id, label (e.g. "Claude Code · WSL Ubuntu"), token (256-bit, stored hashed), scopes, created, last_used, revoked}`.
> - The copy-paste registration command embeds the token: `aerodirector-mcp.exe --grant adg_…`. It sits in the CLI's MCP config, which is readable by same-user processes; that is consistent with the stated threat model.
> - Grants can be revoked individually.
> - A connection without a valid grant gets only `app_status`/`pairing_status` and triggers an in-app **"Allow this client?"** prompt that can mint a grant.
>
> **G-2 Project binding.**
> - Grants carry per-project approval: the first use on a project shows an in-app prompt, *Allow for this project / Once / Deny*.
> - Each MCP **connection** binds to **one** `(instance_id, project_id)`:
>   - auto-bound only when exactly one approved project is open in one instance;
>   - otherwise every tool returns `PROJECT_SELECTION_REQUIRED {open_projects[]}` until `session_bind_project(project_id)`.
> - The binding is **immutable for the connection**. Focus never changes it. Closing the project → `PROJECT_CLOSED`, and re-binding is explicit.
> - Every result includes `project: {id, name}`.
> - Draft, job and task ids must belong to the bound project or the call returns `NOT_FOUND`.
>
> **G-3 Server-constructed actor:**
> - `actor = {kind: "agent", grant_id, connection_id, task_id, label}`. The hello's `client_hint`/`env` are stored as **unverified labels** only.
> - MCP can **never** act as `user` or `system`. UI-only commands (accept, discard-others'-drafts, trusted mode, settings, undo on main) are absent from the tool registry **and** rejected at the CommandBus by actor kind (defence in depth).
>
> **G-4 Ownership.**
> - Drafts: owner = `(grant_id, task_id)`. Edit/submit/discard require the same grant; the task id is an explicit handle, so a reconnecting session can resume.
> - Jobs: owner = grant; status/wait/cancel by owner only. The user sees and controls everything.
> - A cancelled task's mutations are rejected (`TASK_CANCELLED`).
> - Budgets and consent are persisted per task and grant, and survive reconnects.
>
> **G-5 Pipe hardening.**
> - Name `\\.\pipe\AeroDirector.<user-SID>.<instance_id>`, created with `FILE_FLAG_FIRST_PIPE_INSTANCE`.
> - Explicit DACL: user SID + current **logon SID** only. `PIPE_REJECT_REMOTE_CLIENTS`.
> - Server checks the client with `GetNamedPipeClientSessionId` == own session.
> - **The shim verifies the server:** `GetNamedPipeServerProcessId` → image path == installed `AeroDirector.exe` (and Authenticode publisher once signed); otherwise it refuses.
> - The shim opens with `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION`.
> - **The server never impersonates.** Identity is the grant token, not the Windows token, so the impersonation hazards don't arise.
> - Instance discovery: the shim lists `AeroDirector.<SID>.*` pipes and connects to each until binding rules resolve. With several candidates and no `--project`, it returns `PROJECT_SELECTION_REQUIRED`.
> - UNVERIFIED (SP-10): that WSL-interop-launched shims carry the same logon SID.
>
> **G-6 HTTP (opt-in)** uses the same grant tokens as bearer tokens: scoped, revocable, never per-install-global.
>
> **G-7 Documented limit:** same-user malware that can read the CLI config or inject into AeroDirector is out of scope.

### C18 — BLOCKER — "Never touch source" enforcement → **ACCEPT-MODIFIED (blocker resolved)**

**Justification.** Correct. A path check followed by an open is a TOCTOU pattern, workers do not call fs-guard, and a CI grep proves nothing about a process tree. My fix uses the **OS** as the primary mechanism (Low-IL workers, §C16). Parent-side writes go through **handle-based output capabilities**.

**Decision (replaces §5.6, ADR 0006):**
> **F-1 Primary mechanism: only the app process can write, and all its writes go through `OutputCapability`.** Workers (Low IL) physically cannot open medium-integrity files for writing, including sources, sidecars and project files. This covers `ffmpeg.exe`, libav exploits and our own worker bugs. UNVERIFIED for GPU workers, with SP-10 fallback in §C16 I-2.
>
> **F-2 `OutputCapability` (parent).** Only three constructors exist: `ProjectDir`, `CacheRoot`, `UserChosenExportDir` (from a dialog/preset). Creating an output:
> 1. Open the root directory handle with `FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT`. Reject if it is a reparse point. Compare `FILE_ID_INFO` with the identity recorded when the root was chosen.
> 2. Create the file **relative to the directory handle** (`NtCreateFile`, `RootDirectory = dir`, `FILE_CREATE` = create-new, `OBJ_DONT_REPARSE` where supported; otherwise open each component with `FILE_FLAG_OPEN_REPARSE_POINT` and reject reparse points). The filename has no separators, ADS (`:`), device names or trailing dots/spaces.
> 3. On the **opened handle**, verify its volume/file id is not in the registered-source identity set and that the link count is 1.
>
> Writes happen only through that handle or its transfer (F-4).
>
> **F-3 Finalization:**
> - Write to `<name>.partial-<job>` in the **same directory** as the final name, then rename **by handle** with `FILE_RENAME_INFO{ReplaceIfExists = FALSE}`.
> - On `ERROR_ALREADY_EXISTS`, the next numbered suffix is tried. Agents can never overwrite; humans overwrite only through an explicit dialog, which creates new and then deletes the old by handle after an identity check.
>
> **F-4 Worker I/O.**
> - `aerod-worker`/`frameworker` receive **inherited read handles** for inputs (libav custom AVIOContext over the handle) and **inherited write handles** for precreated outputs (seekable, so MP4 `+faststart` works through AVIO read/write/seek).
> - `ffmpeg.exe` jobs (proxy, filmstrip, PCM in MVP) write only into a **low-labelled staging directory under CacheRoot**. The parent finalizes them with F-2/F-3 into the cache.
> - Inputs to `ffmpeg.exe` are paths. The source generation (locator + sampled digest) is verified **before and after**, and output is discarded on mismatch. Moving these jobs into handle-based `aerod-worker` is planned once SP-05/SP-10 show parity.
>
> **F-5 Source identity set.** Every registered media/sidecar's `(volume serial, file ID)` is recorded at import and protected **independently of directory allow-lists**. A source located inside the project or cache folder is still protected. Reads use `FILE_SHARE_READ | FILE_SHARE_DELETE`, and every derived job pins the source generation (§C06). If the source changed, export is refused.
>
> **F-6 Deletion:**
> - Only objects in our own index (cache/project), each with its file ID recorded at creation.
> - Delete = open by path → compare file ID → `FILE_DISPOSITION_INFO` on that handle.
> - Never anything matching the source identity set; never anything leased by a running job or another project (lease table in the global cache index).
>
> **F-7 CI grep** stays only as a lint hint and is no longer described as enforcement.
>
> **F-8 Tests (SP-10):** hardlink aliases of sources, a source inside project/cache, a junction swapped between check and use, Unicode/ADS/device/8.3 paths, simultaneous same-name exports, kill during finalization, worker attempting to write a source (expect access-denied), manifest demuxer referencing an unapproved file (expect rejection).

### C19 — MAJOR — Implicit handles, raw-op batching → **ACCEPT-MODIFIED**

**Justification.** Accepted:
- The batch takes **Commands**, not op shapes (my §9.3 contradicted §3.1).
- Explicit required handles; no "connection's current draft".
- Per-connection JSON-RPC id isolation.
- Honest annotations: `preview_render` writes files and consumes GPU, so it is not `readOnlyHint`.

**Deferred to SP-11:** whether a batch-only surface is enough. Narrow, specific tools generally help tool-selection accuracy, and union-typed batches are harder for models. That is an empirical question about these two clients, so SP-11 runs both variants. I also modify the offline behaviour.

**Decision (replaces §9.3 catalog for MVP):**
> **MVP tool set (V1 read-only, V2 the rest):**
> - **Read:** `project_get_overview`, `session_bind_project`, `media_list`, `media_get`, `timeline_get`, `revision_diff`, `effect_list_types`, `request_get_receipt`.
> - **Egress-gated read:** `media_get_contact_sheet`, `media_get_frames`, `preview_get_frame`.
> - **Mutation:** `draft_create`, `timeline_apply` (1–50 typed Commands, atomic, `oneOf` schema generated from `aero-core` Command definitions), `draft_submit`, `draft_discard`.
> - **Job:** `preview_render`, `job_status`, `job_wait` (≤45 s), `job_cancel`.
> - **Confirmation-gated:** `render_final`.
> - `timeline_lint` with analysis-free rules only.
>
> All mutations require `request_id` and `draft_id`; draft edits also require `expected_rev`.
>
> **Deferred:** `media_import` for agents, telemetry, analysis/search, ramp, beats.
>
> **Sugar tools** (`timeline_trim_item`, …) are added only if SP-11 shows a measurable success-rate gain. They are generated from the same Command schema and are never separate logic.
>
> **Offline shim:** the shim embeds the **full static tool catalog** (generated at build time from the same registry, versioned with a catalog hash). With the app down it lists the real tools, and every call returns `APP_NOT_RUNNING` with a hint. No catalog swap means no `list_changed` dependency. On connect, the shim and app compare catalog hashes; a mismatch returns `VERSION_MISMATCH`.
>
> **Framing:** each pipe connection is its own rmcp session. Ids are never multiplexed across clients, line/frame size is bounded (16 MiB), and backpressure is bounded per connection.

### C20 — MAJOR — Egress consent for resource reads; unsafe diagnostics → **ACCEPT**

**Decision:**
> - No tool returns filesystem paths or `file://` links. Media outputs are `aero://` resources whose **read** passes the same consent, budget, size cap and ledger as image tools.
> - Consent text: *"Allow sending frames/metadata **to the connected AI client** (which may upload them to its provider)."*
> - **Metadata minimization by default:** GPS rounded to 2 decimals (≈1 km), home point and serial numbers omitted, filenames only (no directories). Precise location needs a separate per-project toggle.
> - Budgets and consent persist per grant/task across reconnects.
> - The persistent log stores argument **digests**. Full-argument debug logging is **opt-in**, with field-level redaction and 24 h retention.
> - **Diagnostics** are generated from an allow-listed schema into a fresh sanitized file. The raw DB, memory dumps and the project snapshot are **excluded by default**; each is a separate opt-in with a preview.
> - SP-10 seeds secrets/paths/GPS into every nested store and log field and asserts they are absent.
> - Stated boundary: *AeroDirector controls only what its tools return; an external CLI's own file and network tools are outside its control.*

### C21 — MAJOR — WSL supervision and Mode B built before conditions → **ACCEPT**

**Decision:**
> MVP ships **Mode A** and **assisted interactive launch** only. Mode B adapters, `aerod-wsl-supervisor`, HTTP transport (unless a client needs it) and provider session machinery are **not built** in MVP and not shipped in Labs. A private, unshipped spike may run only after the owner answers the vendor-policy questions. Its conditional test is SP-11's Mode-B annex (Codex P08 supervisor criteria). An app-owned cwd is described as preventing *project-local* hooks only.

### C22 — MAJOR — Phase 0/1 too broad; failure rules waive gates → **ACCEPT-MODIFIED**

**Justification.** Accepted:
- vertical slices;
- fewer crates;
- speed-ramp engine deferred (the `time_map` enum keeps a reserved `curve` variant that v1's validator rejects);
- multi-branch rebase and lint analysis deferred;
- the "documented fallback" escape hatch replaced by *an implemented passing substitute or an owner-approved scope change*;
- tolerances locked before measurement.

**Modified:** **read-only MCP and authorization move into V1**, not V2. They don't depend on drafts. They exercise the C17 blocker early, against a real project, and they give an independent query path for testing V1. Drafts and agent editing stay in V2. See §4 for the full ordering.

**Crates (replaces §2.2):** `aero-core` (pure: ids, time, model, Commands/Ops, footprints, diff, validation, schema, migrations), `aero-dji` (pure, fuzzed), `aero-media` (FFmpeg FFI, probe, identity, cache index, jobs, worker protocol), `aero-engine` (render plan, compositor, color, audio, preview), `aero-platform` (Win32: process/Job/IL, output capabilities, pipe, credential store), `aero-mcp` (registry + rmcp, V1), and `apps/desktop`. That is 7 instead of 14. Further splits are allowed only when compile time or dependency weight is measured to justify them.

### C23 — MAJOR — Independent oracles, exercised failure paths → **ACCEPT**

**Decision:**
> - Tiny synthetic bitstreams (≤4 MB total) are checked in with provenance and SHA-256: H.264, HEVC Main10 (encoded once by NVENC/QSV on the dev host or a dev-only tool, not by the shipping LGPL build), VFR, edit list, 4:2:2, AAC priming.
> - The f64 color/LUT oracles from C-8 and the rational-time oracles from C01 are used.
> - Lossy final-decode checks are kept separate from pre-encode parity.
> - Win32-instrumented tests on the real app cover HWND/focus, device clocks, DLL loading, patch-loss resync, hot-unplug, two-instance lock, receipt retry, cross-grant authorization, disk-full and crash injection.
> - **CI selects suites explicitly and fails when an intended suite collects zero cases.** Skipped corpus/hardware coverage is published as *unverified*, never green.
> - The GPU runner is trusted-trigger only (owner `workflow_dispatch`, no fork PRs, no stored agent credentials).
> - AMD and Intel-only claims need evidence from that hardware.

### C24 — MAJOR — Coherent FFmpeg ABI, licence obligations → **ACCEPT**

**Decision:**
> - One pinned artifact set (headers, import libs, DLLs, EXEs) from **one** build, with a source/build manifest and SHA-256 per file.
> - At startup the code checks `avutil_version()` and friends against the build manifest.
> - FFmpeg DLLs live in the **application directory**: the loader finds them before any PATH entry, and the user can replace them, which preserves LGPL replacement rights. `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_APPLICATION_DIR | SYSTEM32)` applies to later dynamic loads. Sidecar EXEs are spawned by absolute path.
> - Wording changes to *"LGPL-compatible default, under the audited conditions in `third_party/`"*.
> - The `gpl` profile depends on the Q1 product decision, not on a checkbox.
> - Signing is a release gate; unsigned spikes are fine.
> - SP-01/02 test non-ASCII install paths, no dev PATH, offline WebView2, no HEVC extension and unsupported MF routes.

### C25 — MINOR — Repo relocation → **ACCEPT**

**Decision:**
> `C:\dev\aerodirector` is a **local Windows build checkout** (a clone), with a configurable root and per-OS `target/` and `node_modules`. The Nextcloud planning repository stays as it is; content moves through Git. `scripts/win.ps1` takes typed parameters; runtime code never reuses dev shell strings. SP-01 passes on any documented unsynced Windows path.

---

## 2. Consolidated decision table

*Proposed by:* **Cl** = Claude proposal, **Cx** = Codex critique, **Cl+Cx** = Claude proposal amended per Codex, **R** = research. *Status:* **Agreed** (endorsed by both or accepted here), **Resolved** (was disputed, settled here), **OPEN** (genuine disagreement for Polly).

| # | Area | Final position | By | Status | Overturned by |
|---|---|---|---|---|---|
| 1 | Platform/shell | Windows 11 x64; Tauri 2 + React/TS; native preview | Cl, R | Agreed | SP-04 (monitor) cannot overturn the shell, only the monitor form |
| 2 | Edit path | One typed Command layer; Commands → invertible Ops; single-writer actor; UI/MCP/tests are clients | Cl | Agreed | — |
| 3 | Sequence time | `i64` flicks, exact by construction (whitelisted rates, frame/sample-multiple invariants, ≤24 h) | Cl | **OPEN (low stakes)**: Cx prefers persisted frame/sample indices | SP-09 property tests (would show an exactness defect) |
| 4 | Source time | Native `(ticks, time_base)`; i128 rational comparisons; half-open containment rule everywhere | Cx | Resolved | SP-07 fixtures |
| 5 | Draft accept | Fast-forward only (`editable_head == base`) | Cx | Resolved | — |
| 6 | Stale drafts | Footprint-based **rebase into new draft** (exclusion only, human review vs current main) in V2; fallback = regenerate | Cl+Cx | **OPEN (timing)**: Cx defers dependency-aware handling | SP-09 (footprint-completeness property test fails → fall back to strict + regenerate) |
| 7 | Revert | Undo stack; "revert to rev N" via whole-state draft; selective revert Phase 2 | Cl+Cx | Resolved | — |
| 8 | Idempotency | Required `request_id`; receipts in the effect's transaction; returned before preconditions | Cx | Agreed | SP-09 |
| 9 | State domains | Editable / Registry / Derived; derived never revisions; job manifests pin everything | Cx | Agreed | SP-09 |
| 10 | Undo semantics | Undo/redo stacks; new edit clears redo; migration resets with backup | Cx | Agreed | — |
| 11 | Store | SQLite WAL **FULL**; dedicated actor OS thread; `LockFileEx` lock; local volumes only; outbox | Cl+Cx | Agreed | SP-09 latency (NORMAL only via ADR with weaker promise) |
| 12 | Sync folders | Persistent warning; sync-safe package export; never live-sync | Cl+Cx | Agreed | — |
| 13 | Media identity | Locator → sampled → full BLAKE3; provisional cache namespace; strong id for dedup/auto-relink/export of relinked media | Cx | Agreed | SP-07 (hash cost) |
| 14 | Compositor | **wgpu primary**; D3D11 control in SP-03; absolute pre-registered gates decide | Cl (+Cx control) | **OPEN (tie-break)**: Cl picks wgpu if both pass; Cx: no preference | **SP-03** |
| 15 | Formats/export readback | GPU convert to P010/NV12 before readback; ≤3 staging frames; normalized-unit params | Cx | Agreed | SP-03 |
| 16 | Interop | No zero-copy in v1; route identity recorded; same-adapter preferred | Cx, R | Agreed | G7 later |
| 17 | Preview surface | Child HWND contract (no focus, semantic input forwarding, DPI/zoom, modal handshake) | Cl+Cx | Agreed | **SP-04** → separate monitor window |
| 18 | Color | SDR Rec.709 display-referred; domain contract C-1…C-8; technical vs creative LUT; HLG recipe | Cl+Cx | Agreed | SP-07 |
| 19 | Proxies | Browse vs timeline roles; codec by measurement; LRF browse-only unless fully verified; badge all 10-bit→8-bit | Cl+Cx | Agreed | **SP-07** (codec) |
| 20 | Export tiers | Guaranteed H.264 SDR via `h264_mf` sw; HEVC/Main10 validated-only; explicit downgrade choice | Cx | Agreed | **SP-02** (quality floor fail → owner decision) |
| 21 | Audio | Contract A-1…A-19; own WASAPI adapter; audible-time master clock; QpcClock fallback | Cx (req.), Cl (contract) | Agreed | **SP-06** |
| 22 | Decoders | Per-stream contexts from a pool; live-set cap 7; global memory budget incl. DPB | Cx | Agreed | SP-05 |
| 23 | Workers | Per-job long work + persistent frame worker + resource-vector admission | Cl+Cx | Resolved (Cx deferred the pool; Cl requires it via C16) | SP-05 |
| 24 | Untrusted decode | **Only app-generated proxies in-process**; all else in Low-IL workers | Cl (beyond Cx) | Agreed | **SP-10** (GPU at Low IL) |
| 25 | Source protection | OS no-write-up for workers + parent `OutputCapability` (handle-relative create-new, no-replace rename) + source identity set | Cl+Cx | Agreed | SP-10 |
| 26 | FFmpeg inputs | `file` protocol only + demuxer whitelist + forced format | Cx | Agreed | SP-10 |
| 27 | MCP authorization | Grants (token in registration), per-project approval, immutable connection binding, server-built actor, ownership | Cx | Agreed | SP-10/SP-11 |
| 28 | MCP transport | stdio shim → named pipe (logon-SID DACL, first-instance, server verification by shim); HTTP opt-in with grant tokens | Cl+Cx | Agreed | SP-11 |
| 29 | Tool surface | ~20 tools; `timeline_apply` batch of Commands; required handles; static offline catalog | Cx (+Cl offline) | Sugar tools **deferred to SP-11** | **SP-11** A/B |
| 30 | Privacy | Gate on every read incl. resources; metadata minimization; opt-in debug args; allow-listed diagnostics | Cx | Agreed | SP-10 |
| 31 | Agent modes | Mode A + assisted launch only; Mode B/supervisor not built in MVP | Cx | Resolved | Owner policy answers |
| 32 | FFmpeg packaging | One coherent pinned artifact set; DLLs in app dir; version check at startup; audited licence wording | Cx | Agreed | SP-01/SP-02 |
| 33 | Licensing default | LGPL-compatible under audited conditions; GPL profile only under Q1 | Cl+Cx | Agreed | Owner Q1 |
| 34 | Phase order | Phase 0 → V0 manual slice → V1 real edit + read-only MCP → V2 drafts/AI → MVP exit (all 18) | Cx (+Cl V1 MCP) | Resolved | CK-1 |
| 35 | Crates | 7 crates | Cx | Agreed | Measured compile time |
| 36 | Speed ramps | Engine and UI in Phase 2; constant speed + conform in MVP | Cx | Resolved | — |
| 37 | Custom shaders | Phase 5; constraints per C16 I-6; tie-break input only | Cx | Partly OPEN (see #14) | — |
| 38 | Testing | Independent oracles; checked-in provenance fixtures; zero-case suites fail; trusted GPU runner | Cx | Agreed | — |
| 39 | Dev checkout | `C:\dev\aerodirector` clone; planning repo untouched | Cx | Agreed | — |

---

## 3. Merged Phase 0 spike list

Merged from my S0–S10 and Codex P01–P09. **Common experiment contract:** Codex's §(c) applies to every spike: release builds for performance and debug-layer builds for API errors; full version/hash capture; ≥200 warm operations for percentiles; 10-min sustained runs plus a 30-min churn run; missing hardware or corpus = *unverified*, not passed. **Gates are locked before measurement.** A failed gate closes only with an **implemented, passing substitute** or an **owner-approved scope change**.

Timeboxes are planning estimates in engineer-days, not measurements.

| ID | Spike (merged from) | Pass criteria (all measurable) | Fail → consequence | Timebox |
|---|---|---|---|---|
| **SP-01** | Toolchain, packaged skeleton, DLL layout (S0, S9, P05 installer part; C24, C25) | Windows build checkout builds via `win.ps1` from WSL. NSIS per-user installer of a Tauri shell **with the FFmpeg DLLs loaded at startup** installs, runs, upgrades and uninstalls on a clean Win11 VM without dev PATH, at a non-ASCII install path. Missing/old WebView2 handled, offline variant works. Diagnostic WebView2 codec/WebGPU matrix recorded (S9, informational). | Fix environment/packaging; blocks everything. | 4 |
| **SP-02** | FFmpeg artifact, FFI, encoder routes, software baseline (S1, S4, P05; C12, C24) | One coherent LGPL artifact. `-buildconf` without gpl/nonfree; licence/source record per file; startup version check passes. `ffmpeg-next` decodes barcode frame *N* of H.264 and HEVC Main10 via software **and** d3d11va with exact identity. Capability algorithm: NVENC/QSV pass at 1080p and 4K, AMF correctly *failed* here. **GPU-less VM: `h264_mf -hw_encoding 0` exports 1080p30 and 2160p30 with correct frames/PTS/tags/AAC**, SSIM ≥0.97 at preset bitrates, no gross banding on reviewed crops, speed recorded. HEVC/Main10 unavailability reported accurately with the E-3 choice. OpenH264 and DNxHR measured; DNxHR licence audit recorded. | No coherent artifact → own CI build. Quality floor missed → owner decides (OpenH264 / GPL profile / scope). No software baseline is never waived. | 8 |
| **SP-03** | Renderer and export bake-off: wgpu vs D3D11 control (S3 parity, P01; C07, C08) | Workload: 2 sources → fixed LUT + transform + crossfade + 1 title + audio, same source at two distant times included. **wgpu:** composite p95 ≤8 ms at 1080p60 two-proxy, missed ≤0.5%/10 min, edit→visible p95 ≤100 ms. Process-tree RAM ≤1.5 GiB and VRAM ≤2 GiB, growth <100 MiB over the last 20 min. **4K30 HEVC Main10 export ≥15 fps** on this laptop (ratio to a bare decode→convert→encode control recorded, ≤3 staging frames). Cancel → UI responsive ≤2 s. G9: preview path vs export path on originals at 1080p, mean ≤1/255, p99 ≤3/255, exact boundary frames, over ≥100 frames. Oracle check per C-8. WARP renders a 30 s 1080p30 timeline correctly at declared speed. **D3D11 control:** the same workload minus the title, same metrics. Interop subgate is traced but **not** required for v1. | wgpu fails an absolute gate and D3D11 passes → D3D11 for v1. Both fail export → CPU-assisted export tier or owner scope change. Gates are not loosened after results. | 12 |
| **SP-04** | Native monitor in Tauri (S2-G6, P02; C09) | Real window with real menus and modals: 100 ops per scale at 100/125/150/200%, mixed-DPI moves, web zoom 80/100/125%, rapid resize. Settled geometry ≤1 physical px, update p95 ≤1 UI frame, no persistent overdraw/black regions. After clicking the video, Space/J/K/L reach the DOM 100/100. Modal handshake: no focus loss, no stale frame after close. File/export dialogs, context menus, Alt-Tab, minimize/restore, fullscreen, suspend/resume and device recreation all pass. | Separate owned monitor window (owner accepts UX). Transparent layering only as a separate timebox. | 6 |
| **SP-05** | Playback engine: seek, decoder pool, out-of-process decode (S2-G4/G5, P01 part; C14, C15, C16) | 1080p60 proxy for 10 min: missed ≤0.5%, no stall >100 ms. 200 random seeks: 100% frame identity, proxy warm p95 ≤100 ms. **4K60 HEVC Main10 original via frameworker + shared memory**: report sustained fps, and pass G4 or degrade to proxy deterministically within 5 s. Paused original still ≤300 ms p95. Same-source/different-time on two tracks and 30-min seek churn with no late-generation frame. Memory budget enforced, including DPB. A frameworker crash recovers ≤1 s with a toast. Preview with one running proxy job meets the same proxy gates. | Lower the live-set cap / cached sections; out-of-process originals too slow → originals are paused-frame only in v1 (owner informed). | 8 |
| **SP-06** | Audio engine and clock (P03, G10; C13) | 3 tracks of 44.1/48/96 kHz mono/stereo/5.1 on 25/29.97/59.94 sequences. **Externally captured** A/V offset ±20 ms over 10 min (flash/click via camera+mic or loopback + desktop duplication QPC). Seek re-sync ≤200 ms. Zero steady-state underruns. Callback is never blocked (instrumented). Exact pre-encode sample counts (A-2). Seek-render == continuous-render sample-exact after preroll, or the documented fallback. Offline renders bit-identical twice. AAC round-trip click within ±1 sample before resample; export duration within one output frame. Normalization −14 LUFS ±0.5 with ≤−1 dBTP. Hot-unplug → video uninterrupted, audio gap ≤500 ms. No-device playback works. Bluetooth endpoint A/V within ±40 ms. | Replace adapter/resampler policy before UI scale-up. Never hide drift by dropping audio or changing timeline duration. | 8 |
| **SP-07** | Color domain, proxy codec, LRF mapping, source identity (P04, S7-LRF part; C06, C10, C11) | C-1…C-7 match f64 oracles (mean ≤1/255, p99 ≤3/255, ramps monotonic, no premature 8-bit quantization on the 10-bit route). Real model LUTs vs an external reference render. HLG recipe vs oracle. Proxy candidates (H.264 / HEVC Main10 / DNxHR, 30/60/120+ fps): decode CPU, seek p95 ≤100 ms with 100% identity over 200 seeks, size/hour, banding on sky ramps. A valid proxy with a different container timebase is accepted. LRF classification correct on the corpus. Two files differing only outside sampled windows → distinct identities and no wrong reuse. Full BLAKE3 cost measured with and without page-cache reuse. | Revise color math or mapping; choose a cheaper, explicitly approximate proxy. Never claim correctness from two agreeing copies of one shader. | 7 |
| **SP-08** | DJI corpus and extractors (S7) | **Needs owner Q3** (must-support models named first). Model detected 100%. Color profile correct on 100% of clips with SRT/populated djmd; heuristic accuracy reported for the rest. SRT families parse 100% without panic (fuzz 10 min each). djmd GPS/alt decoded for each must-support model. | Unsupported models become documented matrix rows **only if not must-support**; must-support gaps block V1. | 5 + corpus |
| **SP-09** | Store, undo, drafts, receipts, crash (S8, P06; C02–C05) | 500-item project with derived-state churn, two draft clients and a patch subscriber. Edit/undo/redo/new-edit identity. FF-only accept. **Codex's three conflict scenarios → exclusion, zero silent overwrite.** Footprint-completeness property test (≥10⁵ cases). Accept→undo snapshot-hash identity. Receipt retry after commit-then-disconnect → no duplicate edit or job. 1 000 kills at injected commit/publish/outbox points → no lost acknowledged edit or required job. VM power-cut test under FULL. Simultaneous open → one writer. Disk-full → no false success. Patch loss → resync. Commit p95 ≤20 ms, p99 ≤100 ms on local SSD, checkpoint tails reported. | Fix transaction boundaries/footprints. Footprint property fails → V2 ships strict accept + regenerate only. Latency is never a reason to silently weaken durability. | 7 |
| **SP-10** | Authorization, filesystem capabilities, worker restriction, egress (P07; C16–C18, C20) | Another Windows user, an unpaired same-user client, forged `actor:user/system`, two clients×projects, stale/cancelled task, pipe squatter (shim refuses), revoked grant, focus changes mid-call: **zero unauthorized accepted operations, zero focus-based retargeting**. WSL-interop shim session/logon SID confirmed. **Low-IL worker:** write to a source → access denied; D3D11/D3D12/NVENC/QSV usable at Low IL (or fallback I-2 documented). Hardlink/junction-swap/ADS/device/8.3/source-inside-project cases → 0 source bytes or metadata changed, no unowned output overwritten or deleted. Manifest demuxer → rejected. Seeded secrets/GPS/paths absent from diagnostics and every log. Resource reads gated and ledgered under Ask/Always/Never. AppContainer frameworker measured (stretch). | Block V1 MCP and export publication until repaired. A friendly error is not a security boundary. | 8 |
| **SP-11** | Real MCP clients ×4 and tool-surface A/B (S5, P08; C17, C19, C21) | Claude Code and Codex × Windows and WSL through the packaged shim, both protocol revisions. Pair, bind, inspect, create/edit/submit a small draft; human accept/undo. Wrong or expired grants cannot mutate. `job_wait` ≤45 s. Clean stdout. Frames usable or explicitly degraded. Budgets survive reconnect. Offline catalog works with `APP_NOT_RUNNING`. **A/B:** 10 scripted tasks per combination, batch-only vs batch+sugar; success rate, calls and latency reported. Sugar adopted only at ≥10 pp success gain. *Mode-B annex runs only if the owner selects Mode B.* | WSL interop fails → documented HTTP-mirrored alternative. Images unsupported → resource + text fallback. | 6 |
| **CK-1** | Scope/effort checkpoint (P09; C22) | After V0: record actual effort per spike and slice, remaining failure modes, a revised dependency/effort estimate, and a short real editing session on this laptop and the lower-tier host. | Engine cannot reach fixed workloads without growing into a full editor → compare GStreamer/GES or the cached-section fallback on the same tests (R-PV). | 2 |
| — | Policy questions (S10) | Owner-owned vendor questions (Mode B, SIWC), not a spike. | Mode B stays unbuilt. | — |
| — | Mode B and WSL supervisor (S6) | **Deferred** (C21). | — | — |

**Ordering:**
1. SP-01 → SP-02 (blocking).
2. Then **in parallel:** SP-03, SP-04, SP-06, SP-07, SP-09 (SP-09 is pure and can start on day 1).
3. SP-05 after SP-03's backend is chosen.
4. SP-10 in parallel with SP-05.
5. SP-11 after SP-10's grant/pipe prototype.
6. SP-08 as soon as the corpus exists.

**Phase 0 exit:** SP-01…SP-07, SP-09 and SP-10 pass, or close with an implemented passing substitute or an owner-approved scope change. SP-08 passes for must-support models. SP-11 passes before V2 exit (not before V0 starts). ADRs are written.

---

## 4. Revised phase ordering

| Milestone | Content | Exit (measurable) |
|---|---|---|
| **Phase 0** | §3 spikes | Phase 0 exit above |
| **V0 — One clip, end to end, packaged** | Project create/open/lock/reopen; import one real DJI clip (probe, L0 metadata, color cascade, identity tiers); timeline proxy; playback with audio (SP-06 engine); V1 track trim/split/move with undo/redo; H.264 baseline export from originals (and the validated HW route); Low-IL workers + `OutputCapability`; receipts and outbox in the store; command-harness tests | Packaged install on a clean VM; barcode-exact export of a trimmed/split clip; A/V ±20 ms; kill-loop durability green; source-protection suite green; reopen hash identical. **CK-1 runs here.** |
| **V1 — Real manual edit + read-only MCP** | Multi-clip, 2 video + 1 title + 3 audio tracks; magnetic V1; snapping/markers/copy-paste/zoom; constant speed + conform; cut/crossfade/dips; basic color + LUT library + profile defaults (C10); minimal titles; music + normalize; presets incl. validated HEVC/Main10 and the E-3 choice; proxies/LRF/filmstrips/waveforms; cancel; capability UI; cache/relink; **MCP shim + grants + binding + read-only tools + egress gates** | Brief MVP criteria 1–14 measured as in proposal §13 with the C12 rewrite of #12; read-only tools pass SP-10/SP-11 authorization cases |
| **V2 — AI-safe edit (MVP exit)** | Drafts, `timeline_apply`, FF-only accept, rebase-into-new-draft (cut first if late), review UI with A/B viewer and diff, preview_render loop with budgets, `render_final` confirmation, assisted launch, both CLIs × Windows/WSL | **All 18 brief MVP criteria**, run on this laptop + a clean Win11 VM + an Intel-only or AMD host |
| Phase 2 | L1–L4 analysis, search, review AI labels, telemetry UI, **speed-ramp engine + UI**, OTIO export, selective revert, agent `media_import`, sugar tools if not adopted, move `ffmpeg.exe` jobs into handle-based workers | — |
| Phase 3 | In-app chat (API-key providers), task-type UI, Mode B **only if** policy answers allow (+ supervisor, P08 annex), failover UX, diagnose-with-AI, updater | — |
| Phases 4–6 | Unchanged from the proposal (Auto Edit; advanced effects + constrained custom WGSL; advanced drone/HDR/zero-copy G7) | — |

**What changed vs my proposal:**
- MCP no longer lands before a playable editor.
- The headless Phase 1a ("an editor nobody can play") is gone.
- The speed-ramp engine moved to Phase 2.
- Mode B is not built.
- Read-only MCP lands one milestone earlier than Codex proposed.

---

## 5. Remaining genuine disagreements (for Polly)

1. **Renderer tie-break (decision #14).** *Claude:* if wgpu and the D3D11 control both pass SP-03's absolute gates, select wgpu. The reasons are a safe Rust API, one validated shader IR runnable headless in workers, and a ready validator for later effects. *Codex:* choose on end-to-end results, without letting future shader requirements preselect the winner. **Agreed:** a failed gate is never rescued by the tie-break.
2. **Stale-draft handling in MVP (decision #6).** *Claude:* ship a footprint-based "rebase into new draft" in V2, because concurrent human and agent editing is the normal case. It excludes commands and never merges fields, and the user always reviews current main → result. It is cut first if V2 slips. *Codex:* MVP = strict base equality + regenerate; dependency-aware acceptance later. **Agreed:** accept is fast-forward only, and replay of precompiled ops is gone.
3. **Persisted sequence-time unit (decision #3, low stakes).** *Claude:* sequence positions persist as flicks, which are exact under the whitelisted-rate and frame/sample-multiple invariants and give one integer domain for mixed A/V. *Codex:* persist sequence frame and sample indices, with flicks derived. **Agreed:** source time is native rational, with one containment rule and half-open ranges.

*Closed rather than disputed:* the worker pool (C15) — Codex's deferral is overridden by its own C16 argument, which needs a persistent low-IL frame worker. MCP tool granularity (C19) — settled empirically by SP-11's A/B.
