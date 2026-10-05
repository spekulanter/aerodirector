# AeroDirector — Architecture Proposal

- **Step:** 3 of the planning loop (Claude proposes → Codex critiques → Claude responds → Polly synthesizes)
- **Author:** Claude (Opus 5.5) · **Date:** 2026-10-05 · **Status:** PROPOSAL, not yet adopted
- **Inputs:** `Hlavny Prompt.txt` (brief, cited as §N), `docs/research/ai-cli-mcp.md` (cited R-AI), `docs/research/preview-video-engine.md` (R-PV), `docs/research/dji-skycut-nle.md` (R-DJI), `docs/research/codex-bridge-wsl.md` (R-CX)
- **Evidence convention:** facts carried over from research keep that research's label. Statements here without a label are **design decisions**: they are binding once adopted, not claims about the world. Any decision that depends on an unproven runtime behaviour names the Phase 0 spike that decides it.

> **How to read this.** Each section gives the decision first, then the rationale, then the rejected alternatives. The document is deliberately opinionated so that Codex has concrete positions to attack. Wherever I depart from a research recommendation, the departure is marked **⚑ DEVIATION** and argued.

---

## 0. Ten decisions that shape everything else

1. **One Rust core, one command layer.** Everything that changes a project goes through a typed `Command` → `Op` pipeline owned by a single-writer project actor. The UI (Tauri IPC), MCP tools, in-app agents and tests are all *clients* of that layer. No second edit path exists.
2. **Time is integer.** All timeline time is `i64` **flicks** (1/705 600 000 s). Flicks represent every DJI frame rate, including the 1000/1001 rates, and 44.1/48 kHz audio exactly. Media timestamps convert into flicks with one documented rounding rule.
3. **Revisions are an op log over immutable snapshots, with branches.** Every committed transaction is durable immediately: SQLite WAL is the autosave. **AI edits always land in a *draft branch***. The user accepts a draft, which fast-forwards or replays it onto main as **one** undo step, or discards it.
4. **One compositor for preview and export.** A **wgpu/WGSL** compositor renders preview (proxy inputs, monitor resolution) and export (original inputs, full resolution) from the same render plan and the same shader code. FFmpeg (libav*) decodes, encodes and muxes. FFmpeg filter graphs are **not** the export engine. ⚑ DEVIATION from R-PV's "D3D11 first" (§6.4 explains why).
5. **Proxy-first preview.** The interactive engine is built for proxies (generated, or DJI `.LRF` when validated). Zero-copy GPU interop for originals is a later optimization behind a gate, not an MVP dependency.
6. **Native preview surface = child HWND inside the Tauri window.** It's opaque and owned by the compositor. Monitor overlays (safe areas, horizon, telemetry, clipping) are drawn by the compositor, not by the DOM. Fallbacks are a transparent-WebView layering, then a separate monitor window.
7. **Batch media work runs out of process.** Probe, proxy, thumbnails, waveforms, analysis and export run in per-job worker processes (`aerod-worker.exe`, plus the pinned `ffmpeg.exe`/`ffprobe.exe`) under Windows Job Objects. This gives crash isolation from malformed media and a real cancel button.
8. **MCP over a stdio shim → named pipe is the integration contract.** It works for Windows-native and WSL clients alike (VERIFIED R-AI §3.4 that loopback HTTP is unreachable from WSL under NAT). Loopback HTTP is opt-in. **Mode A (user-launched Claude Code/Codex) is the shipped default. Mode B (app spawns the user's subscription CLI) is experimental, off by default, and gated on written vendor confirmation.**
9. **License-neutral by construction.** The default build profile contains no GPL/AGPL/non-commercial components: LGPL FFmpeg shared DLLs, no x264/x265, no aubio/Essentia/madmom models, no GPL mpv, no Ultralytics, no Remotion. A `gpl` build profile can add x264/x265 later. Either answer to the product-license question then works.
10. **MCP ships in Phase 1, not Phase 3.** ⚑ DEVIATION from the brief's phase order. Once the command layer exists, MCP costs little. It is also the best integration-test harness we will have, and MVP criteria 14–18 require it.

---

## 1. Product, in engineering terms

### 1.1 Vision restated precisely

AeroDirector is a **Windows 11 x64, local-first, non-destructive video editor** with four properties:

- **(a)** It ingests long-GOP H.264/HEVC 8/10-bit drone footage up to 6K and 240 fps. It extracts DJI-specific metadata (model, color profile, telemetry) through a layered parser stack with confidence and provenance.
- **(b)** It edits on a multi-track rational-time timeline with frame-accurate trims, speed/time-remap, a validated effect node graph and per-clip color (LUT plus primary grading).
- **(c)** It previews interactively from proxies and exports deterministically from originals with hardware encoders where validated. Preview and export run through one render plan and one compositor, so they agree within a measured tolerance.
- **(d)** It exposes its whole editing surface as a typed, ID-based, revision-safe tool API over MCP. Claude Code, Codex, or an in-app agent can search, inspect (via contact sheets and frames, never whole files), propose, preview and revise edits, and every agent change is reviewable and reversible.

**Non-goals:** a general-purpose NLE, collaboration or cloud, macOS/Linux builds, plugin marketplace, color-managed HDR finishing (in v1).

### 1.2 Target user

- **Primary:** prosumer DJI pilots (Mini/Air/Mavic/Avata) on Windows laptops or desktops with an NVIDIA/Intel/AMD GPU. They typically have 5–80 clips (10–150 GB) per trip and want 30 s–5 min outputs for YouTube or social media. They're comfortable with LightCut/CapCut, intimidated by Resolve, and shoot D-Log M without really knowing how to grade it.
- **Secondary:** technical creators who already use Claude Code or Codex daily and want to direct an edit in natural language from their terminal or in-app.
- **Tertiary (designed for, not optimized for in MVP):** real-estate and inspection operators who need repeatable templates.

**Design consequence:** defaults must be correct without configuration. That covers proxy on/off, LUT for log, HLG tone-mapping and encoder choice. Expert controls exist but stay one level down.

### 1.3 Core workflows

| ID | Workflow | Happy path |
|---|---|---|
| W1 | **Ingest & understand** | Drop a card/folder. Media cards appear in about 1 s using LRF/thumbnails. DJI metadata and color profile are detected. The user is offered proxies, then (Phase 2+) analysis. |
| W2 | **Cull / review** | Review workspace with a big viewer, J/K/L, 1–5 rating, P/X pick/reject, I/O sub-clip ranges and markers. AI suggestions sit beside manual ratings and never overwrite them. |
| W3 | **Manual edit** | Magnetic primary video track, trim/split/ripple, music bed, transitions, basic color/LUT, titles. |
| W4 | **AI-directed edit** | The user asks in a terminal (Mode A) or in-app (API/Mode B). The agent works through tools and produces a **draft**. The user reviews (diff list + A/B viewer), then accepts or discards. |
| W5 | **Auto Edit** (Phase 4) | Style + duration + aspect + music → a deterministic candidate timeline built from analysis and the beat grid, optionally refined by an agent, delivered as a draft. |
| W6 | **Export** | Preset → validated encoder → progress/cancel → render log. An agent-initiated final render always needs in-app confirmation (or explicit trusted mode). |

### 1.4 MVP scope vs explicitly deferred

**MVP (end of Phase 1b) includes:**

- Project create/open/save/reopen, continuous autosave and crash recovery
- Import of files, folders and DJI cards; ffprobe and DJI L0 metadata on media cards; color-profile cascade; relink
- Proxies (Off/540p/720p/1080p) and LRF instant proxies; thumbnails/filmstrips; audio waveforms; background tasks panel with cancel
- Native preview with J/K/L and frame step
- Timeline: 2 video, 1 title, 3 audio tracks; trim/split/ripple/move/reorder/snap/multi-select/copy-paste/markers/zoom
- Constant speed (0.25–4×) and high-fps conform (e.g. 120→30 slow motion)
- Transitions: cut, crossfade, dip to black/white
- Basic color (the brief §13 sliders) plus `.cube` LUT with intensity, applied per clip; D-Log M/HLG defaults
- Minimal titles (static text with fade, 5 presets)
- Music: add, trim, volume, fades, mute, normalize (EBU R128)
- Export: H.264/H.265 with validated NVENC/QSV/AMF and a software fallback; presets from §36; render log
- Undo/redo; drafts with review/accept/discard/compare
- MCP server (stdio shim + named pipe) with read and edit tools, job tools, contact sheets/frames, `preview_render`
- Claude Code and Codex Mode A from both Windows and WSL; agent activity log; privacy egress indicator

**Deferred, with target phase:**

| Feature | Phase | Note |
|---|---|---|
| Telemetry overlays, flight map | 5 | |
| Speed-ramp UI/curve editor | 2 | Model and engine support ramps from Phase 1 |
| Footage Intelligence L1–L3, semantic search, review AI labels | 2 | |
| In-app AI Director chat (API-key providers; Mode B experimental) | 3 | |
| Beat detection, Auto Edit, styles, smart vertical reframing | 4 | |
| Advanced effects, keyframe curve editor UI, custom WGSL shaders | 5 | |
| Optical-flow retiming, stabilization (Gyroflow interop), HDR export | 6 | |
| AV1, ProRes, OTIO import, scopes | later | OTIO **export** lands in Phase 2 |
| MSI, auto-update | later | |
| Collaboration, cloud, accounts, marketplace, mobile | never in this plan | |

---

## 2. Process and component architecture

### 2.1 Processes

```mermaid
flowchart LR
  subgraph App["AeroDirector.exe (Tauri 2 host process)"]
    UI["WebView2: React/TS UI"]
    Core["Rust core: command layer, project actor, job scheduler, MCP server, agent runner"]
    PV["Preview engine: decode threads + wgpu compositor + audio clock"]
    Surf["Child HWND preview surface"]
    UI <-->|"Tauri invoke + Channels (typed via tauri-specta)"| Core
    Core --> PV --> Surf
  end
  W1["aerod-worker.exe (per job): analysis, export, contact sheets, preview renders"]
  FF["ffmpeg.exe / ffprobe.exe (per job): probe, proxy, filmstrip, PCM for waveforms"]
  Shim["aerodirector-mcp.exe (stdio shim, one per MCP client session)"]
  CC["Claude Code / Codex (Windows or WSL)"]
  Sup["aerod-wsl-supervisor (Linux ELF, only for Mode B in WSL)"]
  Core -->|"spawn under Job Object, JSONL control on stdio"| W1
  Core -->|"spawn under Job Object, typed arg builders"| FF
  CC -->|"MCP stdio"| Shim -->|"named pipe AeroDirector.SID.mcp"| Core
  Core -.->|"Mode B only: wsl.exe -e"| Sup -.-> CC
```

| Process | Lifetime | Why separate |
|---|---|---|
| `AeroDirector.exe` | App session | Tauri host; owns project state, preview, scheduler, MCP endpoint. |
| `aerod-worker.exe` | One per job | Links the same engine crates (decode, compositor, encoder, analysis). It's the crash and hang boundary for untrusted media and for long renders. Cancel = terminate the Job Object. |
| `ffmpeg.exe` / `ffprobe.exe` | One per job | Battle-tested for pure transcode jobs (proxy, filmstrip, PCM extraction, probe), from the same pinned LGPL build as the linked DLLs. Arguments come only from typed builders. |
| `aerodirector-mcp.exe` | One per MCP client session | Dumb byte relay between stdio and the named pipe. It has no logic and holds no project state. |
| `aerod-wsl-supervisor` | One per Mode B WSL task | Owns the Linux process group for reliable cancellation (R-CX §9.4). |

**Why per-job processes rather than a long-lived worker pool:** Windows process spawn costs tens of milliseconds, while jobs take seconds to hours. Per-job processes make cancellation, timeouts, memory leaks and driver crashes trivially contained. A pool is an optimization we can add if thumbnail latency demands it, measured in Phase 1a.

**Preview stays in-process.** It decodes proxies we generated ourselves (low risk) and originals only for paused full-quality frames or Proxy Off. If Phase 1 crash telemetry shows decoder crashes on originals in-process, we move original decode for preview into a worker that shares textures. That would be a contained change behind the `FrameSource` trait.

### 2.2 Workspace crate layout

Crates are split by **dependency weight and testability**, not layer purity. Pure crates (no IO, no FFI) are where most unit and property tests live and where WSL-side `cargo test` stays fast.

```
aerodirector/
  Cargo.toml                    (workspace; pinned toolchain via rust-toolchain.toml)
  crates/
    aero-model      PURE  ids, flicks/rational time, timeline/effect/color/audio schema, validation,
                          JSON schema (schemars), migrations, OTIO export
    aero-edit       PURE  Command/Op definitions, apply + inverse, op replay, semantic diff,
                          revision/branch logic, timeline_lint heuristics
    aero-project    IO    ProjectActor, SQLite store (rusqlite), autosave/recovery, backups,
                          relink, project lock, fs-guard use
    aero-dji        PURE  metadata extractor plugins: SRT tokenizer, djmd protobuf (prost +
                          vendored telemetry-parser schemas), filename/udta, LRF matcher,
                          color-profile cascade, telemetry normalization (fuzzed)
    aero-media      IO    probe orchestration, fingerprinting, media registry, proxy policy,
                          LUT library, thumbnails/waveform cache index
    aero-ffmpeg     FFI   safe wrapper over libav* (demux/decode/hwctx/swscale/swresample/
                          encode/mux) + typed ffmpeg.exe/ffprobe.exe argument builders
    aero-render     GPU   render-plan compiler, node registry, WGSL effect library, wgpu
                          compositor (onscreen+offscreen), color pipeline, LUT, text (cosmic-text),
                          deterministic audio mixer
    aero-preview    WIN   playback engine: clock, decode-ahead, frame cache, cpal audio output,
                          child-HWND surface, geometry sync
    aero-jobs       IO    scheduler (priorities, resource classes), worker protocol, capability
                          detection, job logs
    aero-analysis   CPU/GPU footage intelligence levels L1-L3 (Phase 2), beat detection (Phase 4),
                          ort/DirectML runtime wrapper
    aero-tools      PURE+ tool registry: one definition per tool (schema, annotations, handler) used
                          by MCP and by the in-app agent loop
    aero-mcp        IO    rmcp server adapter, named-pipe listener + DACL, opt-in HTTP, connection ↔
                          draft binding, protocol-version matrix
    aero-agents     IO    AgentProvider trait + adapters, sessions, task runner, budgets, failover
    aero-platform   WIN   ExecEnv, PathMapper, ProcessSupervisor (Job Objects), fs-guard, app dirs,
                          sync-folder detection, credential store (Windows Credential Manager)
  apps/
    desktop/        Tauri 2 app: src-tauri (thin: IPC commands → core), ui/ (React/TS/Vite)
  bins/
    aerod-worker/  aerodirector-mcp/  aerod-wsl-supervisor/
  tools/
    fixtures/       synthetic media generator (numbered barcode frames, ramps, clicks, fake SRT)
    spikes/         Phase 0 throwaway code; never imported by crates/
  docs/  third_party/ (licenses, FFmpeg build manifest)  scripts/ (win.sh, ci/)
```

Rule: `aero-model`, `aero-edit`, `aero-dji` and `aero-tools` must compile and test on Linux without FFmpeg or a GPU. CI enforces this, and it keeps the WSL inner loop fast.

### 2.3 Frontend

- **Stack:** React 19 + TypeScript + Vite + Tailwind. Zustand holds the client mirror of project state. **tauri-specta** generates TS types for every command, query, event and the timeline schema from Rust, so there are no hand-written duplicate types. Radix primitives (headless) are styled in-house.
- **The UI never computes edits.** It sends Commands and receives **entity patches** (`{upserts: [...], deletes: [...]}` keyed by ID) after each commit. TS replaces entities; it does not reimplement op semantics. During a drag the UI renders a local ghost and sends the Command on release.
- **Timeline rendering:** a single `<canvas>` (2D) for tracks/clips/filmstrips/waveforms, virtualized to the visible range. DOM is used for headers, inspector and menus. A DOM-per-clip timeline with filmstrips becomes the performance bottleneck at 100+ clips.
- **Binary assets** (thumbnails, filmstrip sprites, waveform peaks) are served via a Tauri custom protocol (`aero://cache/...`) with HTTP caching headers, never base64 over IPC (R-PV §5.2).

### 2.4 IPC

| Channel | Use | Rate |
|---|---|---|
| `invoke` (typed) | Commands and queries | Per user action |
| Tauri `Channel` per subscriber | `RevisionCommitted` entity patches, job progress (coalesced to 10 Hz), agent activity events, playback state (playhead at 30 Hz while playing) | Streamed |
| Direct preview control (invoke, bypasses the project actor) | `seek(gen, t)`, `play`, `pause`, `set_rate`, `set_viewport_rect(gen, rect)`, `set_source(main\|draft)` | High; seek-generation tokens discard stale requests |
| Custom protocol `aero://` | Images and peaks | On demand |

The Tauri security posture is strict CSP, no remote content, capability files allowing only our commands, and no `shell`/`fs` plugins exposed to JS. All filesystem access goes through the core.

---

## 3. The command layer

### 3.1 Shape

```
Client (UI / MCP tool / agent / test)
   │  CommandEnvelope
   ▼
CommandBus ── schema validation (serde, deny_unknown_fields) ── authorization (actor policy)
   │
   ▼
ProjectActor (one tokio task per open project, single writer)
   ├─ resolve target branch (main | draft_xxx) and check precondition (expected_rev)
   ├─ semantic validation against the current snapshot (bounds, handles, overlaps, media online…)
   ├─ compile Command → Vec<Op> (each Op has a precomputed inverse)
   ├─ apply → new immutable Snapshot (Arc-shared structure)
   ├─ persist Transaction (SQLite, same task, WAL) → ack
   ├─ ArcSwap the branch head (readers are lock-free)
   └─ broadcast RevisionCommitted { branch, rev, txn_id, actor, summary, entity_patch, invalidations }
           → UI patches · preview cache invalidation · MCP response · activity log
```

**Commands** are intent-level and may expand (e.g. `RippleDelete` → `RemoveItem` + N × `MoveItem`). **Ops** are the minimal invertible state changes that get logged. Only `aero-edit` can construct Ops. Queries are separate (`Query` enum, served from `ArcSwap` snapshots without touching the actor).

### 3.2 Envelope

```json
{
  "command_id": "cmd_01JB7Q9W3K…",          // client-generated; idempotency key, deduped for 24 h
  "actor": { "kind": "agent", "provider": "claude_code", "env": "wsl:Ubuntu",
             "session": "ses_k3f9", "task": "tsk_7m2q" },     // or {"kind":"user"} / {"kind":"system"}
  "target": { "branch": "drf_4n8x", "expected_rev": 17 },   // optional precondition
  "command": { "type": "TrimItem", "item": "clp_3f9a2k7d1q",
               "edge": "out", "to": { "frames": 412 }, "mode": "ripple" }
}
```

The response is `{ status: "committed", branch, rev, txn_id, summary, warnings[] }`, or a typed error `{ code, message, hint, retryable, details }`. Error codes are a closed enum (`STALE_REVISION`, `OUT_OF_BOUNDS`, `INSUFFICIENT_HANDLES`, `MEDIA_OFFLINE`, `NOT_FOUND`, `LOCKED`, `REQUIRES_CONFIRMATION`, …). Messages are written for both humans and models, with an actionable hint.

**Precondition doubles as idempotency for agents.** If a model retries a mutation after a lost response, `expected_rev` is stale. The error then includes `last_txn_summary`, so the model can see its edit already landed. No duplicated edits happen (R-CX §13).

### 3.3 Revision model

- **Branches:** `main` plus zero or more **drafts**. A draft = `{id, base_rev (on main), actor, task, status: open|submitted|accepted|discarded}`. Drafts are full branches: the user can view, play and even tweak them.
- **Transactions:** one Command → one Transaction (N Ops) → one revision number on its branch. Snapshot checkpoints are stored every 50 transactions and at every accept. Loading = latest checkpoint + replay of the later ops (bounded, typically <5 ms).
- **Undo/redo on main:** a linear stack of transactions. **An accepted draft is one undo step** ("AI: tighten second half — 14 changes"). Undo applies the inverse as a new transaction flagged `kind=undo`, so history is never destroyed. Redo re-applies.
- **Accept:**
  - If `main.head == draft.base_rev`, fast-forward: main gets one grouped revision containing the draft's ops.
  - Otherwise **replay** the draft's ops onto current main. Ops are ID-based, so most replay cleanly. Ops that fail validation are listed ("clip moved by you was also trimmed by Claude"). The user chooses *accept the rest*, *open draft side by side*, or *discard*. This is a replay, not a merge engine; it is cheap to build and honest about conflicts.
- **Revert revision N (not HEAD):** replay the inverse of N on top of HEAD, with the same conflict reporting.
- **Compare:** the viewer has an A/B source toggle (main ↔ draft) with a shared playhead. The timeline shows a change overlay: amber outline = changed, ghost = removed, badge = added. The diff list comes from `aero-edit::semantic_diff(snapshot_a, snapshot_b)`, grouped per clip.
- **Immutable AI revisions (§9):** submitted drafts are frozen. Further agent edits fork a new draft revision. Accepted drafts keep their op list forever for audit.
- **Coalescing:** slider drags and live parameter scrubs send **ephemeral preview overrides** (not persisted, not in undo). One Command is committed on release, so undo granularity matches user intent.

**Rejected alternatives:**

- *Agents edit main directly:* unsafe and violates "AI must be especially safe". It is available only as a "trusted direct" setting, where submit auto-accepts; even then it is still one undo step.
- *Lock main while an agent works:* blocks the user for minutes.
- *CRDT/OT merging:* overkill without collaboration.
- *Snapshot-only (SkyCut `vN.json`):* gives no inverse ops, so no cheap undo and no replay.

### 3.4 Concurrency

- **One writer per project** (the actor). Writes are serialized by construction; reads are lock-free via `ArcSwap<Snapshot>` per branch. Typical command p95 is under 5 ms including the SQLite commit; this is a design target checked in Phase 1a.
- Long work never runs on the actor. Commands that need media work (e.g. "add clip and generate proxy") commit the edit, then **enqueue a job**. The job's completion is itself a `system` command (e.g. `SetProxyReady`).
- Multiple agents can work at once, each in its own draft. Two agents on the same draft are serialized by the actor, and `expected_rev` surfaces interleaving.

### 3.5 Events to the UI

`RevisionCommitted` (entity patches + human summary), `DraftStatusChanged`, `JobProgress`/`JobFinished`, `AgentActivity` (tool call started/finished, privacy egress), `MediaStatusChanged` (offline/online/relinked), `CapabilitiesUpdated`, `PreviewState`. All events are typed in TS via specta.

---

## 4. Timeline and data model

### 4.1 Time

- **Timeline time** is `Flicks(i64)`, where 1 s = 705 600 000. It divides exactly by 24, 25, 30, 48, 50, 60, 100, 120 and 240 fps, by 24000/1001, 30000/1001 and 60000/1001, and by 44.1/48/96 kHz (R-DJI §C.2: integer rational time).
- **Sequence rate** is a rational (`25/1`, `30000/1001`, …). Video edit points are quantized to sequence frame boundaries and audio edit points to samples.
- **Media time:** source positions are stored as flicks relative to the media's first presentation timestamp. Conversion from `pts × timebase` uses exact rational math with **round-half-toward-zero to the nearest flick**. Frame selection uses "the frame whose `[pts, next_pts)` interval contains t", so sub-flick rounding can never select a different frame. VFR media works without assuming constant frame duration (needs the R-PV G5 fixture).
- **Agent-facing time** is a union `TimeArg = {frames: n} | {tc: "HH:MM:SS:FF"} | {seconds: x}`. Seconds snap to the nearest frame, and the snapping is reported back. Results always return both `frames` and `tc`.

### 4.2 Structure (schema v1)

```
Project
 ├─ settings: sequence {rate, width, height, aspect, color: {working:"rec709-display", output:"rec709"}}
 ├─ media[]          (registry; referenced by id, never embedded)
 └─ timeline
     ├─ tracks[]     (ordered bottom→top for video; kind: video|title|audio)
     │    ├─ { id, kind, name, magnetic, muted, locked, solo, volume_db? }
     │    ├─ items[] : Clip | Title | Gap(explicit only on magnetic tracks, generated on OTIO export otherwise)
     │    └─ transitions[] : { id, kind, from_item, to_item, duration, alignment: center|start|end, params }
     └─ markers[]    { id, t, kind: user|beat|ai|chapter, label, color }
```

```json
{
  "id": "clp_3f9a2k7d1q", "type": "clip", "media": "med_8x2p6c0w4h",
  "start": 7056000000, "duration": 3528000000,
  "src_in": 2116800000,
  "time_map": { "kind": "constant", "speed": [1, 2] },
  "graph": {
    "nodes": [
      { "id": "n_src",  "type": "aero.source@1" },
      { "id": "n_lut",  "type": "aero.color.lut@1",   "params": { "lut": "lut_9a1c", "intensity": { "v": 1.0 } } },
      { "id": "n_grade","type": "aero.color.basic@1", "params": { "exposure": { "v": 0.3 },
            "saturation": { "keys": [ { "t": 0, "v": 1.0, "i": "linear" }, { "t": 705600000, "v": 1.15 } ] } } },
      { "id": "n_xf",   "type": "aero.transform@1",   "params": { "scale": { "v": 1.08 } } }
    ],
    "edges": [ ["n_src","n_lut"], ["n_lut","n_grade"], ["n_grade","n_xf"], ["n_xf","out"] ]
  },
  "audio": { "gain_db": -60, "mute": true },
  "labels": { "ai_origin": "drf_4n8x" }
}
```

- **IDs** have the form `<type-prefix>_<10 base32 chars>`, random and unique per project (`med_`, `clp_`, `trk_`, `ttl_`, `trn_`, `mrk_`, `fx_`, `lut_`, `drf_`, `job_`, `ses_`, `tsk_`). Prefixes stop models from passing a media ID where a clip ID is expected, and short IDs save tokens.
- **Clip semantics follow OTIO:** the source range is on the clip, the available range is on the media, and transitions overlap neighbours using handles without changing track length (R-DJI §C.1). `src_out` is **derived** = `src_in + ∫ time_map over duration`. Validation rejects `src_out > media.available_end`.
- **Magnetic track (V1):** V1 never has overlaps or implicit gaps. Ripple insert, delete and trim are the default there (LightCut-like simplicity). Other tracks use free placement and overwrite semantics. This is an editing *policy* enforced by Command compilation; the data model is the same everywhere.

### 4.3 Speed and time remap

- `time_map` is either `constant {speed: rational}` or `curve {segments: [{dur, v0, v1, ease}]}`. The curve is a piecewise speed function. Within a segment speed is linear (or eased through a fixed smoothstep), so source time is the closed-form integral, evaluated in one shared function used by preview, export, validation and the UI curve. Speed limits are 0.1–8× (constant) and 0.1–8× per segment (curve). Freeze frame is `speed 0` for a segment.
- Frame selection under remap is **nearest source frame** (MVP). Frame blending is a later node; optical flow is deferred (Phase 6).
- **High-fps conform:** importing 100/120/240 fps media onto a 25/30 fps sequence offers *Slow motion (conform)*, which sets speed = seq_rate/src_rate, or *Real time*. The choice is remembered per project and is overridable per clip.
- **Audio under speed ≠ 1:** muted by default (most DJI drones record no audio). For constant speed, pitch-preserving FFmpeg `atempo` (LGPL) is opt-in. Under ramps audio is always muted. Rubberband is rejected (GPL).

### 4.4 Effects as a validated node graph

- Each clip has a graph from day one. **Schema v1's validator restricts it to a linear chain** of single-input nodes from `aero.source` to `out`. Multi-input nodes (masks, composites) come later without a format change.
- **Node registry** entry: `type@version`, typed param schema (`float{min,max,default,unit}`, `color`, `enum`, `bool`, `vec2`, `lut_ref`, `font_ref`, `string`), animatable flag, WGSL implementation, and a **math spec** doc string (R-PV §6.2). The version is part of the render-plan hash, and old versions stay registered so old projects render identically.
- **Keyframes:** `{t (clip-local flicks), v, i: hold|linear|ease_in|ease_out|ease_in_out|bezier[x1,y1,x2,y2]}`, evaluated by one shared function.
- **MVP node set:** `aero.source`, `aero.transform` (position/scale/rotation/crop/anchor), `aero.color.lut`, `aero.color.basic` (exposure, contrast, highlights, shadows, whites, blacks, saturation, temperature, tint), `aero.sharpen`, `aero.vignette`, `aero.blur`, `aero.fade` (opacity), `aero.input_transform` (system-managed, see §6.8). Later: glow/bloom, grain, motion blur, lens distortion, chromatic aberration, shake, flash, plus `aero.custom_wgsl` (Phase 5, sandboxed).
- **Transitions** are track-level nodes with two inputs: `aero.tx.cut|crossfade|dip_black|dip_white` in MVP; zoom/whip/motion in Phase 5.
- **Titles** are items on the title track. A text node is rendered with cosmic-text into a texture (fonts are bundled OFL fonts or user fonts by reference).

### 4.5 Color data

Per-clip color is **just nodes** (`aero.input_transform`, `aero.color.lut`, `aero.color.basic`), so AI and UI edit it through the same ops. The Color inspector is a friendly view over those nodes. The `color.*` MCP tools are sugar that compile to `SetNodeParams`/`InsertNode` ops.

### 4.6 Audio

Audio items live on audio tracks: music, SFX, or detached clip audio. Each has `gain_db` (keyframable), `fade_in`/`fade_out` (duration + curve), `mute` and `normalize: {target_lufs, measured_gain_db}`. Measurement is a job; the result is stored on the item. Ducking (Phase 3) is a track-level param that ducks music under a chosen track via an envelope computed by the mixer. The mixer in `aero-render::audio` is deterministic (f32, fixed block size, one resampler setting) and shared by playback and export.

### 4.7 Schema versioning

- Every snapshot carries `schema_version`. Migrations are pure functions `vN → vN+1` over `serde_json::Value` in `aero-model::migrations`, with golden fixtures per version.
- Opening a project with a **newer** schema is refused with a clear message (no silent downgrade).
- After a migration, the store writes a fresh checkpoint snapshot and marks older ops `archived` (kept for history display, never replayed across versions).
- Agent input schemas are strict (`deny_unknown_fields`). Persisted snapshots tolerate unknown fields only via migrations.

### 4.8 OTIO export (Phase 2)

Serde structs emit OTIO JSON directly; there is no C++ OpenTimelineIO dependency (R-DJI §C.1).

- Flicks map to `RationalTime(value, rate)` at the sequence or media rate; gaps are generated.
- Constant speed maps to `LinearTimeWarp`.
- Ramps, color and effects go to `metadata.aerodirector` (lossy, documented).
- Media references use the original path.

Import is deferred.

---

## 5. Project storage

### 5.1 On-disk layout

```
D:\Projects\Iceland 2026.aerodir\        ← a folder; Explorer opens it via project.aerodir association
  project.aerodir          JSON manifest: format_version, project_id, name, app_version, created,
                           media roots (relative+absolute), cache_location override. Tiny, human-readable.
  project.db               SQLite (WAL) — single source of truth for project state
  project.db-wal / -shm
  assets\luts\<sha256>.cube   user-imported LUTs copied in (user's own asset → project is portable)
  exports\                 default export target (configurable per export)
  previews\                revision-keyed preview renders for the AI loop (clearable)
  logs\                    per-job render/ffmpeg logs (rotated), diagnostics
  backups\                 rotating SQLite online backups (on open + every 30 min of activity; keep 10)
  .lock                    {pid, instance_id, host, started} — prevents double-open; stale-lock recovery

%LOCALAPPDATA%\AeroDirector\
  settings.json            app settings (non-secret); secrets in Windows Credential Manager
  capabilities.json        validated encode/decode routes keyed by ffmpeg hash + adapter LUID + driver
  MediaCache\              DEFAULT proxy/thumbnail/filmstrip/waveform cache, content-addressed by
                           media fingerprint (shared across projects; configurable location, e.g. fast SSD)
  lut-library\             model+color-mode → user LUT mapping (§7.4)
  models\                  ONNX models (Phase 2+; downloaded on demand with hash pinning)
  agent-workdirs\<session>\  app-owned cwd for spawned/assisted agent sessions (R-AI §1.2 ⚠)
  logs\                    app logs (tracing JSON, rotated)
```

**Why the cache is global and content-addressed:** proxies are derived purely from source content, and projects reuse footage. Moving or duplicating a project must not regenerate 50 GB of proxies. It also keeps multi-GB churn out of user-synced folders. **Sync-folder guard:** when a project folder sits under OneDrive/Nextcloud/Dropbox/Google Drive (detected by known roots, `desktop.ini` markers and cloud file attributes), we warn once. SQLite WAL plus sync clients is a corruption risk. We never block. The `MediaCache` location is refused inside sync folders unless the user explicitly overrides it.

### 5.2 JSON vs SQLite

| Data | Where | Why |
|---|---|---|
| Timeline snapshots | SQLite `snapshots.timeline_json` (JSON text, the schema-versioned portable format) | One transactional store. Still inspectable with `json_extract`; exportable verbatim. |
| Ops / transactions / revisions / drafts | SQLite | Append-only log, queried by branch. |
| Media registry, DJI metadata + provenance, ratings/flags/labels | SQLite | Queried, filtered and sorted. |
| Telemetry series | SQLite blob (zstd columnar f64/f32, with a version header) | Hundreds of thousands of samples per clip; never queried by SQL. |
| Analysis results, segments, embeddings (Phase 2) | SQLite (+ sqlite-vec) keyed by **fingerprint** | Reused across relink and duplicates. LLM-derived results are expensive, so they live with the project. |
| Jobs, agent sessions, activity log, privacy egress | SQLite | Audit and UI. |
| Proxies, filmstrips, peaks, contact sheets | Filesystem `MediaCache` | Large binaries; rebuildable. |
| Manifest | `project.aerodir` JSON | File association, quick listing, recovery of DB location. |

**Portable export:** "Export project package" writes `timeline.json` (HEAD snapshot), `media.json`, LUTs and optionally OTIO into a zip. Full packing of media is deferred.

### 5.3 SQLite schema areas (v1)

```
meta(key, value)                                   -- schema_version, project_id, created_with
media(id, fingerprint, path_abs, path_rel, size, mtime, status, kind, probe_json, dji_json,
      color_profile, color_confidence, color_provenance, color_override, rating, flag, created_at)
media_sidecars(media_id, kind[srt|lrf|xmp], path_abs, fingerprint, status)
media_roots(id, path_abs, label)                   -- relink search roots
telemetry(media_id, version, channels_json, blob)
revisions(branch, rev, txn_id, parent_txn, actor_json, kind[edit|undo|redo|accept|revert|system],
          title, summary_json, created_at)  PK(branch, rev)
ops(txn_id, idx, op_json, inverse_json)
snapshots(branch, rev, schema_version, timeline_json, created_at)
heads(branch, rev, undo_cursor)
drafts(id, base_rev, actor_json, task_id, status, title, created_at, submitted_at, resolved_at)
jobs(id, kind, params_json, priority, resource_class, state, progress, actor_json, result_json,
     error_json, log_path, created_at, started_at, finished_at)
agent_sessions(id, provider, env, executable, version, provider_session_id, created_at, last_used_at)
activity(id, ts, actor_json, session_id, task_id, kind, tool, args_digest, status, duration_ms, summary)
egress(id, ts, session_id, tool, media_ids_json, images, bytes)        -- privacy ledger
analysis(fingerprint, analyzer, version, params_hash, result_json, created_at)  PK(all but result)
segments(id, fingerprint, t_in, t_out, labels_json, scores_json, provenance_json)   -- Phase 2
embeddings  (sqlite-vec virtual table: segment_id, vector)                        -- Phase 2
```

`PRAGMA journal_mode=WAL; synchronous=NORMAL; foreign_keys=ON; busy_timeout=2000`. Only the actor and a dedicated read connection for jobs/analysis touch the DB. Workers never open `project.db`; they get inputs and return results over their JSONL control channel.

### 5.4 Autosave and crash recovery

- **Every committed transaction is durable** (WAL commit before ack). "Autosave" is not a timer; there is nothing to lose except the in-flight drag. The top bar shows *All changes saved* or *Saving…* (if a commit is pending more than 200 ms).
- **WAL + `synchronous=NORMAL`** survives app crashes. A power loss may drop the last few transactions; that is acceptable for an editor and much faster than FULL.
- **On open:**
  1. Integrity check (`PRAGMA quick_check`).
  2. Stale-lock detection.
  3. Load heads.
  4. Mark previously `running` jobs as `interrupted` and requeue the idempotent ones (proxy/thumb).
  5. If the quick_check fails, offer restore from `backups/` (SQLite online backup API).
- **Workers write outputs to `*.partial` then atomically rename.** On startup we sweep orphaned `.partial` files that belong to us (known prefix + job ID only).

### 5.5 Relink and moving projects

- **Fingerprint** = xxh3-128 over `(size, first 1 MiB, middle 1 MiB, last 1 MiB)`, plus duration from probe as a check. It is fast on SD cards and stable across renames and moves (R-DJI §B.3, improving on SkyCut's path hash).
- **On open, resolve each media by:**
  1. Absolute path with a matching size/mtime/fingerprint.
  2. Relative-to-project path.
  3. Media roots search by filename + size → fingerprint verify.

  Otherwise the media is **offline**: shown in red, the timeline is kept, and proxies are still usable for editing if cached.
- **Relink dialog:** pick one file. If its fingerprint matches, apply the same directory delta to all other offline media and verify each by fingerprint. A mismatched fingerprint requires explicit "use anyway" (e.g. a re-exported file).
- **Moving a project folder** works via relative paths and the global cache. The manifest records the last known absolute location for diagnostics.

### 5.6 Never-touch-source guarantees (enforced in code, tested)

1. Source media are opened **read-only** with share flags that don't block other readers or card ejection (`FILE_SHARE_READ|FILE_SHARE_DELETE`). There is no write handle to a registered media path anywhere in the codebase. A CI grep/lint plus an `fs-guard` runtime check enforce this.
2. **fs-guard** is the only API for writes. It allows writes only under the project folder, `%LOCALAPPDATA%\AeroDirector`, the configured cache location, and export targets the user chose in a dialog or preset. It refuses to write to any path that canonicalizes (via `GetFinalPathNameByHandle` + file ID comparison, so hardlinks and junctions are caught) to a registered media or sidecar file. It also refuses device/UNC-device paths (`\\.\`, `\\?\GLOBALROOT`) and NTFS ADS (`file:stream`).
3. Sidecar files (SRT, LRF) are read in place, never copied next to the source. Nothing is written into DCIM folders.
4. Exports never overwrite. When the target exists the user is asked, and the default action is a numbered suffix. Agents can never choose overwrite.
5. "Clear cache" deletes only content-addressed cache entries whose manifest we wrote (an allow-list by our own index), never by glob.
6. **Test:** an integration test imports a fixture folder, runs proxy + analysis + export + relink + cache clear, and asserts byte-identical sources (hash before/after) and an unchanged directory listing in the source folder.

---

## 6. Video engine

### 6.1 Probe and ingest pipeline

Ingest is **instant-first, accurate-second**:

1. **Enumerate.** A folder or card walk detects the DJI structure (`DCIM/DJI_*`, `*.MP4|MOV`, matching `.SRT`/`.LRF`).
2. **Fast probe** (`ffprobe -show_streams -show_format -of json` via a worker, about 100–300 ms per clip, UNVERIFIED on real cards) plus fingerprint. A media card shows immediately with codec/resolution/fps/bit depth/duration.
3. **DJI extractors** (in-process; pure Rust, bounded reads): filename, udta, SRT tokenizer, djmd first-N-samples scan for model and ColorMode. Full telemetry decode is a background job.
4. **Thumbnail:** from the LRF if valid, else a seek-to-25% single-frame decode from the source.
5. **Then** filmstrip, waveform and proxy jobs are queued per user/project policy.

### 6.2 Proxies

- **Tiers** (lowest wins when available and valid): `LRF` → `generated proxy` → `original`. The preview engine picks per clip by the **Proxy mode** setting (Off/540p/720p/1080p) and availability. Export always uses originals; this is an invariant tested in G9.
- **LRF validation:** duration within 1 source-frame interval, frame count/fps equal to the original, and aspect equal. If the fps differs (e.g. 30 fps LRF for 60 fps source), LRF becomes **browse-only**: it's used for media-browser hover-scrub, filmstrips and L1 analysis, but not for timeline playback. The LRF color state (log or not) is recorded from the corpus (UNVERIFIED, R-DJI §A.1).
- **Generated proxy format:**
  - Normal-profile sources: H.264 8-bit 4:2:0 with **GOP = 15 frames, no B-frame pyramid**. It keeps source fps and PTS, with no audio track if the source has none. The encoder is the best validated route: NVENC > QSV > AMF > `h264_mf` (Windows built-in).
  - Log/HLG sources: **HEVC Main10** at the same GOP policy when a validated hardware HEVC Main10 encode route exists, so log gradients survive LUT application in preview. Otherwise H.264 8-bit, with the clip flagged *approximate preview color*.
  - Proxies are **never graded** (no LUT baked in; R-PV §3.3).
  - Container: MP4 with `moov` at the front (`+faststart`).
- **Proxy↔source map:** we keep PTS (`-copyts`-style policy with `-fps_mode passthrough`). We verify after encoding that the proxy frame count and per-frame PTS equal the source's; a mismatch marks the proxy invalid. No frame-number-equality assumption is made without that verification.
- **Background generation:** priority **visible-on-timeline > in-current-bin > rest**. Throttled during playback (§6.4). "Pause" = pause the queue (running jobs finish or are cancelled and restarted; proxies are about 10× realtime with NVENC, UNVERIFIED). Resumable partial proxies are rejected as not worth the complexity.

### 6.3 Thumbnails, filmstrips, waveforms

- **Filmstrip:** one `ffmpeg.exe` job per media produces a JPEG sprite sheet (160 px tall, 1 frame per N seconds, N by duration) plus a JSON index. Zoomed-in timeline views request exact-frame thumbnails on demand from the preview decoder (cached LRU).
- **Waveform:** `ffmpeg.exe` decodes to mono f32 PCM on a pipe. `aero-media` builds a **multi-resolution peak pyramid** (min/max/rms per 256/1024/4096 samples) stored as a binary file in `MediaCache`.
- All cache artifacts are keyed by `(fingerprint, artifact_kind, params_hash, generator_version)`.

### 6.4 Job scheduler

- **Priorities:** `Interactive` (visible thumbnails, user-requested preview render, export the user is watching) > `Agent` (tool-initiated) > `Background` (proxies, filmstrips, analysis).
- **Resource classes with budgets**, probed and configurable: `hw_encode` (default 2 concurrent; NVENC session limits vary, so jobs back off on session-exhausted errors), `hw_decode` (3), `cpu_heavy` (cores/4), `gpu_compute` (1), and `io:<volume>` (1 for removable/HDD volumes, 2 for SSD). The per-volume IO class stops five proxies from thrashing an SD card.
- **Playback guard:** while preview plays, Background jobs get no new starts, and running ones drop to `BELOW_NORMAL_PRIORITY_CLASS` and Job-Object CPU rate limits.
- **Export is exclusive by default** (pauses the Background queue), with a user toggle.
- **Cancel:** UI or `job_cancel`. The worker gets a `cancel` control message, has 2 s grace, then the Job Object is terminated. Owned `.partial` outputs are removed. Cancellation is recorded as a terminal job state, never as a failure.
- **Progress:** workers emit JSONL progress (`{t: processed_flicks, of: total, fps, eta}`), coalesced to 10 Hz for the UI.
- **Errors:** each job kind maps raw failures into a typed `UserError {title, message, actions[], technical_details, log_path}`. Example: "Hardware H.265 encoding failed using NVENC. [Retry with software encoder] [View details]" (§40).

### 6.5 Capability detection

This implements R-PV §7.2 verbatim as an algorithm:

1. Inventory adapters (DXGI: LUID, vendor, driver), the FFmpeg build hash and `-buildconf`, and the candidate encoders/hwaccels.
2. For each candidate route actually needed (H.264 8-bit 1080p, HEVC Main10 1080p, HEVC Main10 at the export target size), run a **real bounded encode → MP4 mux → ffprobe → decode verification** within 10 s per probe.
3. For decode routes, decode a bundled tiny HEVC Main10 and H.264 fixture with `d3d11va`, `cuda` and `qsv`, logging the actual hardware pixel format.
4. Store the results in `capabilities.json` keyed by FFmpeg hash, adapter LUID and driver version. Revalidate when any key changes or when a route fails at runtime (that route only).
5. Keep **unknown ≠ failed**.

It runs in the background on first launch and before the first export if still pending, and shows in **Settings → Video Engine** as a table: route, status, last validated, re-test button. VERIFIED on this machine: NVENC and QSV pass, AMF is listed but fails (R-PV §8.4). This is exactly the case the algorithm exists for.

### 6.6 Render plan compilation

```
Snapshot (branch@rev) + RenderSettings (preview|export, size, rate, quality, input tier policy)
   → validate (all media online for export; handles; node versions known)
   → RenderPlan {
        frames: sequence-rate output clock (output frame index k ↔ timeline t_k exactly),
        per-frame: active layers [(track, item, source media, tier, source_t via time_map),
                                  node chain (resolved params at t), transition state],
        audio: mix graph (items, gains/fades/envelopes, sample-accurate),
        plan_hash = H(canonical snapshot JSON, settings, node versions, engine version, ffmpeg hash)
     }
   → executed by a pull-based evaluator (MLT/Olive pattern, R-DJI §C.3):
        for output frame k: request source frames → decode (FrameSource) → upload → run WGSL chain
        per layer → composite → (preview) overlay pass + present | (export) readback → encoder
```

- **Deterministic:** the same `plan_hash` on the same machine and backend produces frames equal within G9 tolerance, and audio is bit-identical. Every render log records the plan hash, the full settings and every FFmpeg invocation or libav configuration.
- **AI never writes FFmpeg arguments.** Tools take presets or typed settings. `aero-ffmpeg` builders are the only place argv is constructed. Inputs always use the `file:` protocol prefix with `-protocol_whitelist file,pipe`, so a filename like `concat:…` or `http:…` cannot change FFmpeg behaviour.

### 6.7 Preview engine and preview/final parity

**⚑ DEVIATION:** R-PV recommends proving "D3D11VA → D3D11 compositor" first. I propose **wgpu (D3D12 backend) with explicit CPU-side frame transfer at proxy resolution** as the primary compositor. Zero-copy D3D11/D3D12 interop is an optimization gate. Reasons:

1. **Bandwidth is not the problem at proxy resolution.** 720p30 NV12 is about 41 MB/s and 1080p60 is about 187 MB/s (R-PV §5.1 arithmetic). That is trivial for PCIe and a staging upload. CPU-decoding H.264 proxies at 720p/1080p costs about 1–3 ms per frame on a 16-core CPU (UNVERIFIED, measured in S2). The brief already makes proxies the editing path (§11).
2. **One shader language for preview, export and future custom effects.** WGSL is the brief's own suggestion for AI-generated effects (§17). naga gives us a validator and translator for sandboxing (§9.10). A D3D11/HLSL compositor would need a second implementation or a translation layer later.
3. **Export parity comes for free:** the same wgpu device code runs headless in `aerod-worker.exe`. Readback of 4K RGBA (33 MB/frame) at export speeds is acceptable (export need not be realtime). The WARP software adapter offers a no-GPU fallback (UNVERIFIED: wgpu DX12 fallback-adapter behaviour, checked in S3).
4. **The risk is bounded:** if wgpu fails G4/G8 or the interop gate, `aero-render`'s compositor sits behind a `Compositor` trait. A D3D11 implementation can replace it without touching the plan compiler, but would need HLSL ports of the node library. That cost is why this is decided in Phase 0, not later.

**Engine structure:**

- **`FrameSource` per (media, tier):** a libav demux/decode context with GOP-aware seek (seek to the preceding keyframe, decode forward, select by the PTS-interval rule) and a bounded decoded-frame LRU (default 512 MiB total, configurable).
  - Proxies decode in **software** (deterministic, keeps hardware decoders free for export and originals).
  - Originals decode via **d3d11va** with `av_hwframe_transfer_data` to system memory, then upload. Zero-copy is gated by G7.
- **Scheduler:** **the audio clock (cpal output stream position) is master**. The video presenter picks, for each vsync, the frame for `t_audio + latency`. Decode-ahead runs per active clip (target 8 frames) and **prefetches the next clip 2 s before its start** (two decoders active across transitions, R-PV §6.3). Seeks carry a generation number, and obsolete generations are dropped at every stage.
- **Playback quality ladder:** if the presenter misses more than 2% of frames over 2 s, drop compositor resolution (full → ½), then switch the clip to a lower proxy tier. The UI shows a subtle "reduced preview quality" indicator and never silently falls behind the audio.
- **Paused frame = best quality.** When paused, the engine re-renders the current frame from **originals** at monitor resolution. This gives a color/detail check without Proxy Off playback.

**Parity strategy, in three layers:**

1. **Same code.** One render plan, one WGSL node library, one keyframe/time-map evaluator, one audio mixer, shared by preview and export. Only the input tier and resolution differ.
2. **Measured.** The G9 gate (R-PV §9.2) runs in CI on the GPU runner. Original inputs at 1080p over 100 sampled frames must give mean abs error ≤1/255 and p99 ≤3/255 against an offscreen reference, and exact source-frame identity at boundaries.
3. **Honest.** Clips previewed from an 8-bit proxy of 10-bit log source carry an "approximate color" badge. The paused-frame original render is always available. The export dialog never claims "matches preview" for clips with that flag.

### 6.8 Color pipeline

**Working space for v1: Rec.709 display-referred, f16 RGBA, with linear-light math inside nodes that need it.** It is chosen deliberately over scene-linear/ACES. DJI's D-Log M → Rec.709 path is a *display* LUT (R-DJI §A.6–A.7) whose curve and gamut DJI has never published, so a scene-linear pipeline would be built on guesses. Display-referred with the user's official LUT matches how the target user actually grades.

Per-clip chain, system-managed and visible in the Color inspector:

```
decode (actual YUV matrix + range, honoring tags; D-Log M treated per corpus results — R-DJI §A.7 UNVERIFIED)
 → aero.input_transform  (by detected profile:
       Normal/Rec.709 → identity
       D-Log M        → user LUT from library (model-keyed) at intensity, or "no LUT" warning badge
       D-Log          → published D-Log→Rec.709 math (whitepaper) or user LUT
       HLG            → BT.2100 HLG → Rec.709 tone-map (BT.2390-style EETF, fixed parameters; same WGSL
                        in preview/export); "Keep HDR" export deferred to Phase 6)
 → aero.color.basic (exposure in linear light; contrast/pivot; highlights/shadows/whites/blacks as
                     a fixed luma-curve model; saturation; temperature/tint in a simple LMS-ish model —
                     every formula written in the node's math spec)
 → creative LUT (optional aero.color.lut) → transform/effects → composite → output Rec.709/BT.1886, 8-bit or
   10-bit encode
```

- **LUT engine:** our own `.cube` parser (1D + 3D, `DOMAIN_MIN/MAX`, sizes up to 65³) and **tetrahedral** interpolation in WGSL. It is identical in preview and export, and FFmpeg `lut3d` is not used.
- **"Grade in log"** (grade before the input LUT) is a Phase 6 toggle; the node graph already allows reordering.
- **Bundling:** we bundle **no DJI LUTs**. A first-use per model shows "Download the official LUT for DJI Mini 4 Pro" (a deep link). The dropped `.cube` goes into the LUT library keyed by `(model, color_mode)` and is copied into each project's `assets/luts` by hash (R-DJI §A.6).

### 6.9 Export

- `aerod-worker.exe` runs the RenderPlan offscreen → readback → libavcodec encoder → mp4 mux with `+faststart`. Audio comes from the deterministic mixer → AAC (FFmpeg native `aac`, LGPL).
- **Presets:**

  | Preset | Codec | Size / rate | Other |
  |---|---|---|---|
  | YouTube 4K | HEVC Main10 | 2160p, sequence rate | |
  | YouTube 1080p | H.264 High | 1080p | |
  | Social 9:16 | H.264 | 1080×1920, ≤60 fps | |
  | High Quality Archive | HEVC Main10 | sequence rate | High bitrate/CQ |
  | Custom | | | |

- Each preset resolves to the best **validated** encoder route and shows its estimated size (bitrate × duration for CBR/VBR presets; a range for CQ).
- **Software fallback for the LGPL profile:** `h264_mf` (Windows Media Foundation, built in), validated in S4. `hevc_mf` is offered only when the HEVC extension route validates. If the owner chooses the `gpl` build profile, x264/x265 appear as "High-quality CPU". The decision lives in one build flag (R-PV §7.3).
- Each export writes `logs/export-<job>.json`: plan hash, settings, encoder route, all libav/argv options, timings, warnings.

### 6.10 FFmpeg build and licensing

- **Phase 0–1:** a BtbN-style **`win64-lgpl-shared` FFmpeg 9.0.x** build (DLLs + `ffmpeg.exe`/`ffprobe.exe`), verified by `-buildconf` to have no `--enable-gpl`/`--enable-nonfree`. It needs NVENC (ffnvcodec), QSV (libvpl), AMF headers, MediaFoundation and D3D11VA/D3D12VA. Whether such a 9.0 build exists with all of these is UNVERIFIED (S1). The installed Gyan build is GPL (VERIFIED R-PV §7.3) and is dev-probe-only.
- **Before the first public release:** our own reproducible CI build from pinned sources with a build manifest, source archive and license notices (R-PV §7.3 checklist).
- **Rust binding:** `ffmpeg-next 9.x` (+ `ffmpeg-sys-next` raw access for hw frame contexts). If it blocks hw-context use, we drop to a thin in-house bindgen layer **inside `aero-ffmpeg` only**. Rejected: rsmpeg (targets FFmpeg 8, R-PV §2 warns against mixing ABIs) and `ffmpeg-sidecar` for preview (no texture path).

---

## 7. DJI layer

### 7.1 Extractor plugin architecture

```rust
trait MetadataExtractor {
    fn id(&self) -> &'static str;                  // "dji.srt", "dji.djmd", "ffprobe", "exiftool", ...
    fn version(&self) -> u32;
    fn applies(&self, ctx: &ProbeContext) -> bool; // cheap: extension, make atom, sidecar presence
    fn extract(&self, ctx: &ProbeContext, budget: ReadBudget) -> Result<Vec<Claim>>;
}
struct Claim { field: Field, value: Value, confidence: Confidence /* Certain|High|Guess */,
               provenance: Provenance /* extractor id+version, location e.g. "SRT frame 1" */ }
```

- Extractors are registered statically (compile-time plugins, no dynamic loading). A **resolver** merges claims by per-field precedence plus confidence into `MediaMetadata`, keeping every claim for the provenance tooltip ("D-Log M — from SRT `color_md`, frame 1").
- Shipped extractors:

  | Extractor | Source |
  |---|---|
  | `ffprobe` | Container/stream |
  | `dji.filename` | `DJI_YYYYMMDDhhmmss_NNNN_D` and legacy forms |
  | `dji.udta` | Make/model atoms (UNVERIFIED layout, corpus) |
  | `dji.srt` | Tolerant tokenizer for families 1/2/2b/2c/3/3b (R-DJI §A.4) |
  | `dji.djmd` | prost-decoded protobuf. Schemas are vendored from telemetry-parser (MIT/Apache, git-pinned) plus field paths for Mini/Air/Mavic **ported as facts from ExifTool's tag tables, never code** |
  | `dji.lrf` | Matcher + validator |
  | `exiftool` | Optional, **off by default**; a user-enabled separate process ≥13.59 (Artistic/GPL dual; spawning keeps separation clean) used as a fallback for models our djmd reader doesn't know yet |

- All parsers are **fuzzed** (cargo-fuzz targets for the SRT tokenizer and djmd decoder) with bounded reads. Malformed metadata yields fewer claims, never a panic.

### 7.2 Telemetry normalization

`TelemetryTrack { source: Srt|Djmd|Merged, time_base: media flicks, channels: {lat, lon, abs_alt_m, rel_alt_m, speed_h_mps, speed_v_mps, heading_deg, gimbal_pitch/yaw/roll_deg, drone_pitch/yaw/roll_deg, iso, shutter_s, fnum, ev, ct_k, color_md, focal_mm}, derived: set<Channel> }`

- Unit normalization is per family (e.g. `fnum: 280` → 2.8 by family hint plus the sanity rule).
- Speed/heading/distance-from-home are **derived** from GPS deltas with a 1 s smoothing window when absent, and flagged `derived`.
- djmd `GPSDateTime` (UTC) beats SRT local time for absolute time.
- Storage is a zstd columnar blob. `media_get_telemetry` serves summaries and downsampled series.

### 7.3 Color-profile detection cascade

This implements R-DJI §A.2 in order, stopping at the first `Certain` answer:

1. SRT `color_md` → Certain
2. djmd `ColorMode` (`DLOG_M=19`, `HLG=9`, `D_LOG=2`, …) → Certain when populated
3. VUI transfer `arib-std-b67` → HLG (High); `smpte2084` → PQ (High, non-camera)
4. Model capability table (a model that can't record log → Normal, High)
5. Image-statistics heuristic on about 10 frames of 10-bit HEVC tagged BT.709 (luma percentile compression + low mean chroma) → "D-Log M?" (Guess, shown with "confirm")
6. User override per clip or batch ("all clips from this card") → Certain (user), always wins and is never overwritten by AI or re-probe (§44)

### 7.4 Media card fields

```
DJI_0048.MP4                                   ★★★★☆  ⚑ Pick
DJI Mini 4 Pro · 4K 3840×2160 · 50 fps · H.265 Main10 · 10-bit 4:2:0
D-Log M ✓ (SRT)   ·  LUT: Mini 4 Pro D-Log M → 709 ✓        01:42
Telemetry ✓ (djmd + SRT)  ·  Proxy 720p ✓  ·  LRF ✓  ·  Analysed —
```

Hover shows provenance. Filters cover drone model, resolution, fps, color profile, rating, flag, analysed, labels, telemetry present and offline.

---

## 8. Footage Intelligence (Phase 2; L0 in Phase 1)

### 8.1 Hierarchical pipeline

| Level | Input | Work | Cost (target; UNVERIFIED) | Phase |
|---|---|---|---|---|
| **L0** Ingest | Container, SRT, djmd | Metadata, color profile, telemetry summary, fingerprint | <1 s/clip | 1 |
| **L1** Signals | LRF/proxy at 4 fps, 320 px luma | Exposure percentiles, clipping (after input transform), blur (variance of Laplacian, clip-normalized), noise, pHash, **global motion** (sparse KLT + RANSAC similarity on a 3-level pyramid in Rust; no OpenCV in v1), jitter (high-frequency residual), horizon (gimbal roll first, Hough fallback) | ≤0.1× realtime | 2 |
| **L2** Segmentation + movement | L1 + telemetry | Segments within a take split on motion-class change and content change. Movement classes by **telemetry first**, flow second (R-DJI §D.3): hover/rise/descend/forward/back/lateral/orbit/pan/tilt/top-down/FPV | Negligible | 2 |
| **L3** Semantics | Segment keyframes at about 1 fps | **SigLIP 2 base** (Apache-2.0) ONNX via `ort` + DirectML (CPU fallback): embeddings → zero-shot labels (vocabulary: water, mountain, forest, urban, building, people, vehicle, sunset, coast, snow, field, road, bridge, castle/church…) + text search | Measured in S-later | 2 |
| **L4** Scores | L1–L3 | Rules + a small aesthetic head → per-segment `quality`, `motion_smoothness`, `interest`, `opener`/`closer`/`transition` suitability | Negligible | 2 |
| **L5** LLM vision | Contact sheets of top-K segments | **Only on request by an agent or user**, through the user's chosen provider. Results stored as `analysis(analyzer="llm.vision", provider, model, prompt_version)` | Paid/quota | 3 |

**Transnet/shot-cut detection** is used only on media flagged as edited (non-DJI or multi-cut). Ultralytics YOLO (AGPL) and MobileCLIP (research-only) are explicitly banned (R-DJI §D.2).

### 8.2 Caching

All results are keyed by `(fingerprint, analyzer_id, analyzer_version, params_hash)`. Bumping an analyzer version invalidates only that analyzer. LLM results also key on `(provider, model, prompt_version)` and are **never** recomputed automatically.

### 8.3 Frame tools

All frame tools are produced by `aerod-worker.exe` from the best available tier (LRF/proxy for sheets and originals for `get_frames` when `quality:"full"`):

- `contact_sheet(media|timeline-range, n ≤ 16)`: grid JPEG, long edge ≤1568 px, ≤350 KB, with timecode labels burned in. Labels make the model's references traceable.
- `frames(range, fps | count ≤ 8)`
- `thumbnail(t)`
- `preview_render(range, ≤720p)`

### 8.4 Privacy gates

- **Classification:** every tool result containing pixels or audio is an **egress event**. We assume any connected LLM client sends tool results to its cloud; that is true for Claude Code and Codex.
- **Setting:** "Agents may view frames: *Ask once per session* (default) / *Always* / *Never*". Under *Never*, image tools return metadata only plus `code: PRIVACY_BLOCKED`.
- **Visibility:** the Activity panel shows each egress (thumbnail strip, bytes, tool, session) and the top bar shows a small "media sent" indicator for the session.
- Raw media, proxies and original files are **never** sent by any tool. Exports and previews go to disk, never into tool results except as images.

---

## 9. AI: MCP, agents, AI Director

### 9.1 One tool registry, three adapters

`aero-tools` defines each tool **once**: name, description, input/output JSON Schema (schemars, 2020-12), annotations, egress class, task-type allow-lists, and a handler. Handlers call the command layer or queries. The registry is consumed by three adapters:

- **`aero-mcp`:** the rmcp 3.5 server. It speaks 2025-11-25 and 2026-07-28 (VERIFIED R-AI §3.3).
- **`aero-agents`:** the in-app API-key provider loop (Anthropic/OpenAI tool-use calling handlers directly, with no MCP hop).
- **Tests:** a direct harness.

No adapter contains edit logic.

### 9.2 Naming and conventions

- **Names:** `<namespace>_<verb>[_<object>]` in snake_case, e.g. `timeline_trim_clip`. Underscores, not dots: OpenAI-style function names reject `.`, and Codex maps MCP tools onto such names. This is a cross-client safety choice. The brief's namespaces are kept as prefixes.
- **Arguments are IDs, never paths**, except `media_import`. Handles are minted by the server (`drf_`, `job_`, …), matching the 2026-07-28 stateless model (R-AI §3.1).
- **Every result** = `structuredContent` (typed per `outputSchema`) + a ≤3-line text summary for clients that ignore structured content.
- **Errors** are `isError: true` with `{code, message, hint, retryable}`. Hints are written for models ("Clip clp_x has only 12 frames of tail handle; use duration ≤ 24 frames for a centered crossfade or use alignment 'start'").
- **Pagination:** cursor + `limit` (default 50) on all list tools, with compact rows by default and `detail: "full"` opt-in. The size budget is ≤15 k tokens per result, under Claude Code's 25 k cap and Codex's defaults (R-AI §1.3, §2.3).
- **Server `instructions`** (≤512 chars, Codex reads only that much):

  > *AeroDirector edits drone video. Work only through IDs. Start with project_get_overview. Edits go into a draft: draft_create, then timeline_*/effect_*/color_*/audio_* tools, then draft_submit; the user reviews. Long tasks return job_id: use job_wait. Prefer media_search_moments/analysis_get over viewing frames; images leave the user's PC. Times accept {frames}, {tc} or {seconds}. Never invent IDs.*

### 9.3 Tool catalog (MVP = Phase 1b unless marked)

| Tool | Kind | Annotations / notes |
|---|---|---|
| `project_get_overview` | read | `readOnlyHint`. Settings, counts, HEAD rev, open drafts, capabilities summary, privacy mode, budgets left. |
| `media_list` | read | Filters: model, color_profile, fps, resolution, min_duration, rating, flag, labels, analysed, offline. Paged. |
| `media_get` | read | Full card + provenance + telemetry summary + analysis summary. |
| `media_get_telemetry` | read | Range, channels, downsample (≤500 points). |
| `media_get_contact_sheet` | read, **egress** | Image + `resource_link`; n ≤ 16. |
| `media_get_frames` | read, **egress** | ≤8 images per call. |
| `media_search_moments` (P2; keyword-only in MVP) | read | Text query + filters → ranked segments with scores and reasons. |
| `analysis_get` (P2) | read | Segments, labels, scores with provenance. |
| `analysis_run` (P2) | job | Levels L1–L4 only; returns `job_id`, estimate. |
| `timeline_get` | read | `branch|rev`, optional range, `detail: compact|full`. |
| `timeline_lint` | read | Heuristic report: flash frames, clips <0.5 s, jump cuts between similar framing, exposure jumps between neighbours, horizon tilt, missing LUT on log clips, beat misalignment (P4). This is the cheap, non-visual check the preview loop runs first. |
| `effect_list_types` | read | Node registry with param schemas. The model learns what exists instead of guessing. |
| `revision_list`, `revision_diff` | read | Semantic diff between any two revs/drafts. |
| `preview_get_frame` | read, **egress** | Timeline frame of a draft/rev at t; image. |
| `draft_create` | mutate | `base_rev?`, `title`, `intent`. Returns `drf_`. Optional: mutations without `draft_id` use or create the **connection's current draft**. |
| `timeline_add_clip`, `timeline_remove_item`, `timeline_move_item`, `timeline_trim_item`, `timeline_split_item`, `timeline_set_speed`, `timeline_set_speed_ramp` (P2), `timeline_add_marker` | mutate | All take `draft_id?`, `expected_rev?`, TimeArg. `remove_item` has `destructiveHint: true` (destructive to the draft only). |
| `transition_set`, `transition_remove` | mutate | |
| `effect_add`, `effect_remove`, `effect_set_params`, `effect_set_keyframes` | mutate | |
| `color_adjust`, `color_apply_lut` | mutate | Sugar over effect ops; LUTs referenced by `lut_` ID from `project_get_overview.luts`. |
| `audio_add_music`, `audio_set_item` (volume/fades/mute/normalize) | mutate | `audio_detect_beats` is P4 (job). |
| `text_add_title`, `text_set_title` | mutate | |
| `timeline_edit_batch` | mutate | Array of the **same op shapes** as above, applied atomically as one transaction. Fine-grained tools improve model accuracy; the batch saves round trips. Both are generated from one op definition. |
| `draft_submit`, `draft_discard` | mutate | `draft_submit` triggers review UI. In "trusted direct" mode it auto-accepts (still one undo step). |
| `preview_render` | job, **egress** on result | Draft/rev, range, ≤720p, returns `job_id`. The result has a contact sheet image (one frame per cut), the mp4 as `resource_link` (local), and `timeline_lint` output. |
| `render_final` | job, **confirmation** | Accepted **main** revision only (never a draft), preset. Returns `status: awaiting_user_confirmation` unless trusted mode. `_meta["anthropic/requiresUserInteraction"]=true`; Codex per-tool `approval_mode` documented in setup. |
| `media_import` | mutate, **confirmation** | Paths are mapped and validated against agent-allowed roots. Outside them, the in-app confirmation shows the exact list. |
| `media_generate_proxies` | job | |
| `job_status`, `job_wait`, `job_cancel` | read/mutate | `job_wait` long-polls ≤45 s (under Codex's 60 s default tool timeout). |

**Deliberately absent:** any shell/FFmpeg/arbitrary-path tool, file deletion, cache clearing, settings changes, `revision_restore` on main (agents fork a draft from an old rev instead), trusted-mode toggles, and accepting drafts. **Accepting is human-only.**

### 9.4 Transports

- **Default: the `aerodirector-mcp.exe` stdio shim.**
  - The shim connects to `\\.\pipe\AeroDirector.<user-SID>.mcp`. The pipe has a DACL for the owner SID only and `PIPE_REJECT_REMOTE_CLIENTS`.
  - It sends a hello frame (`client_hint`, `env: windows|wsl:<distro>`, shim version). It is otherwise a byte relay with stdio framing.
  - App not running: the shim answers MCP itself with a minimal server exposing one tool, `app_status`, that says *"AeroDirector is not running — start it and retry"*. It does **not** auto-launch the GUI by default (setting: "Launch AeroDirector when an agent connects").
  - Multiple instances: pipe names include the instance number. The shim connects to the most recently focused instance, or uses `--project <id>`.
- **Registration commands** shown in Settings with a Copy button (from R-AI §1.3/§2.3; syntax VERIFIED against installed help):
  - Windows: `claude mcp add --scope user aerodirector -- "C:\Program Files\AeroDirector\aerodirector-mcp.exe"` / `codex mcp add aerodirector -- "C:\…\aerodirector-mcp.exe"`
  - WSL: the same with `/mnt/c/Program Files/AeroDirector/aerodirector-mcp.exe`, generated through `PathMapper` (respecting a non-default `automount.root`).
  - Install path: per-user NSIS installs go to `%LOCALAPPDATA%\Programs\AeroDirector`. The command is generated from the actual path, never hardcoded.
- **Opt-in: loopback Streamable HTTP** on `127.0.0.1:<random>` with a per-install bearer token (stored in Credential Manager) and Origin/Host validation. It's for HTTP-only clients and mirrored-mode WSL. It is never bound to `0.0.0.0` (R-CX §11).
- **Protocol:** rmcp negotiates 2025-11-25 (initialize-based) and 2026-07-28 (stateless, `server/discover`). The CI conformance suite runs both against the shim with `MCP_SDK_GENERATION=v1|v2`-equivalent clients (R-AI §1.3).

### 9.5 Long operations

Everything that can exceed about 5 s is a **job**: an immediate `{job_id, estimate}`, then `job_wait`/`job_status`/`job_cancel`. The MCP Tasks extension is adopted when both CLIs support it (UNVERIFIED today). Our job tools stay as the portable path. Progress also streams into the Activity panel.

### 9.6 AgentProvider abstraction

```rust
#[async_trait]
trait AgentProvider {
    fn id(&self) -> ProviderId;                         // claude_code | codex | anthropic_api | openai_api | local
    async fn check_availability(&self, env: &ExecEnv) -> Availability;  // installed/version/auth/mcp states, separately
    fn capabilities(&self) -> ProviderCaps;            // streaming, resume, images_in_tools, interrupt, structured_out
    async fn run_task(&self, task: TaskSpec, sink: EventSink) -> Result<TaskOutcome>; // streams AgentEvent
    async fn cancel(&self, task: TaskId) -> Result<()>;
    async fn resume_session(&self, s: &SessionBinding) -> Result<()>;
}
enum AgentEvent { Started{session}, Text{delta}, ToolCall{tool,args_digest}, ToolResult{status},
                  Usage{..}, LimitReached{kind}, AuthRequired, Error{kind,msg}, Finished{status} }
```

`ExecEnv`, `ExecutableCandidate`, `SessionBinding`, `McpEndpoint` and `ProcessSupervisor` follow R-CX §9.1. Availability states are tracked **separately**: installed, authenticated, MCP configured, MCP reachable, tool round-trip OK. That backs the brief's status checklist honestly (R-CX §6.4).

**Adapters and their status:**

| Adapter | Mechanism | Status in plan |
|---|---|---|
| `ExternalClient` (Mode A) | No process owned. Activity is attributed via the shim's connection identity. | **Default; Phase 1.** |
| `ClaudeCodeAssisted` (Mode A+) | "Open in Claude Code" launches **interactive** `claude` in Windows Terminal (or the WSL distro) in an app-owned workdir containing an `AGENTS.md`/`CLAUDE.md` project brief and the MCP registration. The user types; it is ordinary interactive use of the unmodified binary. Same for Codex. | Phase 1b. Policy reading: ordinary use (UNVERIFIED interpretation, low risk). |
| `AnthropicApi` / `OpenAiApi` | User-supplied API key in Credential Manager; in-process tool loop over `aero-tools`. Default models are configurable, defaulting to the current Sonnet-class / GPT-class coding models. | Phase 3, fully sanctioned. |
| `ClaudeCodeHeadless` (Mode B) | Spawns the user's unmodified `claude -p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config --mcp-config <shim json> --tools "" --allowedTools "mcp__aerodirector__*" --permission-mode dontAsk` in an app-owned cwd. Never `--bare`; never injects `ANTHROPIC_API_KEY` and warns when it is present (R-AI §1.1–1.2). Flags are feature-detected from `--help`/`system/init.capabilities`. | **Experimental, off by default, hidden behind Settings → Labs**, until Anthropic confirms in writing (R-AI R1). |
| `CodexExec` (Mode B) | Spawns the user's `codex exec --json --sandbox read-only --skip-git-repo-check -C <owned cwd> -c mcp_servers.aerodirector.command=… -c …required=true -` with the prompt on stdin, `exec resume <thread_id>` for continuation (R-CX §5). | Experimental, same gate (R-AI R4). |
| `CodexAppServer` | `codex app-server` over stdio: approvals, interrupt, rate limits. | Deferred until OpenAI removes the "experimental / not for production" wording (R-CX §6.1). |
| `SiwcResponses` | Sign in with ChatGPT → Responses API (or app-server with SIWC token). | **Only if** the product license makes AeroDirector eligible (open question Q1). |
| `Local` | Future. | — |

### 9.7 Mode A vs Mode B policy stance

- **We ship Mode A as the product's subscription story.** It fully satisfies MVP criteria 15–17. No AeroDirector code ever reads, stores, proxies or requests Claude/ChatGPT credentials. Login always happens in the vendor CLI's own flow.
- **Mode B is built** (it is the same adapter contract and the spike is cheap) **but not exposed** except in Labs with an explicit notice ("uses your installed Claude Code; subject to Anthropic's terms; may stop working"), until written confirmation is on file in an ADR.
- **Naming compliance** (R-AI §1.4): the UI says "Uses your installed Claude Code" in plain text. There is no "Claude Code" feature name and no vendor logos as product branding.
- **In-app chat** in Phase 3 is powered by API-key providers and, where policy allows, Mode B/SIWC. The panel works identically for each, because the provider is behind `AgentProvider`.

### 9.8 AI Director panel flow (Phase 3; the review half ships in Phase 1b)

```
User prompt ─► Task classifier (local rules first: keywords + UI context; ambiguous → ask the model to classify
               with a 1-call, read-only budget) ─► TaskSpec{type, budgets, tool allow-list, system prompt template}
           ─► provider.run_task (tools via aero-tools/MCP; draft auto-created)
           ─► stream: assistant text (plan/narration) + Activity rows (✓ searched 42 segments, ✓ created draft
              drf_4n8x, ✓ 14 edits, ✓ preview rendered, ✓ lint: 0 issues)
           ─► draft_submit ─► Review card: semantic diff list, A/B viewer, [Accept] [Discard] [Compare]
              [Ask for changes]
```

**Task types** set the tool allow-list, budgets and template:

| Task type | Tools allowed | Budget defaults | Notes |
|---|---|---|---|
| Footage Search | Read-only metadata/analysis/search; **no images** unless the user asks | 10 calls, 0 images | "best orbit of the church" never triggers full-video reasoning (§54) |
| Edit | Read + draft mutations + lint | 60 calls, 12 images, 1 preview render | |
| Creative Direction / Auto Edit refine | Edit + preview loop | 120 calls, 32 images, **3 preview renders**, 15 min wall | |
| Color Suggestion | Read + color_* + preview_get_frame | 30 calls, 8 images | |
| Effect Creation (P5) | Effect registry + custom WGSL sandbox tools | Separate | |
| Troubleshooting | Diagnostics read tools (logs **redacted**, render settings, capabilities) | 20 calls | §41; no media, no unrelated files |
| Project Analysis | Read + `analysis_run` | 30 calls | |

**Preview loop limits** (§32), enforced **server-side** in `aero-tools` per task/session, independent of the model's goodwill:

- Max preview renders per task (default 3), max images per task, max wall time and max mutations.
- `timeline_lint` must come back clean, or be explicitly acknowledged, before a second `preview_render`.
- A budget hit → the tool returns `BUDGET_EXHAUSTED` with a hint to submit the draft and ask the user.
- The UI shows remaining budgets on the task card and offers "+1 iteration".

### 9.9 Sessions, failover, human control

- **Sessions:** `agent_sessions` stores `{project, provider, env, executable+version, provider_session_id}`. Resume uses the **exact ID** (never `--continue`/`--last`, R-CX §13). Every turn's system prompt says the project state must be re-read through tools; AeroDirector is the source of truth (§52). "New conversation" is always one click away.
- **Failover:** `LimitReached`/`AuthRequired`/`Error` map to a provider status banner: *Claude unavailable — limit reached · [Retry] [Switch to Codex] [Continue manually]*. Drafts and committed revisions are untouched. Switching providers starts the new provider's own session seeded with an **AeroDirector-generated task brief** (user request + draft diff summary + activity summary), never a transcript dump (R-CX §13).
- **Stop:** the task is marked cancelled at the editor boundary *first*, so its later mutations are rejected even if the provider races. Then the provider is cancelled, then the process tree via Job Object / WSL supervisor (R-CX §9.3–9.5).
- **Human confirmation is required for:** `render_final` from any agent, `media_import` outside agent-allowed roots, and accepting drafts (human-only, always). **Trusted mode** (per project, off by default, clearly badged in the top bar) skips confirmation for `render_final` to `exports/` only. It never skips draft acceptance unless "trusted direct" editing is also on.
- **Activity log** (§31): every tool call (name, args digest, status, duration), job, revision and egress, attributed to `provider · env · session · task`. Actions and results are shown; model reasoning is not displayed. Arguments are digests in the persistent log, and full arguments are kept in a 7-day local debug log for diagnostics.

### 9.10 Custom shader effects (Phase 5, designed now so the graph allows it)

The pipeline: AI writes WGSL against a fixed entry-point template (`fn effect(uv, src: texture, params: Params) -> vec4f`) → **naga** parse + validate + a structural allow-list (no storage buffers, no atomics, bounded loops via a static iteration cap or loop-unroll check, ≤N instructions) → compile in `aerod-worker.exe` → render a 3 s preview with a GPU timeout and device-loss containment (worker crash ≠ app crash) → the user approves → saved as `custom.<hash>@1` with its source in the project. Custom shaders never run in the UI process until approved, and after approval still run in the shared compositor only with the validated module.

---

## 10. Windows / WSL environment, dev workflow, packaging

### 10.1 Runtime environment abstraction (`aero-platform`)

- **`ExecEnv = NativeWindows | Wsl { distro, user }`.** It is chosen *before* auth checks. A saved session never silently switches env or binary (R-CX §3).
- **`PathMapper`** is the only place paths cross environments:
  - Drive paths map as `X:\…` ↔ `<automount.root>/x/…`, reading `/etc/wsl.conf` once per distro.
  - `\\wsl.localhost\<distro>\…` and `\\wsl$\…` ↔ distro-native paths, with distro identity carried alongside.
  - Fallback is `wslpath` executed inside the target distro.
  - Ambiguity is a hard error. Canonical editor paths are always Windows-native; mapping happens only at agent and transport boundaries (R-AI §4.2, R-CX §10.1).
- **`ProcessSupervisor`** spawns processes with an argv array, `CREATE_SUSPENDED` → assign to a kill-on-close Job Object → resume. Handle inheritance is restricted to stdio. stdout and stderr are drained concurrently with bounded line sizes and UTF-8 incremental decoding; `wsl.exe` management output is decoded as UTF-16LE (R-CX §9.3, §9.5). For WSL agent processes, `aerod-wsl-supervisor` (static musl Rust binary shipped in the install dir, launched via `wsl.exe -d <distro> -e /mnt/c/…/aerod-wsl-supervisor`) owns a process group and implements graceful-then-forced termination (R-CX §9.4). This is used only for Mode B.
- **MCP transport** for WSL clients is the same shim via interop. `WSLInterop` is checked; if interop is disabled, setup says so and offers HTTP only if mirrored mode is detected.
- **Agent workdirs** live under `%LOCALAPPDATA%\AeroDirector\agent-workdirs\<session>`, never in footage folders. This stops repo hooks or a stray `.mcp.json` from being executed (R-AI §1.2 ⚠).

### 10.2 Development workflow

- **Repository location (decision, executed as Phase 0 task S0):** the canonical clone moves to **`C:\dev\aerodirector`**, a Windows NTFS path **outside Nextcloud**.
  - Windows builds (`cargo.exe`, `node.exe`, Tauri bundler) run there natively, at native speed.
  - Agents in WSL edit it via `/mnt/c/dev/aerodirector`.
  - Large `target/`, `node_modules/` and fixture trees then never fight with Nextcloud sync (R-PV §8.1).
  - The current Nextcloud folder keeps planning docs until migration, then becomes a plain clone or is retired.
- **Two build lanes:**
  1. **Windows lane (authoritative):** `scripts/win.sh <cmd>` from WSL wraps `pwsh.exe -NoProfile -Command "cd C:\dev\aerodirector; <cmd>"` for `cargo build/test`, `pnpm tauri dev`, `pnpm tauri build`. All GPU/preview/integration tests and every acceptance gate run here.
  2. **WSL lane (fast, optional):** Linux `cargo test -p aero-model -p aero-edit -p aero-dji -p aero-tools` with `CARGO_TARGET_DIR=~/.cache/aerod-target` (ext4). Pure crates only. It never builds the Tauri app or links FFmpeg in Linux.
  - Separate `node_modules`/`target` per OS, never shared. `.gitattributes` enforces LF in source with CRLF only for `.ps1`/`.cmd`.
- **Toolchain to install on Windows (S0):** Rust MSVC stable (pinned via `rust-toolchain.toml`), VS 2022 Build Tools + Windows SDK, Node LTS (already v24) + pnpm, LLVM/clang (bindgen), NSIS (via the Tauri bundler), the FFmpeg LGPL dev package (headers + import libs + DLLs) under `third_party/ffmpeg/<version>/`, and `cargo-nextest`.
- **Debugging:**
  - Rust: VS Code + CodeLLDB or the cppvsdbg (MSVC) launch config on Windows.
  - UI: WebView2 DevTools.
  - GPU: PIX for D3D12 captures of the wgpu compositor, plus the D3D12 debug layer in debug builds.
  - Tracing: Chrome trace export from `tracing` spans for frame timing.
- **Cross-compilation** (`cargo-xwin`) is **not** used for app builds (R-PV §8.1: "last resort"). It is kept only for compile-checking pure crates if useful.
- **CI:** GitHub Actions `windows-2025` (or current) runs build, unit/integration tests in software paths (no GPU), the NSIS bundle and the license audit. A **self-hosted runner on this RTX 5060 + UHD laptop** (opt-in, manual trigger) runs the GPU gates (G4–G10, G13). An Ubuntu job runs pure crates + `cargo-fuzz` smoke.

### 10.3 Packaging, signing, updates

- **Installer:** Tauri **NSIS**, per-user (no admin), WebView2 **Evergreen bootstrapper** with a declared minimum runtime version and an offline-installer variant (R-PV §8.2). MSI (WiX) is deferred until an enterprise need appears; it requires a Windows build host anyway.
- **Bundled binaries:** `aerod-worker.exe`, `aerodirector-mcp.exe`, `aerod-wsl-supervisor` (ELF, data file), FFmpeg LGPL shared DLLs + `ffmpeg.exe`/`ffprobe.exe` (as `externalBin`/resources; explicit paths, never PATH), ONNX runtime DLLs (Phase 2), fonts (OFL), and a `THIRD_PARTY_NOTICES` + FFmpeg source/build manifest.
- **HEVC decode dependency:** our FFmpeg software/D3D11VA HEVC decode does **not** depend on the Microsoft HEVC Video Extension (that's a WebView2/Media Foundation concern, R-PV §3.1). Only `hevc_mf` encode would. This is a quiet but important benefit of native decode.
- **Signing readiness:** stable publisher/product identity (`AeroDirector`, a non-DJI publisher name). Tauri `signCommand` hook to a cloud signing provider (Azure Artifact/Trusted Signing preferred over a self-held EV key), SHA-256 + RFC 3161 timestamps, all `.exe`/`.dll` we build signed, SignTool verification in CI. Unsigned builds are watermarked "Dev build" in the title bar.
- **Updates:** later (Phase 3+), via the Tauri updater with signed manifests, off by default for Labs builds.

---

## 11. Security, observability, testing

### 11.1 Threat model and controls

| Threat | Control |
|---|---|
| Agent misbehaviour / prompt injection (including text inside SRT, filenames, titles) | No shell/path/FFmpeg tools; ID-based args; drafts + human accept; server-side budgets; destructive operations absent; untrusted strings returned in clearly typed data fields, never concatenated into server instructions; annotations treated as hints only, all policy enforced server-side (R-AI §3.2). |
| Other local processes driving MCP | Pipe DACL = owner SID + `PIPE_REJECT_REMOTE_CLIENTS`; HTTP off by default, and when on: token + Origin/Host checks + 127.0.0.1 only. |
| Malformed or malicious media | Probe/decode of untrusted files in per-job workers; bounded reads; fuzzed SRT/djmd parsers; FFmpeg `file:` prefix + protocol whitelist; worker crash surfaces as a typed job error. |
| Path traversal, ADS, device paths, junction tricks | fs-guard (§5.6) for every write; `media_import` path validation after `PathMapper` + canonicalization + allowed-roots check. |
| Command injection | No shell anywhere; argv arrays; typed FFmpeg builders; prompts to agent CLIs via stdin, never argv; `.cmd` shims not executed without a tested quoting path (R-CX §9.2). |
| Source overwrite / accidental deletion | §5.6 guarantees + test. |
| Unsafe generated shaders | §9.10 naga validation + worker isolation + approval. |
| Secrets | API keys and HTTP token in Windows Credential Manager; never logged; `claude auth status` parsed for 3 fields only, the rest dropped (R-AI R12); no credential files read, ever (CI grep for `.credentials.json`/`auth.json` path literals). |
| Tauri IPC surface | Capabilities allow-list, strict CSP, no remote URLs, no `shell`/`fs` plugin to JS. |

### 11.2 Observability

- `tracing` with JSON logs to `%LOCALAPPDATA%\AeroDirector\logs` (daily rotation, 14 days). Spans for commands, jobs, MCP calls, render-plan compile, frame timing (sampled).
- Per-job logs in `project/logs/`: full FFmpeg argv, libav options, stderr (bounded), render plan hash, timings.
- Activity table (§9.9) is the user-visible AI log. Provider calls are logged **at metadata level** (provider, env, session, tokens/usage if reported, status, durations); prompts are not logged by default.
- **Diagnostics export:** a zip of logs, capabilities, version inventory, settings (redacted) and optionally the project DB without media paths (paths hashed unless the user opts in). The user saves it; nothing is uploaded. "Ask AI to diagnose" (Phase 3) gives an agent **only** this redacted bundle through Troubleshooting tools.
- Local crash dumps (minidump on panic/abort) stay local and can be attached to a diagnostics export.

### 11.3 Testing strategy

| Layer | What | How |
|---|---|---|
| Unit (pure crates, both lanes) | Flicks/rational math, time_map integrals, trim/split/ripple boundaries, op apply∘inverse = identity, replay/conflict detection, schema migrations, SRT tokenizer per family, color cascade, PathMapper round-trips (spaces, Slovak diacritics, `\\wsl.localhost`, custom automount), tool schema snapshots | `cargo nextest`; **proptest** for random op sequences (invariants: no V1 overlaps, src ranges within media, undo/redo restores identical snapshot hash); **insta** snapshots for schemas/render plans/diffs |
| Fuzz | SRT, djmd, `.cube`, project JSON import | cargo-fuzz in CI smoke (60 s each), longer nightly |
| Integration (Windows, no GPU) | Probe, proxy, filmstrip, waveform via software paths; export via `h264_mf`; project kill-9 durability loop (1 000 random kills during writes → DB opens, HEAD consistent, no lost acked txn); never-touch-source test; MCP conformance (both protocol revisions) through the real shim + named pipe using an rmcp client | nextest with `#[ignore]`-gated heavy suites |
| GPU gates (self-hosted) | R-PV G4–G11, G13 on fixtures; parity (G9) golden-frame comparisons with tolerance | Scheduled + manual |
| Agent E2E (manual/nightly opt-in, consumes the user's subscription) | Scripted tasks via real Claude Code and Codex, Windows and WSL: "list media → build 5-clip draft → submit"; budget enforcement; cancel | Recorded as artifacts; never in public CI |
| UI | Component tests (Vitest + Testing Library); timeline interactions and undo/redo with mocked IPC (Playwright against Vite + a Tauri IPC mock); a smoke E2E on the real app via `tauri-driver` WebDriver on Windows | |

**Fixtures:**

- `tools/fixtures` generates **synthetic media** deterministically: frames with a **binary barcode of the frame index** (decoded by tests for frame identity), color ramps/charts, audio clicks aligned to flashes, 29.97/59.94/VFR/edit-list/`moov`-at-end variants, H.264 8-bit and HEVC Main10 (encoded by our FFmpeg build), and synthetic SRT files in each family layout (authored by us, no DJI content). The generator pipes raw frames into FFmpeg, so drawtext/freetype are not needed.
- **Private DJI corpus:** stored outside the repo (path via env `AERO_DJI_CORPUS`), one clip per model × color mode × codec × SRT on/off, plus LRFs. Expected-metadata JSON files live in a private companion repo. Tests skip with a clear message when the corpus is absent.

---

## 12. UI / UX

### 12.1 Screens

| Screen | Purpose | Phase |
|---|---|---|
| **Welcome** | New / Open / Recent (with offline-media warnings), AI setup entry | 1 |
| **Ingest summary** (sheet after import) | "12 clips · 28 min · 4K/50 · H.265 10-bit · D-Log M" → [Generate proxies ✓ recommended] [Analyse footage] (P2) · LUT prompt per detected model | 1 |
| **Review workspace** | Large viewer, filmstrip scrubber, rating/flag/in-out/markers by keyboard, AI labels beside manual ratings | 1b (AI labels in P2) |
| **Edit workspace** (main) | Layout below | 1 |
| **Export dialog** | Presets, validated encoder, estimate, destination, [Export] · progress in the Tasks drawer | 1 |
| **Settings** | General · Storage & Cache · **Video Engine** (capabilities table, proxy defaults) · **AI Providers** (Claude Code / Codex per env: installed / signed in / MCP configured / MCP reachable / tool round-trip, plus [Copy setup command] [Test] [Open in terminal]) · Privacy · Shortcuts · Labs | 1 |
| **AI Director panel** | Review/Activity in P1b; chat in P3 | 1b/3 |
| **Auto Edit wizard** | Style, duration, aspect, music → draft | 4 |

### 12.2 Edit workspace layout

```
┌───────────────────────────────────────────────────────────────────────────────────────────────┐
│ ◰ Iceland 2026 ▾   ✓ Saved   ↶ ↷   [Review|Edit|Color*|Export]   ● Claude (WSL) idle   ⧗ 2 tasks   Export ▸ │
├───────────────┬───────────────────────────────────────────────────────┬───────────────────────┤
│ Media Project │                                                       │ Clip │Color│Audio│FX│AI│
│ Music Effects │                 NATIVE PREVIEW SURFACE                │                       │
│ Transitions   │   (child HWND; overlays drawn by compositor:          │  context inspector    │
│ Titles Telem. │    safe areas, horizon, telemetry HUD, clipping)      │                       │
│               │  ─────────────────────────────────────────────────    │  AI tab: drafts,      │
│ [media cards] │   ◀◀ ◀ ▶ ▶▶  00:01:12:05 / 00:02:30:00  Proxy 720p ▾  │  activity, review     │
├───────────────┴───────────────────────────────────────────────────────┴───────────────────────┤
│ T1 ▭▭ Title                                                                                    │
│ V2 ░░░░░▓▓▓▓▓░░░░░                                                     (free placement)        │
│ V1 ▓▓▓▓▓▓|▓▓▓▓▓▓▓▓|▓▓▓▓▓|▓▓▓▓▓▓▓▓▓▓|▓▓▓  ◆ markers  ⚡ speed  ƒ fx  ✦ AI-changed (amber)   │
│ A1 ∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿ music · beat ticks (P4)                                   │
│ A2 / A3                                                                                       │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Preview surface and DOM overlap rule:**

- Nothing in the DOM is designed to overlap the monitor rect: menus open away from it and the inspector never floats over it.
- When a modal *must* cover it (export dialog, settings), the core captures the current frame. The DOM shows it as an `<img>` in the monitor rect, and the native surface is hidden for the modal's lifetime (the "freeze-frame swap").
- This avoids airspace bugs without transparency tricks (R-PV §4.3 option 1).

### 12.3 Timeline behaviours

- **V1 is magnetic** (no gaps; ripple insert/delete/trim by default). V2, T1 and audio are free tracks (overwrite semantics). Alt toggles ripple on any edit.
- **Snapping** (N toggles) to playhead, item edges, markers and (P4) beats. Snap targets are highlighted, with ±8 px screen tolerance.
- **Trim handles** show remaining source handles as a faint extension. Hard limits come from media length; transitions need handles and say so.
- **Selection:** click, Shift-range, Ctrl-toggle, marquee. Copy/paste keeps relative offsets and pastes at the playhead.
- **Indicators:** speed badge (`0.5×`, ramp icon), fx badge, LUT/color dot, offline (red hatch), proxy tier dot, ✦ AI-origin (amber corner, with tooltip "from draft drf_4n8x · Claude"). Draft-compare overlay: amber outline = changed, ghost = removed, + = added.
- **Zoom:** Ctrl+wheel / `+` `-` / `Z` fit, anchored at the cursor. Thumbnail density adapts. Waveforms come from the peak pyramid level matching the zoom.

### 12.4 Keyboard

| Key | Action |
|---|---|
| Space | Play/pause |
| J / K / L | Reverse / stop / forward (repeat = 2×, 4×) |
| ← / → | 1 frame |
| Shift+← / Shift+→ | 1 s |
| ↑ / ↓ | Previous/next edit |
| I / O | In/out |
| S | Split at playhead (selected or all tracks under playhead) |
| Delete | Lift (ripple on V1) |
| Shift+Delete | Ripple delete |
| M | Marker |
| N | Snapping |
| `+` / `-` / Z | Zoom / fit |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+C / V / X / D | Copy / paste / cut / duplicate |
| 1–5, P, X, U | Rate, pick, reject, unflag (Review) |

All shortcuts live in one keymap file and are configurable later.

### 12.5 Visual identity direction

Original, restrained and "camera-monitor technical". Not DJI-derived: no DJI fonts, icons, logos or exact colors.

- **Palette:**

  | Role | Color |
  |---|---|
  | Background | `#0D0E10` |
  | Panels | `#15171A` / `#1B1E22` |
  | Hairlines | `#2A2E33` |
  | Text | `#E8EAED` |
  | Secondary text | `#9AA1A9` |
  | Single accent "Horizon" (selection, playhead, focus) | `#5BB8E8` |
  | AI-change accent (drafts, AI badges) | Muted amber `#D9A441` |
  | Error | `#E5484D` |
  | Clip colors | Desaturated by media type |

  No gradients except the subtle viewer vignette; no glass.
- **Type:** Inter (UI), with **JetBrains Mono** for timecode/telemetry/metadata values (tabular figures). Fonts are bundled locally (OFL), not loaded from a CDN, so the app works offline.
- **Iconography:** Lucide (ISC) baseline + about 12 custom drone/camera glyphs (orbit, reveal, top-down, LUT, proxy, telemetry) drawn in the same 1.5 px stroke.
- **Motion:** 120–160 ms ease-out for panels; no decorative animation. The playhead and meters are the only constantly moving elements.
- **Telemetry HUD:** monospace, letter-spaced labels (`ALT 84 m  SPD 12.4 m/s  DIST 425 m`), drawn by the compositor as a monitor overlay, togglable, and never baked unless added as a title overlay (P5).
- **Logo direction:** an abstract corner-bracket camera frame with a horizon line, where a flight arc crosses the horizon and terminates in a play-triangle negative space. Monochrome-first.

---

## 13. Phased roadmap

**Revisions to the brief's phases (⚑ DEVIATION, argued):**

1. MCP and Mode A move from Phase 3 → **Phase 1**. They're cheap once the command layer exists, required for MVP, and an excellent test harness.
2. Drafts and review UI move to Phase 1b, because they are part of "AI edits reversible".
3. DJI L0 metadata and the color cascade move to Phase 1, because media cards and LUT defaults need them.
4. Speed ramps (engine) move to Phase 1, ramp UI to Phase 2.
5. Beat detection moves to Phase 4 (with Auto Edit, its consumer).

### Phase 0 — Spikes (gated; throwaway code in `tools/spikes/`)

| # | Spike | Pass criteria (all measurable) | Fail → consequence |
|---|---|---|---|
| **S0** | Toolchain & skeleton | Repo at `C:\dev\aerodirector`; Windows Rust MSVC + Node + Tauri 2.12.x pinned; `win.sh` lane works from WSL; NSIS installer of an empty Tauri app installs/runs/uninstalls on a clean Win11 VM without dev PATH (R-PV G1, G14 subset); WebView2 missing/old handled. | Blocks everything; fix the environment. |
| **S1** | LGPL FFmpeg + Rust FFI | Obtain/build FFmpeg 9.0.x **LGPL shared** with NVENC/QSV/AMF/MF/D3D11VA; `-buildconf` has no gpl/nonfree; `ffmpeg-next` 9 decodes frame N of an HEVC Main10 fixture via d3d11va **and** software with barcode-verified identity; artifact license record written (G15 subset). | If no suitable prebuilt exists, build our own in CI (adds ~1 week); if `ffmpeg-next` blocks hwctx, use an in-house bindgen layer. |
| **S2** | Preview: wgpu compositor in child HWND | Single-stream 1080p60 proxy and 4K60 HEVC Main10 original (CPU transfer) for 10 min each: missed output frames ≤0.5%, no stall >100 ms (G4). 200 random seeks: **100% frame identity**, warm p95 ≤100 ms proxy / ≤300 ms 4K original (G5). Geometry: 100 resizes at 100/125/150/200% DPI, rect error ≤1 px, freeze-frame swap works (G6). Memory bounds (G11). | Fail G4 on originals only → acceptable (proxy-first); fail on proxies → try the D3D11 compositor (S2b); fail G6 → transparent-WebView layering, then separate window. |
| **S3** | Two-stream timeline + parity | Two proxy decoders + crossfade + transform + basic color + 33³ LUT + ramp 0.25→2× + one title + audio at 1080p60: composite p95 ≤8 ms, missed ≤0.5% / 10 min, edit→visible ≤100 ms (G8). Offscreen export of the same plan from **originals** vs preview path at 1080p over 100 frames: mean abs ≤1/255, p99 ≤3/255, exact boundary frames (G9). Ramp PTS within 0.5 frame of analytic; A/V sync ±20 ms over 10 min (G10). WARP adapter renders a correct frame (no-GPU fallback). | G9 fail → find and fix the divergence (same code path should match); if unfixable on a backend, document per-backend tolerance. G8 fail → reduce live set, cached sections for the rest (R-PV §6.2). |
| **S4** | Capability detection + export | §6.5 algorithm on this machine: NVENC/QSV pass with real MP4 + ffprobe + decode verification at 1080p and 4K; AMF correctly marked failed; `h264_mf` software export passes; a 3-min 4K30 HEVC Main10 export from the compositor via NVENC completes with correct frame count/bit depth/PTS and A/V duration mismatch ≤1 frame (G13). | MF fails → OpenH264 (BSD, Cisco binary) evaluation; still failing → raise to owner (GPL profile question). |
| **S5** | MCP shim end-to-end | rmcp server in a Tauri test app + named pipe (owner DACL) + `aerodirector-mcp.exe`; registered via `claude mcp add` and `codex mcp add` from **Windows and WSL** (4 combinations); tools/list, a mutation into a draft, an image result (Claude verified; Codex measured), app-not-running message, `job_wait` under 60 s; protocol 2025-11-25 and 2026-07-28 both negotiate (R-AI S2/S6). | WSL interop shim fails → HTTP via mirrored mode as documented alternative; image results unsupported in Codex → `resource_link` + text fallback. |
| **S6** | Agent bridges (Mode B, Labs) + process control | Claude `-p stream-json` locked down (`--tools "" --strict-mcp-config --allowedTools mcp__aerodirector__*`) sees only our tools; Codex `exec --json` with `-c mcp_servers…`; auth-detection matrix (logged in/out/API key) parsed without reading credential files (R-AI S1); cancel: native Job Object kills the tree ≤2 s; WSL supervisor kills the Linux group ≤2 s without touching other WSL work (R-CX §14.6); `ANTHROPIC_API_KEY` presence detected and warned. | Mode B stays off; Mode A unaffected. |
| **S7** | DJI corpus & extractors | Corpus collected (≥1 clip per available model × color mode × SRT on/off + LRF). On it: model detected 100%; color profile correct on 100% of clips with SRT or populated djmd, and heuristic accuracy reported for the rest; SRT families parsed 100% without panics; LRF validity rule correctly classifies 100%; djmd decode of GPS/alt for every corpus model or ExifTool fallback documented. | Gaps become documented model-support matrix rows, not blockers. |
| **S8** | Store durability | Prototype actor + SQLite WAL: 1 000 forced kills during random op streams → DB opens, `quick_check` ok, no acknowledged transaction lost; command p95 ≤5 ms with 500-item timeline. | Tune pragmas / move commits to a dedicated thread. |
| **S9** | WebView2 capability matrix (diagnostic) | Record `<video>`/WebCodecs/MediaCapabilities/WebGPU results for H.264/HEVC 8/10-bit in the packaged app (G3). Informs only the fallback ranking. | No consequence for the primary plan. |
| **S10** | Policy (non-technical) | Written questions sent to Anthropic (Mode B) and OpenAI (SIWC eligibility; spawning user `codex`). Answers recorded in an ADR. | Mode B remains Labs-only. |

**Phase 0 exit:** S0–S5, S7 and S8 pass (or have accepted documented fallbacks); S6 passes or Mode B is formally deferred; ADRs written.

### Phase 1a — Headless editor core (an editor you can drive by MCP before the UI exists)

`aero-model/edit/project/media/dji/ffmpeg/jobs/tools/mcp/platform` crates; probe + DJI L0 + fingerprint + relink; proxies/LRF/filmstrips/waveforms jobs; capability detection; command layer + drafts; MCP Mode A; a minimal Tauri shell with media list, job panel and settings → AI Providers.

**Exit:** Claude Code and Codex (Windows + WSL) import nothing new but can list media, build a 10-clip draft via tools, and `timeline_get` shows it; kill-9 durability test green; never-touch-source test green.

### Phase 1b — Editor MVP

Preview engine in-app; timeline UI; trim/split/ripple/move/copy/markers/snap/zoom; constant speed + high-fps conform; transitions (cut/crossfade/dips); basic color + LUT library + profile defaults; titles (minimal); music + normalize; export presets; undo/redo; draft review/accept/compare UI; Activity panel; privacy egress; "Open in Claude Code / Codex" assisted launch; NSIS installer.

### Phase 2 — Drone intelligence

L1–L4 analysis, SigLIP search, `media_search_moments`, Review mode AI labels, telemetry track UI (graphs under the viewer), speed-ramp UI, OTIO export, more DJI model coverage.

### Phase 3 — AI Director in-app

Chat panel, task types/budgets UI, API-key providers, Mode B (if confirmed), SIWC (if eligible), preview loop with lint, failover UX, "Ask AI to diagnose", updater.

### Phase 4 — Auto Edit

Rust DSP beat/downbeat/section detection (librosa-style reimplementation, R-DJI §C.4), optional Beat This! ONNX, deterministic style planners (Cinematic, Travel, Landscape, Action, FPV, Real Estate, Social) that build drafts from segments + beats, then optional agent refinement. Vertical: keyframed crop + blurred background + subject-aware crop via L3 saliency.

### Phase 5 — Advanced effects

Graph UI beyond chains, keyframe curve editor, additional nodes, transitions (zoom/whip/motion), custom WGSL sandbox, AI effect generation.

### Phase 6 — Advanced drone

Telemetry overlays (burned), flight route map (MapLibre), Gyroflow interop for stabilization, HDR (HLG) export, grade-in-log, optical-flow retiming, AV1, scopes.

### MVP acceptance criteria (brief §60, made measurable; run on this machine + one clean Win11 VM + one AMD or Intel-only machine)

| # | Criterion | Measure |
|---|---|---|
| 1 | Windows desktop app | NSIS per-user install on a clean Win11 x64 VM with no dev tools; launches <3 s warm. |
| 2 | Create project | Create, close and reopen; manifest + DB valid. |
| 3 | Import real DJI H.264/H.265 | Corpus import of ≥50 clips / ≥100 GB: cards visible ≤1 s each from LRF/thumb; probe+L0 ≤1 s/clip p95 (excluding the full-telemetry background job); 0 source bytes changed. |
| 4 | Useful metadata | Model, resolution, fps, codec, bit depth, color profile (with provenance), duration, telemetry presence correct on 100% of corpus clips with SRT/djmd. |
| 5 | Proxies | 720p proxies at ≥8× realtime per stream on the NVENC route for 4K HEVC sources (target; S4 measures); cancel ≤2 s; proxy frame-count/PTS verification passes 100%. |
| 6 | Smooth preview | 2-track 1080p preview with crossfade/LUT/color for 10 min: missed frames ≤0.5%; scrub p95 ≤100 ms on proxies. |
| 7 | Place clips | Drag from media / AI tool; frame-accurate placement. |
| 8 | Trim/split/reorder | Property tests + UI tests; ripple semantics on V1; 0 off-by-one in barcode-verified exports. |
| 9 | Music | Add, trim, fade, volume, normalize to −14 LUFS ±0.5. |
| 10 | Transitions | Cut/crossfade/dip black/white with handle validation. |
| 11 | Color/LUT | Basic sliders + `.cube` at intensity; D-Log M default LUT from the library; preview vs export within G9 tolerance. |
| 12 | Hardware export | NVENC/QSV/AMF where validated; software `h264_mf` everywhere; export log written; presets produce the declared codec/size/bit depth (ffprobe-verified). |
| 13 | Save/reopen | Snapshot hash identical after reopen; kill-9 loses no acknowledged edit. |
| 14 | MCP | Shim + pipe; both protocol revisions; conformance suite green. |
| 15 | Claude Code inspects & edits | Scripted task from Windows **and** WSL produces a draft; user accepts; undo reverts it in one step. |
| 16 | Codex inspects & edits | Same as 15. |
| 17 | Subscription-friendly | Mode A works with only the vendor CLI login; no API key anywhere; no credential file read (CI grep + runtime audit). |
| 18 | Reversible AI | Every agent change is in a draft or a grouped revision; agent `render_final` requires confirmation; budgets enforced server-side. |

---

## 14. Risks, open questions, ADRs

### 14.1 Risky assumptions (each with its test)

| # | Assumption | Why risky | Decided by |
|---|---|---|---|
| A1 | A wgpu compositor fed by CPU-transferred proxy frames meets G4/G8 in a child HWND under Tauri | Unmeasured; WebView2 + child HWND z-order/DPI interplay | S2/S3 |
| A2 | Same-code preview/export yields ≤1/255 mean error, including WARP and different vendors | GPU float differences; f16 precision | S3 (G9), later on AMD/Intel |
| A3 | An LGPL FFmpeg 9.0.x build with all needed hw routes exists or is cheaply buildable | Ecosystem/build effort | S1 |
| A4 | `h264_mf` is an adequate software export/proxy fallback | Quality/robustness of the MF encoder unknown | S4 |
| A5 | Proxy-first preview is acceptable to users (original playback is a stretch) | Pros may want Proxy Off at 4K | Phase 1b user test; G7 interop later |
| A6 | Agents produce good edits through ~30 typed tools without vision on every step | Model behaviour | S5 + Phase 1a scripted tasks |
| A7 | Draft replay rarely conflicts in practice | Users edit while agents work | Phase 1b telemetry (local) + UX test |
| A8 | DJI djmd per-model schemas are decodable without ExifTool for the main models | Undocumented, per-model protobufs | S7 |
| A9 | D-Log M official LUT + display-referred pipeline gives grades users accept | No published curve; 8-bit proxy banding | S7 corpus + golden frames vs Resolve |
| A10 | Mode A alone is a satisfying "subscription" story for MVP | In-app chat expectation in the brief | Owner Q2 |
| A11 | Codex handles image tool results | UNVERIFIED (R-AI R6) | S5 |
| A12 | The stdio shim through WSL interop is robust (latency, large image frames, disconnects) | Only `findstr` echo verified | S5 |
| A13 | Fingerprint (3 × 1 MiB + size) never collides within a user's library | DJI files have similar headers | Fingerprint includes middle chunk + duration; collision triggers fall back to full BLAKE3 |

### 14.2 Open questions that materially change direction (for the human)

1. **Q1 — Product license and business model** (open-source / free personal / paid closed-source)? This decides the FFmpeg `gpl` profile availability (x264/x265), OpenAI SIWC eligibility for in-app Codex, and whether some research-licensed models are even considerable. *The design works either way; only the shipped feature set differs.*
2. **Q2 — Is Mode A (+ assisted "Open in Claude Code/Codex") an acceptable subscription story for MVP**, with in-app chat arriving in Phase 3 via API keys and, if vendors confirm, Mode B?
3. **Q3 — Who supplies the private DJI sample corpus**, and which models are must-support for MVP? (S7 cannot pass without it.)

(The repository move out of Nextcloud to `C:\dev\aerodirector` is treated as a decision, not a question. Veto it if the synced location is required.)

### 14.3 Decisions explicitly rejected

- **WebView `<video>`/WebCodecs as the primary preview:** codec/HEVC extension dependence, no frame authority, export parity impossible (R-PV §3).
- **libmpv as primary:** strong player, wrong foundation for a compositor; GPL by default (R-PV §4.1). It is kept as a documented last-resort fallback.
- **GStreamer/GES:** credible, but plugin/licensing distribution weight and opaque format negotiation; it re-enters only if S2/S3 fail hard.
- **FFmpeg filter graphs as the export engine:** divergence from preview (R-PV §6.1).
- **Electron or Qt shell:** Tauri passes the brief's needs once preview is native; shell choice does not remove the engine work.
- **Remotion for titles:** company license (R-DJI §C.1).
- **OpenCV in v1:** large dependency for what L1 needs.
- **Node.js MCP shim:** rmcp in Rust everywhere.
- **Loopback HTTP as default MCP transport:** WSL NAT (VERIFIED).
- **Event sourcing without snapshots / snapshots without ops:** see §3.3.
- **Floats for time:** see §4.1.

### 14.4 ADR list (titles + one-line decisions)

| ADR | Title | Decision |
|---|---|---|
| 0001 | Desktop shell | Tauri 2 (pinned 2.12.x) with a React/TS UI; preview is native, not WebView. |
| 0002 | Single command layer | All mutations are typed Commands → invertible Ops through one single-writer ProjectActor; UI, MCP, agents and tests are clients. |
| 0003 | Time representation | `i64` flicks timeline time; rational sequence rates; exact rational media conversion with one rounding rule. |
| 0004 | Revisions & drafts | Op log + periodic snapshots; branches; AI edits only in drafts; accept = fast-forward or replay as one undo step. |
| 0005 | Project storage | Project folder with SQLite WAL as the single source of truth; JSON snapshots in the DB; global content-addressed media cache. |
| 0006 | Never-touch-source | fs-guard is the only write API; read-only shared handles; tested invariant. |
| 0007 | Preview engine | Native FFmpeg decode + wgpu/WGSL compositor + audio-clock scheduler, proxy-first; D3D11 compositor is the gated fallback. |
| 0008 | Preview surface | Opaque child HWND + compositor-drawn overlays + freeze-frame swap; fallbacks: transparent-WebView layering, separate window. |
| 0009 | Render parity | One render plan + one compositor for preview and export; measured G9 tolerance; approximate-color badge for 8-bit proxies of 10-bit log. |
| 0010 | FFmpeg integration & license | LGPL shared FFmpeg 9.0.x DLLs linked via ffmpeg-next + pinned `ffmpeg.exe`/`ffprobe.exe` for transcode jobs; optional `gpl` build profile. |
| 0011 | Batch work isolation | Per-job worker processes under Job Objects; scheduler with priorities and resource classes incl. per-volume IO. |
| 0012 | Hardware capability detection | Real encode → mux → probe → decode validation per route, keyed by FFmpeg hash/adapter/driver; unknown ≠ failed. |
| 0013 | Proxies | LRF instant tier when validated; H.264 short-GOP (HEVC Main10 for log when hw-validated); PTS-verified; never graded. |
| 0014 | Color pipeline v1 | Display-referred Rec.709 f16 working space; per-profile input transforms; own `.cube` tetrahedral LUT; no bundled DJI LUTs. |
| 0015 | DJI metadata | Static extractor plugins emitting claims with confidence and provenance; djmd via prost (telemetry-parser schemas); ExifTool optional sidecar. |
| 0016 | Footage intelligence | Local hierarchical L0–L4 (telemetry-first movement, SigLIP 2 via ort/DirectML); LLM vision only on demand; fingerprint-keyed cache. |
| 0017 | MCP tool design | One tool registry; snake_case namespaced names; ID-based args; drafts; jobs for >5 s; server-enforced budgets; no shell/path tools. |
| 0018 | MCP transport | stdio shim → per-user named pipe default (Windows + WSL); loopback HTTP opt-in; rmcp with 2025-11-25 + 2026-07-28. |
| 0019 | Claude integration | Mode A default + assisted interactive launch; headless `claude -p` only in Labs pending Anthropic's written confirmation; never touch credentials. |
| 0020 | Codex integration | Mode A default; `codex exec --json` in Labs; app-server deferred (experimental); SIWC only if eligible. |
| 0021 | Agent provider abstraction | `AgentProvider` trait + `ExecEnv`/`PathMapper`/`ProcessSupervisor`; AeroDirector is the source of truth; sessions resumed by exact ID. |
| 0022 | Human control | Accepting drafts is human-only; agent `render_final`/out-of-root import need confirmation; trusted mode is per-project, badged, limited. |
| 0023 | Privacy | Pixel-returning tools are egress events with a ledger and visible indicator; "ask once per session" default. |
| 0024 | Dev workflow | Canonical repo on Windows NTFS outside sync folders; Windows lane authoritative; WSL lane for pure crates. |
| 0025 | Packaging | NSIS per-user + Evergreen WebView2 bootstrapper; signing via cloud provider hook; MSI and auto-update later. |
| 0026 | Licensing hygiene | Default build excludes GPL/AGPL/NC components (x264/x265, aubio, Essentia, madmom models, GPL mpv, Ultralytics, MobileCLIP, Remotion, rubberband); per-artifact license record. |
| 0027 | Effects | Validated, versioned node registry with WGSL implementations; graph format, chain-only validator in v1; custom WGSL later via naga + worker sandbox. |
| 0028 | Phase plan | MCP and drafts in Phase 1; Phase 0 spikes gate the engine choice. |

---

*End of proposal. Codex: the positions most worth attacking are §6.7 (wgpu + CPU transfer instead of D3D11-first), §3.3 (draft replay instead of locking/merging), §6.8 (display-referred working space), §2.1 (per-job worker processes) and §13 (moving MCP into Phase 1).*
