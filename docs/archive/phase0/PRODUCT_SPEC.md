# AeroDirector — Product Specification

- **Status:** planning baseline, 2026-10-05. Binding until superseded by an ADR.
- **Precedence:** [`proposal/POLLY_SYNTHESIS.md`](proposal/POLLY_SYNTHESIS.md) > decision table in [`proposal/CLAUDE_RESPONSE.md`](proposal/CLAUDE_RESPONSE.md) §2 > [`proposal/ARCHITECTURE_PROPOSAL.md`](proposal/ARCHITECTURE_PROPOSAL.md) > `research/*`. "Brief §N" means `Hlavny Prompt.txt` section N. "D#N" means row N of the decision table.
- **Related:** [UI_UX.md](UI_UX.md) · [AI_DIRECTOR.md](AI_DIRECTOR.md) · [MCP_DESIGN.md](MCP_DESIGN.md) · [CLAUDE_CODE_INTEGRATION.md](CLAUDE_CODE_INTEGRATION.md) · [DJI_MEDIA.md](DJI_MEDIA.md)

---

## 1. Vision in engineering terms

AeroDirector (*AI Drone Video Studio*) is a **Windows 11 x64, local-first, non-destructive video editor** that is optimized for DJI drone footage. It has four properties:

1. **Drone-aware ingest.** It reads long-GOP H.264/HEVC 8/10-bit footage (up to 6K and 240 fps) and extracts DJI metadata (model, color profile, telemetry). Every value carries confidence and provenance, and nothing is ever written to source media ([DJI_MEDIA.md](DJI_MEDIA.md)).
2. **Exact timeline.** Sequence time is stored as integer flicks (Ruling 3) and source time as native rational PTS. Ranges are half-open everywhere. Edits are typed Commands that compile to invertible Ops, all applied by one single-writer project actor (D#2). Every committed edit is durable on acknowledgement (D#11).
3. **One render plan.** Preview plays from proxies and export renders from originals, both from the same render plan and compositor. Parity is measured against a fixed tolerance instead of being assumed. The compositor backend is chosen by SP-03 under Ruling 1.
4. **AI through the same command layer.** The editing surface is exposed as a typed, ID-based, revision-safe MCP tool API. Claude Code or Codex, running in the user's own terminal, inspects the project through contact sheets and frames (never whole files). Agents only write to **drafts**, and a draft reaches the main timeline only when a human accepts it (Ruling 2).

The product promise (brief, intro): *edit manually, or tell an AI director what the final video should look like, and stay in control of the result.*

## 2. Target users

| Tier | Who | Implication |
|---|---|---|
| Primary | Prosumer DJI pilots (Mini/Air/Mavic/Avata) on Windows laptops or desktops with NVIDIA, Intel or AMD graphics. Typically 5–80 clips (10–150 GB) per trip, producing 30 s–5 min outputs for YouTube or social media. Comfortable with LightCut/CapCut, intimidated by Resolve, shoot D-Log M without knowing how to grade it. | Defaults have to be right without configuration: proxies, technical LUT for log, HLG tone-mapping, encoder route. Expert controls sit one level down. |
| Secondary | Technical creators who already use Claude Code or Codex every day. | Mode A (their own CLI connects over MCP) must work from both Windows and WSL with one copy-paste setup. |
| Tertiary | Real-estate and inspection operators who need repeatable output. | Designed for (templates and styles in Phase 4), not optimized for in the MVP. |

## 3. Core workflows

| ID | Workflow | MVP shape | Later |
|---|---|---|---|
| W1 | **Ingest & understand.** Drop a card or folder. Media cards appear within about 1 s from LRF/thumbnails, DJI metadata and color profile are detected, and the app offers to generate proxies. | V0 (one clip) → V1 (cards, folders, filters, relink) | "Analyse footage" (Phase 2) |
| W2 | **Footage review.** Large viewer, J/K/L, 1–5 rating, pick/reject, in/out, markers. | V1, manual only | AI labels shown *beside* manual ratings and never overwriting them (Phase 2) |
| W3 | **Manual edit.** Magnetic V1 track, trim/split/ripple, music bed, transitions, basic color + LUT, the MVP effect nodes (§5), titles, export. | V0 → V1 | Speed ramps, reverse, freeze frame and ducking (Phase 2); advanced effects (Phase 5) |
| W4 | **AI Director.** The user asks Claude Code or Codex (Mode A, or launched with "Open in Claude Code/Codex"). The agent works through MCP tools into a draft. The user reviews the diff and the A/B view, then accepts or discards. | V2 | In-app chat with API-key providers (Phase 3); Mode B only if vendor policy allows (Ruling 6, Q2) |
| W5 | **AI Auto Edit.** Style + duration + aspect + music produce a deterministic candidate timeline built from analysis and the beat grid. An agent can optionally refine it. It is always delivered as a draft. | — | Phase 4 ([AI_DIRECTOR.md §10](AI_DIRECTOR.md)) |
| W6 | **Export.** Pick a preset; AeroDirector selects a validated encoder route, shows progress with cancel, and writes a render log. A final render started by an agent always needs in-app confirmation. | V0 (H.264 baseline) → V1 (presets, HEVC/Main10 where validated) | AV1, ProRes, HDR (later / Phase 6) |

## 4. Delivery milestones

Sequence: Phase 0 spikes → **V0** → **V1** → **V2 = MVP exit** → Phases 2–6 (D#34; CLAUDE_RESPONSE §4). The development checkout moves to `C:\dev\aerodirector` before SP-01 (Ruling 4).

| Milestone | Content | Exit |
|---|---|---|
| **Phase 0** | Spikes SP-01…SP-11 + CK-1 (CLAUDE_RESPONSE §3) | SP-01…07, 09, 10 pass (or close with an implemented passing substitute or an owner-approved scope change). SP-08 passes for the must-support models (Q3). SP-11 read-only and security coverage gates V1; full SP-11 is due before V2 exit. ADRs written. |
| **V0 — one clip, end to end, packaged** | Project create/open/lock/reopen. Import one real DJI clip (probe, L0 metadata, color cascade, identity tiers). Timeline proxy. Playback with audio. V1-track trim/split/move with undo/redo. H.264 baseline export from originals (plus the validated hardware route). Low-IL workers and `OutputCapability`. Receipts and outbox in the store. | Packaged install on a clean VM; barcode-exact export of a trimmed/split clip; A/V ±20 ms; kill-loop durability green; source-protection suite green; reopen hash identical. **CK-1 runs here.** |
| **V1 — real manual edit + read-only MCP** | Multi-clip editing on 2 video + 1 title + 3 audio tracks. Magnetic V1, snapping, markers, copy/paste, zoom. Constant speed + high-fps conform. Cut/crossfade/dips. Basic color + LUT library + profile defaults. Minimal titles. Music + normalize. Presets including validated HEVC/Main10 and the E-3 choice. MVP effect nodes (§5). Footage review workspace (W2, manual). Media browser sorting and filters. Proxies, LRF, filmstrips, waveforms. Cancel. Capability UI. Cache/relink. **MCP shim, grants, binding, tasks, read-only tools, frame and contact-sheet jobs, egress gates and the ledger.** | MVP criteria 1–14 (§6), with criterion 7 in its V1 form; read-only tools pass the SP-10 and SP-11 authorization cases. |
| **V2 — AI-safe edit (MVP exit)** | Drafts, `timeline_apply`, **strict accept**, review UI with A/B viewer and diff, `preview_render` loop with budgets, `render_final` confirmation, assisted launch, both CLIs × Windows/WSL. **Stretch:** conservative rebase-into-new-draft (cut first if V2 slips; Ruling 2). | **All 18 MVP criteria** (§6), including the V2 form of criterion 7, run on this laptop, a clean Win11 VM, and an Intel-only or AMD host. |

## 5. MVP scope vs deferred

**In the MVP (V0–V2):**

- Project create/open/save/reopen; durable-on-ack autosave; crash recovery; single-writer lock; refusal of network volumes; persistent sync-folder badge with *Move project…* and *Export sync-safe package*.
- Import of files, folders and DJI cards. A media browser with sorting (name, capture date, duration, rating) and the brief §43 filters. Probe and DJI L0 metadata on media cards. Color-profile cascade with user override. Identity tiers and relink with a *Verifying* badge.
- Proxy modes Off/540p/720p/1080p. LRF as a browse proxy (promoted to timeline use only when fully verified). Thumbnails, filmstrips and waveforms. Background tasks panel with cancel.
- Footage review workspace (W2), manual only: large viewer, 1–5 rating, pick, reject, in/out and markers.
- Native preview surface with J/K/L, frame step, and a paused full-quality frame rendered from originals.
- Timeline: 2 video, 1 title and 3 audio tracks. Trim/split/ripple/move/reorder/snap/multi-select/copy-paste/markers/zoom. Magnetic V1.
- Constant speed (0.25–4×) and high-fps conform. Audio is muted at speed ≠ 1×; constant-speed `atempo` is opt-in.
- Transitions: cut, crossfade, dip to black, dip to white.
- Color: the brief §13 sliders. A technical input transform per detected profile (D-Log M through the user's official LUT, HLG through recipe C-7). A creative `.cube` LUT with intensity. The *approximate color* badge.
- Effect nodes, in a linear chain per item: transform (position, scale, rotation), crop, blur, sharpen, vignette, and opacity with fade in and fade out. Each node's inspector controls are listed in [UI_UX.md §4.2](UI_UX.md).
- Minimal titles: static text with fade, 5 presets.
- Music: add, trim, volume, fades, mute, normalize (−14 LUFS item target, −1 dBTP ceiling).
- Export: guaranteed H.264 SDR baseline; HEVC/Main10 and hardware routes only where validated; explicit downgrade choice (E-3); presets from brief §36 (YouTube 4K, YouTube 1080p, Social 9:16, High Quality Archive, Custom); estimated size; render log.
- Undo/redo; drafts with review, strict accept, discard and compare.
- MCP server (stdio shim to a named pipe) with grants, project binding, explicit tasks, read tools, egress-gated read tools, mutation tools and job tools, plus budgets and the privacy ledger ([MCP_DESIGN.md](MCP_DESIGN.md)).
- Mode A for Claude Code and Codex from Windows and WSL, plus "Open in Claude Code/Codex" assisted launch ([CLAUDE_CODE_INTEGRATION.md](CLAUDE_CODE_INTEGRATION.md)); Agent Activity panel; data-leaves-computer indicator.

> **Note on W2 (footage review).** The manual review workspace (rating, pick, reject) is part of V1. Like every other MVP item, it leaves the MVP only through an owner-approved scope change (§8).

**Deferred** (the phase is the target; nothing here blocks the MVP exit):

| Feature | Phase |
|---|---|
| Footage Intelligence L1–L4, semantic search, AI review labels, telemetry UI (graphs), agent `media_import`, OTIO export, selective revert, **speed-ramp engine + UI**, reverse playback of clips, freeze frame, audio ducking | 2 |
| In-app AI Director chat (API-key providers), task-type UI, provider failover UX, "Ask AI to diagnose", updater; Mode B **only if** Ruling 6 conditions are met | 3 |
| Beat detection, AI Auto Edit, styles, intelligent vertical reframing | 4 |
| Graph UI beyond chains, keyframe curve editor, glow, bloom, film grain, motion blur, lens distortion, chromatic aberration, camera shake and flash nodes, zoom/whip/motion transitions, constrained custom WGSL | 5 |
| Burned-in telemetry overlays, flight route map, Gyroflow interop, HLG/HDR export, grade-in-log, optical-flow retiming, zero-copy interop (G7) | 6 |
| AV1, ProRes export, OTIO import, scopes, MSI, auto-update | later |
| GPL build profile (x264/x265) and "Sign in with ChatGPT" | gated on owner Q1 (Ruling 5) |
| Conservative rebase of stale drafts and partial accept | V2 stretch (Ruling 2); otherwise Phase 2 |
| "Trusted direct" editing (an agent submit auto-accepts) | not planned. It conflicts with G-3: accept is a UI-only command |

## 6. MVP acceptance tests (brief §60, made measurable)

**This table is the one canonical MVP acceptance list.** ROADMAP and the other docs link here instead of restating it.

Run on: this laptop (RTX 5060 + UHD), a **clean Win11 x64 VM without a GPU**, and one **Intel-only or AMD** host. Tolerances are locked before measurement. Missing hardware or corpus counts as *unverified*, never as passed (CLAUDE_RESPONSE §3 contract).

| # | Criterion | Acceptance test (all must pass) | Evidence |
|---|---|---|---|
| 1 | Launch as a Windows desktop app | NSIS per-user install, run, upgrade and uninstall on the clean VM: no dev PATH, non-ASCII install path, offline WebView2 variant. Warm launch < 3 s. N edition without the Media Feature Pack is detected and the user is told what is missing. | SP-01, E-4 |
| 2 | Create a project | Create → close → reopen; manifest and DB valid. A second instance gets *Open in the other AeroDirector window?* and never becomes a second writer. A project on a network volume is refused. A project in a sync folder shows a persistent badge. | C05 |
| 3 | Import real DJI H.264/H.265 | Corpus ≥50 clips / ≥100 GB across the must-support models (Q3). Each card is visible ≤1 s. Probe + L0 ≤1 s/clip p95 (the full-telemetry and full-hash background jobs are excluded). **0 source bytes or metadata changed** (hash and directory listing before/after). No user-supplied file is decoded in the app process. | SP-08, SP-10, C16 I-1 |
| 4 | Read useful metadata | Model, resolution, fps, codec, bit depth, color profile (with provenance), duration and telemetry presence are correct on 100% of corpus clips with SRT or populated djmd. Heuristic accuracy is reported for the rest. | SP-08 |
| 5 | Generate proxies | 100% of timeline proxies pass frame-count and rational-PTS-map verification (otherwise they stay provisional). 200 random seeks: 100% frame identity, p95 ≤100 ms. 4K HEVC → 720p throughput per stream is recorded; ≥8× realtime on NVENC is a recorded target, not a pass/fail gate. Cancel acknowledged ≤200 ms and process tree gone ≤2 s. Off/540p/720p/1080p selectable. 10-bit sources with 8-bit proxies show *approximate color*. | SP-07, C11, C15 |
| 6 | Smoothly preview footage | 2-track 1080p proxy timeline with crossfade + LUT + color for 10 min: missed frames ≤0.5%, no stall >100 ms. Proxy seek p95 ≤100 ms. **Externally captured** A/V offset within ±20 ms over 10 min. Paused original still ≤300 ms p95. Keyboard focus: Space/J/K/L reach the UI after clicking the video 100/100. | SP-03…06 |
| 7 | Place clips on timeline | **V1 (manual):** drag from the media browser to V1 and V2; placement is frame-exact (barcode-verified in export). **V2 (agent):** `AddClip` through `timeline_apply` into a draft, then human accept; the accepted placement is equally frame-exact. | C01, C23 |
| 8 | Trim/split/reorder | Property tests (no V1 overlaps; source ranges within media; apply∘inverse = identity). UI tests for ripple semantics on V1. **0 off-by-one** in barcode-verified exports. Undo/redo restores the identical snapshot hash. | SP-09 |
| 9 | Add music | Add, trim, volume, fade, mute. Normalize: the item measured in isolation reaches −14 LUFS ±0.5 at ≤−1 dBTP. Export waits for a pending re-measurement after a trim. | C13 A-8, SP-06 |
| 10 | Basic transitions | Cut, crossfade, dip to black and dip to white. Missing handles are rejected with `INSUFFICIENT_HANDLES` and an actionable hint. An equal-power audio crossfade is generated under video crossfades. | C13 A-6 |
| 11 | Basic color/LUT | Sliders + creative `.cube` LUT at intensity. D-Log M clips get the technical transform from the LUT library by default; HLG uses recipe C-7. Math matches the f64 oracles. Preview path vs export path on originals: mean ≤1/255, p99 ≤3/255 over ≥100 frames. | C10, SP-03 (G9), SP-07 |
| 12 | Hardware export where available | *Hardware export where validated. A validated H.264 SDR export on every supported system, including a GPU-less clean VM. HEVC/Main10 presets produce the declared codec/bit depth on validated routes, and otherwise require an explicit user choice of a supported alternative. ffprobe-verified.* No format is substituted silently, and no retry button appears without a validated route behind it. Every export writes a render log. | C12, SP-02 |
| 13 | Save/reopen | Snapshot hash identical after reopen. 1 000 injected kills: no acknowledged edit and no required job lost. VM power-cut under `synchronous=FULL`. Disk full → *Not saved*, never a false success. | SP-09, C05 |
| 14 | Expose the project through MCP | Shim + named pipe with both protocol revisions (2025-11-25, 2026-07-28); conformance suite green. Grants, per-project approval and immutable binding. SP-10: **zero unauthorized accepted operations, zero focus-based retargeting**. With the app down, the full static catalog is listed and calls return `APP_NOT_RUNNING`. | SP-10, SP-11 |
| 15 | Claude Code inspects and edits | From Windows **and** WSL: pair → bind → inspect → create/edit/submit a draft → human strict-accept → undo reverts the accept in one step (snapshot hash identity). 10 scripted tasks per combination with no wrong-project edits; success rate, calls and latency reported. | SP-11 |
| 16 | Codex inspects and edits | Same as #15 with Codex. Image results usable, or explicitly degraded to resource + text. | SP-11 |
| 17 | Subscription-friendly CLI workflows | Mode A works with only the vendor CLI login. No API key is configured anywhere in AeroDirector. Runtime file-access audit: no credential file is opened. Seeded email/org values never appear in logs or diagnostics. | R-AI §1.4–1.5, SP-10 |
| 18 | Every AI edit reversible | Every agent mutation lands in a draft. MCP cannot accept, undo main or act as `user`/`system` (forged-actor tests). **Accept = one undo step**: a single undo on main restores the pre-accept snapshot hash. A stale draft cannot be accepted (strict accept). Agent `render_final` requires in-app confirmation. The only exception is per-project trusted mode: off by default, shown with a visible badge, it skips the confirmation only for `render_final` into the project's `exports/` folder, never overwrites an existing file, and never skips draft acceptance. Budgets are enforced server-side and survive reconnect. | C02 D-1, C17, Ruling 2 |

## 7. Non-goals

From brief §62. These are **not implemented** until the core local Windows editing workflow is excellent:

- collaboration, cloud storage, user accounts;
- marketplace, plugin marketplace;
- mobile app;
- Premiere/Resolve replacement features (the brief intro says so explicitly).

Also out of scope for v1, by decision:

- macOS and Linux builds (WSL is only a development lane and a place where the user's CLI runs);
- color-managed HDR finishing and scene-linear/ACES working space (v1 is SDR Rec.709 display-referred, D#18);
- in-app subscription login, reading CLI credentials, or bundling Claude Code/Codex (R-AI §1.4, §2.5);
- Mode B and the WSL supervisor (not built in the MVP, Ruling 6);
- GPL/AGPL/non-commercial dependencies in the default build (Ruling 5);
- copying SkyCut code, schemas, prompts or UI (it has no license; R-DJI §B.1);
- bundling DJI LUTs or any DJI branding ([DJI_MEDIA.md §6](DJI_MEDIA.md), [UI_UX.md §1](UI_UX.md)).

## 8. Quality bar and owner questions

Priority order (brief §61): **correctness > performance > reliability > architecture > UX polish > feature count.** A failed gate closes only with an implemented, passing substitute or an owner-approved scope change. Gates are never loosened after results are in.

Open owner questions (Polly synthesis): **Q1** license and business model; **Q2** whether Mode A is acceptable as the MVP subscription story; **Q3** must-support DJI models and the sample corpus (SP-08 is blocked until Q3 is answered).
