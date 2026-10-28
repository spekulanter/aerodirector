# AeroDirector roadmap

**Goal:** build the smallest DJI-first video editor that is useful for personal work, and build it
quickly. Then add One Tap, AI/MCP and Studio improvements one step at a time.

Order: **A0 → B → D → A1 → C → R / E.**

**Product priorities (after A0):**

1. **Built-in effects & transitions template library** — the foundation that One Tap and Studio
   both build on. Start with a small set of genuinely functional, preview-and-export-complete
   effects and transitions, structured as an extensible template library so new looks and
   transitions can be added without touching the renderer core.
2. **One Tap smart automatic editing** — the top product priority. The user imports media, picks
   a style, and gets an attractive modern edit with minimal effort. The result is a normal
   editable timeline that opens directly in Studio for further refinement — One Tap is the
   starting point, not the final product.
3. **Opt-in AI integrations (Anthropic Claude, OpenAI)** — future, user-controlled. Prefer an
   MCP-based integration layer with clear provider boundaries so each AI provider is a
   swappable backend behind the same tool contract.

The old Phase 0 plan (SP-01…SP-11, CK-1, V0/V1/V2, evidence gates) is **superseded**. It is
archived in [`archive/phase0/`](archive/phase0/) for history only and does not set requirements.

Governing rule: **no infrastructure, hardening or documentation without a named user-visible need
in the current milestone.**

## A0 — Personal Alpha (active)

Target: about 2 calendar weeks after the Day-1 checks pass. This is not a public release.

Slices run mostly one after another. Each slice is one focused PR, about 400 changed lines or
fewer where practical.

| # | Slice | Main worker |
|---|---|---|
| A0.0 | Day-1 go/no-go: Mini 3 ffprobe facts, a local MLT dev runtime renders, 4K30 H.264 encode works ([A0_DAY1_CHECKS](A0_DAY1_CHECKS.md)) | GPT |
| A0.1 | `aero-api`: one project session over `aero-core` with revision-checked, validated, undoable edits; a media registry; save/open of a versioned project file (temp file + rename) | GPT |
| A0.2 | Import and media prep: ffprobe with rational rates, `aero-dji` summary, SRT pairing by filename, thumbnails, ~960×540 proxies that map frame-for-frame to originals, simple background jobs | GPT |
| A0.3 | RenderGraph and renderer adapter: `aero-core` → RenderGraph → FFmpeg (MLT optional later, see Day-1). Low-res timeline preview from proxies; 1080p and 4K30 H.264 export from originals | GPT |
| A0.4 | Tauri commands and typed bindings over `aero-api` | GPT |
| A0.5 | UI: import/home, media bin, source monitor (in/out, append), one-lane timeline with keyboard editing (split, trim, move, delete/ripple, undo, redo), preview with render state, export dialog | Antigravity |
| A0.6 | Exit test on real footage, fixing what it finds | GPT, with the owner |

Preview uses one simple tier: a rendered 360p/540p timeline preview, regenerated after edits or a
short idle, with a visible rendering state. Live native preview is reconsidered only if regeneration
regularly takes more than about 5 s, or the owner finds the workflow unusable.

**Exit test (real DJI Mini 3 footage).** A0 is done when all of these pass:

1. Import a real 4K30 flight.
2. Make a 1–2 minute manual edit.
3. Close the app.
4. Reopen the project and keep editing.
5. Export 1080p.
6. Export 4K30.
7. Import at least one 2.7K60 clip and one 1080p60 clip.
8. Check that every clip plays at the correct speed and that source mapping is correct.

## B — Effects & Transitions Template Library, One Tap + Quick Adjust

Starts as soon as the A0 media and edit pipeline is stable. It can begin as a second lane once
proxies/sampling exist.

### B.1 — Built-in effects & transitions template library (foundation)

Before One Tap can offer attractive automatic edits, there must be a small library of genuinely
functional effects and transitions that flow end-to-end through preview and export.

- **Extensible template model:** each effect or transition is a named template with typed
  parameters, a preview hook, and a render-graph adapter. Adding a new template must not require
  changes to the renderer core.
- **First templates:** fade transition, one or two video looks (e.g. warm cinematic, B&W), and
  basic audio gain/fade. Each must be visible in preview and present in the exported video —
  UI-only controls that do not affect output are not accepted.
