# AeroDirector — active architecture and boundaries

This file is the single active architecture description. The milestone order lives in
[ROADMAP](ROADMAP.md). Phase 0 documents and ADRs are kept in [`archive/phase0/`](archive/phase0/)
for history. Where they disagree with this file, **this file wins**.

## Product

AeroDirector is a DJI-first desktop video editor for Windows 11. It has four surfaces:

- **One Tap**
- **Quick Adjust**
- **Full Studio**
- **AI Director** (in-app, plus external agents over MCP)

All four edit the **same project and timeline**. There are no incompatible modes.

- **Beginner flow:** Import → Cinematic One Tap → Quick Adjust → Export.
- **Advanced flow:** One Tap → Studio → manual and AI/MCP adjustments → Export.

Our effort goes into DJI-aware workflows, analysis, One Tap, shot scoring, templates, protection
rules, AI/MCP and UX. **We do not build a general-purpose media engine.** MLT and FFmpeg are
commodity infrastructure.

## Layers

```
 One Tap · Quick Adjust · Studio UI · AI Director · MCP server
                         │  (typed requests only)
                      aero-api        ← the ONLY project-state mutator
                         │
                      aero-core       ← authoritative project / edit model
                         │  (read-only)
                    RenderGraph       ← one canonical render description
                    ┌────┴────┐
                MLT (melt)   FFmpeg   ← commodity renderers, subprocesses
```

## Crates and packages

| Package | Status | Role |
|---|---|---|
| `crates/aero-core` | exists, reused | Pure model: flicks/rational time, tracks/clips, Commands → invertible Ops, undo/redo, atomic `EditBatch`, drafts, snapshot hash. No IO. |
| `crates/aero-dji` | exists, reused | DJI Mini 3 metadata: ffprobe parsing, MP4 boxes, SRT/telemetry parsers, capability summary. |
| `crates/aero-media` | exists, reused | FFmpeg/ffprobe process runner (argument arrays), probing, encoder capability probe. |
| `crates/aero-api` | **A0.1** | Project session: revision-checked, validated, undoable edits; media registry; save/open. The only state mutator. |
| `crates/aero-render` | **A0.3** | RenderGraph built from `aero-core` state, plus the MLT XML / FFmpeg adapter, preview and export jobs. |
| `apps/desktop` | exists (shell) | Tauri 2 host plus React/TypeScript UI. Thin: it calls `aero-api` through typed Tauri commands. |
| `crates/aero-mcp` | **D** | Local MCP server (official SDK) over `aero-api`. |

New crates are added only when their milestone needs them.

## Hard boundaries

1. **`aero-api` is the only mutator.** UI, One Tap, AI and MCP all submit typed requests to it.
2. **`aero-core` is the source of truth.** The project file stores `aero-core` state.
3. **Renderer files are output only.** MLT XML and FFmpeg graphs are generated from AeroDirector
   state and never read back as the project.
4. **One canonical RenderGraph** feeds both preview and export. They differ only in media choice
   (proxy or original), resolution and encoder settings.
5. **AI and MCP never see renderer internals.** No raw FFmpeg arguments, MLT properties, shell
   commands or arbitrary filesystem paths. They work with IDs and typed parameters.
6. **Every logical edit is safe.** It is revision-checked, validated, undoable, and atomic (one
   `EditBatch`) where it is one logical action.
7. **Proxy and original share editorial mapping.** Edit points are stored in source time of the
   *media item*, never of a specific file. A proxy keeps the original's frame rate (exact rational),
   frame count and start time, so switching files never moves an edit.
8. **No new infrastructure** without a named user-visible need in the current milestone.

## Time

- **Sequence time** is integer flicks (705,600,000 per second).
- **Source time** is the native rational rate and time base from ffprobe. Never assume 30 when the
  file says 30000/1001.
- No floating point in time arithmetic. Clippy denies `float_arithmetic` across the workspace.

## Media

- **Import.** Add MP4 files or a DCIM folder. ffprobe runs on each file, `aero-dji` builds a
  summary, and an `.SRT` with the same base name is paired. Telemetry is kept for One Tap.
- **Prep.** Thumbnails, plus ~960×540 H.264 proxies with the same rate and frame count, generated
  in a simple background job queue.
- **Storage.** Proxies and thumbnails live in a per-project cache folder.
- **Source media is never modified, moved or deleted.**

## Rendering

- **Preview.** Render a 360p/540p MP4 of the timeline from proxies after edits or a short idle,
  then show it with a visible "rendering" state. There is no live frame streaming in A0.
- **Export.** Render from originals: 1080p, and 4K30 H.264. The encoder order is chosen from the
  [Day-1 checks](A0_DAY1_CHECKS.md).
- **Renderer.** A0 uses the FFmpeg adapter, a frame-exact trim+concat over a filter script, run as
  a subprocess. Day-1 showed MLT works only in offline mode (`real_time=-1` with an explicit frame
  rate), so `melt` on generated XML stays an optional second adapter behind the same RenderGraph.
  It is to be added in milestone B only if dissolves, music or looks are simpler there. See
  [A0_DAY1_CHECKS](A0_DAY1_CHECKS.md).
- **Dev runtime.** A development-only MLT/FFmpeg runtime may be used locally, found through config
  or an environment variable. It is never bundled. Release runtime work belongs to milestone R.

## Project file

- **Contents.** One JSON file:

  ```json
  { "format_version": 1, "core": <aero-core state>, "media": [...], "ui": {...} }
  ```

- **Writes.** Write to a temp file, then rename/replace. Saving after each edit is the early
  autosave.
- **Not used:** SQLite, WAL, receipts or outboxes. They are not needed in A0.

## Protection rules (milestone B)

Rules are stored in `aero-core`:

- protected/manual clips,
- pinned timeline ranges,
- never-use and prefer source intervals,
- AI-editable regions.

Manual Studio edits become protected by default. A split keeps protection on both parts. One Tap
regeneration and AI edits may only change unprotected material.

## Platform and licensing

- **Platform.** Windows 11 x64. Desktop builds go through `scripts/win.ps1`. WSL is fine for pure
  crates.
- **Licensing.** The code is Apache-2.0 ([LICENSE](../LICENSE)). The local dev runtime may be a
  GPL build. Before any external sharing, milestone R must verify the redistributable runtime and
  every licence.

## Reused vs dropped from Phase 0

**Reused:**

- `aero-core`: commands, undo/redo, `EditBatch`, drafts, flicks
- `aero-dji` parsers
- `aero-media` runner and capability probe
- Tauri shell
- React foundation
- `scripts/win.ps1`
- NSIS config (for R)
- tests and fixtures

**Dropped** (no current requirement):

- custom GPU compositor and renderer bake-off
- audio engine, frame workers, native child preview window
- SQLite durability chain, receipts/outbox at the store level
- low-integrity sandbox and grant infrastructure
- the SP-gate evidence program