- **Transition architecture:** the current concat-based renderer needs an xfade overlap model
  before transitions can work end-to-end. This is a dedicated renderer change, not a UI add-on.
- **Discovery:** templates are registered in a central catalogue so One Tap, Quick Adjust, and
  Studio Inspector can all enumerate and apply them through the same API.

### B.2 — One Tap smart automatic editing (top product priority)

One Tap is the flagship feature: the user imports media, picks a style, and gets an attractive
modern edit with minimal effort. It is the easiest path from raw footage to a watchable video.

- **Minimal effort, attractive result:** the user should not need to understand timelines,
  transitions, or colour grading. One Tap analyses the media, selects the best moments, applies
  a coherent look and pacing, and produces a polished edit.
- **Studio continuation:** the One Tap output is always a normal editable timeline. After the
  automatic edit, the user opens it in Studio for manual refinement — trimming, rearranging,
  adding transitions, adjusting audio. One Tap is the starting point, not a black box.
- **Analysis:** DJI SRT telemetry, FFmpeg-sampled frames, exposure, sharpness, motion, and
  candidate windows of 3–8 s. No research-grade computer vision.
- **Planner:** profile `Cinematic`, template `Highlight`, lengths of 30, 60, 90 s or custom.
  Uses the B.1 template library for looks and transitions.
- **Protection rules:** protected/manual clips, pinned timeline ranges, never-use and prefer
  source intervals, and AI-editable regions. Manual edits are protected by default, and a split
  keeps protection. A request like "keep the first 20 s exactly and extend to 90 s" must be
  representable.

### B.3 — Quick Adjust

- Duration, pacing, amount of transitions, music, replace a clip, regenerate the unprotected
  parts.

## D — MCP integration layer (external AI control)

Uses the official MCP SDK, runs local only, and goes through the same `aero-api`. The MCP layer
is the preferred integration point for all external AI providers — it defines the tool contract
that every provider must satisfy, keeping provider-specific code isolated.

- **Tools:** inspect project, media and timeline; thumbnails; split, trim, move and replace;
  protect/pin; undo/redo; run One Tap; regenerate; export.
- **Clients first:** Claude Code, Codex, Omnigent, OpenCode.
- **Not in D:** hosted or tunnelled MCP.

## C — In-app AI Director (opt-in, provider-swappable)

Future opt-in AI integrations for **Anthropic Claude** and **OpenAI**. The user supplies their
own API key and chooses which provider (if any) is active — no provider is enabled by default.

- **MCP-based integration layer:** both providers connect through the same MCP tool contract
  defined in D. Each provider is a swappable backend behind a clear boundary — the core
  application never calls provider-specific APIs directly.
- **Provider boundaries:** the MCP layer handles authentication, request formatting, and response
  parsing for each provider. The application sees only the unified tool interface (inspect, edit,
  One Tap, regenerate, export). Adding a new provider means implementing the MCP adapter, not
  modifying the editor.
- **OpenAI:** uses the OpenAI-compatible endpoint or OpenRouter, with the user's API key.
- **Anthropic Claude:** uses the Anthropic Messages API, with the user's API key.
- Each logical request becomes one undoable edit batch that respects protection rules.
- Local models remain an option for users who prefer them.

## A1 — Solid Studio foundation

- **Editing:** drag trim and drag move, snapping, zoom, constant speed of about 0.5×–2×.
- **Project care:** simple relink of missing media, rolling backups, better export controls.
- **Mini 3 validation:** 4K at 24/25/30, 2.7K up to 60, 1080p up to 60, mixed frame rates in one
  project, and 4K30 export from mixed sources.
- **Live preview:** only if the simple preview has become a measured usability problem.

## R — Release (before sharing externally)

- Build and verify the redistributable MLT/FFmpeg runtime.
- Audit licences and enforce a dependency/module allowlist.
- Verify the permitted 4K encoder route.
- Build the NSIS installer, with notices and source obligations.
- Make sure the local dev runtime is never shipped.

## E — Later (must not delay A0/B/D)

Telemetry overlays, maps/flight path, beat detection, 9:16 social, titles, 4K60, HEVC, 10-bit,
D-Log/D-Log M, HDR, VLM tagging, OTIO, transcription, multicam, stabilisation, advanced colour.

## Status

See `.polly/HANDOFF.md` (local, not in git) for the live task state.
