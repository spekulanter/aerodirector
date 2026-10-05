# AeroDirector — UI / UX

- **Status:** planning baseline, 2026-10-05. Pixel values are starting tokens, not a finished design system.
- **Sources:** proposal §2.3 and §12; C09 (preview surface) and C12 E-3 (export choice) in [`proposal/CLAUDE_RESPONSE.md`](proposal/CLAUDE_RESPONSE.md); Ruling 2 (strict accept); brief §6–8, §39–45, §48–50.
- **Related:** [PRODUCT_SPEC.md](PRODUCT_SPEC.md) · [AI_DIRECTOR.md](AI_DIRECTOR.md) · [MCP_DESIGN.md](MCP_DESIGN.md)

---

## 1. Visual identity

- **Character:** original, restrained, "camera-monitor technical". It is a dark, precise, dense interface without clutter.
- **Hard rules (brief §6, §48):**
  - No DJI logos, fonts, icons, exact colors or screen layouts.
  - No pixel copies of DJI Fly or LightCut.
  - Nothing that implies the product is an official DJI application.
  - Compatibility may be described in plain text as *"Optimized for DJI footage"*.
- **Avoid:** gradients (except a subtle viewer vignette), glassmorphism, neon or RGB styling, oversized SaaS cards, AI mascots or sparkle clip-art.
- **Logo direction:** an abstract corner-bracket camera frame with a horizon line. A flight arc crosses the horizon and ends in a play-triangle negative space. Monochrome first, and no drone clip-art.
- **Icons:** Lucide (ISC) as the base set, plus about 12 custom glyphs (orbit, reveal, top-down, LUT, proxy, telemetry, draft, egress) drawn in the same 1.5 px stroke.
- **Motion:** 120–160 ms ease-out for panels and no decorative animation. The playhead and meters are the only elements that move constantly. `prefers-reduced-motion` turns panel motion off.

## 2. Design tokens

Tokens live in one file (`apps/desktop/ui/src/theme/tokens.css` + a TS mirror). Components use semantic tokens only, never raw hex values. **v1 is dark-only.**

### 2.1 Color

| Token | Value | Use |
|---|---|---|
| `--ad-bg` | `#0D0E10` | App background, timeline well |
| `--ad-panel` / `--ad-panel-2` | `#15171A` / `#1B1E22` | Panels / raised rows, inspector groups |
| `--ad-line` | `#2A2E33` | 1 px hairlines and dividers |
| `--ad-text` / `--ad-text-2` / `--ad-text-3` | `#E8EAED` / `#9AA1A9` / `#6B727A` | Primary / secondary / disabled text |
| `--ad-accent` ("Horizon") | `#5BB8E8` | The **single** interaction accent: selection, playhead, focus ring, primary button |
| `--ad-ai` | `#D9A441` | **AI origin only**: drafts, AI-changed items, AI badges, review overlay |
| `--ad-egress` | `#A98BF5` | **Data-leaves-computer only** (§8). It has one meaning and is never reused. |
| `--ad-ok` / `--ad-warn` / `--ad-error` | `#3FB27F` / `#E5853B` / `#E5484D` | Status: valid route, saved / warnings, approximate color / errors, offline media |
| Clip fills | Desaturated by type: video `#2F4A5C`, title `#4A3F5C`, music `#2F5C4A`, clip audio `#3A4A3A` | Timeline items |

AI amber, warning orange and egress violet are kept deliberately separate, so the color itself tells the user *who* changed something versus *what* needs attention versus *what left the PC*. Contrast of all text tokens against `--ad-panel` must be ≥4.5:1 and is checked with the accessibility audit at implementation.

### 2.2 Typography

- **Fonts:** **Inter** for UI; **JetBrains Mono** with tabular figures for timecode, telemetry, metadata values and the job panel. Both are OFL fonts bundled locally (no CDN), so the app works offline.
- **Scale (px / line height):** 11/14 (meta, badges), 12/16 (dense rows, timeline labels), 13/18 (default UI), 14/20 (inspector headings), 16/22 (dialog titles), 20/26 (welcome only).
- **Weights:** 400 and 600 only. Letter-spaced uppercase 11 px is used for section labels and the telemetry HUD (`ALT 84 m  SPD 12.4 m/s  DIST 425 m`).

### 2.3 Spacing, size, radius, elevation

| Group | Values |
|---|---|
| Spacing | 4 px base grid: `2, 4, 8, 12, 16, 24, 32` |
| Control heights | 24 (dense), 28 (default), 32 (primary) |
| Timeline track heights | Video 56 (collapsed 32, expanded 96 with filmstrip); title 28; audio 44 |
| Radii | 4 (controls, clips), 6 (cards, dialogs). Nothing is pill-shaped except status chips. |
| Elevation | Panels have **no shadows**. Shadows are used only for menus and dialogs (one level: `0 8px 24px rgba(0,0,0,.45)`). |

## 3. Layout regions (edit workspace)

```
┌───────────────────────────────────────────────────────────────────────────────────────────────┐
│ ◰ Iceland 2026 ▾  ✓ Saved  ↶ ↷  [Review|Edit|Export]  ● Claude Code·WSL bound  ↑ 3 frames  ⧗ 2 tasks  Export ▸ │
├───────────────┬───────────────────────────────────────────────────────┬───────────────────────┤
│ Media Project │                                                       │ Clip│Color│Audio│FX│AI │
│ Music Effects │            NATIVE PREVIEW SURFACE (child HWND)        │                       │
│ Transitions   │   overlays drawn by the compositor: safe areas,       │  context inspector    │
│ Titles        │   center, horizon, clipping, crop frame               │                       │
│ Telemetry(P2) │  ───────────────────────────────────────────────────  │  AI tab = AI Director │
│ [media cards] │  ◀◀ ◀ ▶ ▶▶  00:01:12;05 / 00:02:30;00  Proxy 720p ▾ ⓘ  │  panel (§7)           │
├───────────────┴───────────────────────────────────────────────────────┴───────────────────────┤
│ T1  ▭▭ Title                                                                                   │
│ V2  ░░░░▓▓▓▓░░░                                                         free placement         │
│ V1  ▓▓▓▓▓|▓▓▓▓▓▓▓|▓▓▓▓|▓▓▓▓▓▓▓▓|▓▓   magnetic   ◆ marker  0.5× speed  ƒ fx  ● LUT  ◩ AI      │
│ A1  ∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿  music      A2 / A3                                                │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Top bar** (left to right):

- project menu;
- save state: *Saved* / *Saving…* (shown if a commit is pending >200 ms) / ***Not saved*** in red on an I/O error;
- undo/redo;
- workspace selector;
- AI status chip: client label + bound / idle / working;
- egress indicator (§8);
- background-tasks chip;
- Export.

Persistent badges sit beside the project name: *Sync folder*, *Trusted mode* (only while the project's trusted mode is on; §7), *Dev build*.

**Panels:**

- **Left panel** tabs: Media, Project, Music, Effects, Transitions, Titles, Telemetry (Phase 2). The Media tab sorts by name, capture date, duration or rating (V1) and has the brief §43 filters.
- **Right inspector:** Clip, Color, Audio, Effects, **AI** (the AI Director panel).
- **Bottom:** the timeline. Panels resize; the minimum preview width is 480 px.

**Preview surface rules (C09).** The preview is a native child HWND, so the DOM must never draw over it:

- Menus and dropdowns open *away* from the monitor rectangle.
- Any modal, native file dialog or overlapping menu uses the **modal handshake**:
  1. playback pauses;
  2. the core captures the current frame;
  3. the HWND is hidden and the DOM shows the captured frame as an image;
  4. on close, the HWND is restored and focus returns to the web UI.
- Clicking the video never steals keyboard focus, so Space/J/K/L keep working.
- **Fallback (SP-04 fails):** a separate owned monitor window, with owner sign-off on the UX.

## 4. Screens

| Screen | Contents | Ships |
|---|---|---|
| **Welcome** | *New Project* / *Open Project* / Recent (with offline-media and sync-folder warnings) / "Connect an AI provider" entry. Second-instance case: *Open in the other AeroDirector window?* | V0 |
| **Import → Ingest summary** (sheet) | Drop zone (files, folders, DJI card). Summary: "12 clips · 28 min · 4K/50 · H.265 10-bit · D-Log M". Actions: **[Generate proxies ✓ recommended]**, a per-model LUT prompt ("Download the official LUT for *DJI Mini 4 Pro* from DJI ↗ · Drop .cube here"), and *[Analyse footage]* (Phase 2, hidden before then). Live media cards fill in during probing. | V0/V1 |
| **Footage Review** | Large viewer + filmstrip scrubber. Keys: J/K/L, 1–5 rate, P pick, X reject, U unflag, I/O sub-range, M marker. Filters: drone, resolution, fps, color profile, rating, pick/reject. AI labels (Phase 2) sit **beside** manual ratings in amber and never replace them. | V1 (manual) |
| **Edit workspace** | §3 | V0 → V1 |
| **Export dialog** | Preset list (YouTube 4K, YouTube 1080p, Social 9:16, High Quality Archive, Custom). Shows the resolved **validated route** ("HEVC Main10 · NVENC · validated 2 days ago"). Estimated size (bitrate × duration, or a range for CQ). Range, destination (folder picker → `UserChosenExportDir`), [Export]. Progress moves to the tasks drawer. Unavailable codec → the E-3 choice (§9). Clips with an approximate-color flag never show "matches preview". | V0 → V1 |
| **Settings → General / Storage & Cache** | Cache location (refused inside sync folders unless overridden), cache size, *Clear cache* (only our indexed artifacts; never globs), backups | V1 |
| **Settings → Video Engine** | Capability table: route (decode/encode × codec × bit depth × adapter), status (validated / failed / unknown; *unknown ≠ failed*), last validated, [Re-test]. Default proxy mode Off/540p/720p/1080p. Adapter binding on hybrid laptops. FFmpeg build id and licence profile. | V1 |
| **Settings → AI Providers** | One card per provider × environment. Detail in §4.1. Per-grant budget ceilings (§4.1). | V1 (status, connect, ceilings), V2 (launch) |
| **Project settings → AI** | **Trusted mode** toggle, off by default (§7). Turning it on needs a confirmation that explains exactly what it skips. | V2 |
| **Settings → Privacy** | Ask (once per task) / Always / Never per grant and project, set separately for metadata and frames. Precise-location toggle per project (off). Debug argument logging (off; 24 h retention). Diagnostics export with a preview. | V1 |
| **Settings → Shortcuts** | Read-only list in the MVP; rebinding later | V1 |
| **Background Tasks** (drawer + chip) | Rows such as `Proxy DJI_0033 72% · 4.1× · ETA 1:10 [Pause][×]` and `Waveform music.wav ✓`. States: queued, running, paused, done, failed (with *View details*), cancelled (never shown as a failure). Agent-initiated jobs carry the grant label. | V0 |
| **AI Director panel** (inspector AI tab) | Task cards, Activity log, draft review card, [Open in Claude Code ▾ / Codex ▾] with a request box and task-type picker. No chat composer in the MVP (Ruling 6; Q2). | V2 (chat Phase 3) |
| **Draft review / compare** | §7 | V2 |

### 4.1 AI Providers card

```
Claude Code · Windows      2.1.286 ✓ installed · ✓ signed in (subscription) · ✓ MCP configured · ✓ reachable · ✓ client tool round-trip
[Copy setup command] [Test] [Open in Claude Code] [Revoke access]
```

- One card per provider × environment, e.g. Claude Code · Windows, Claude Code · WSL Ubuntu, Codex · Windows, Codex · WSL Ubuntu.
- Each status item is tracked **separately**: installed and version; signed in, shown as an auth class (subscription, API, cloud or unknown) and never with account details; MCP configured; **reachable** (the shim connected on this grant); and **client tool round-trip** (the CLI itself sent a tool call that succeeded). *Reachable* can be green while the round-trip is still pending; the card then shows the one line to type into the CLI ([CLAUDE_CODE_INTEGRATION.md §2](CLAUDE_CODE_INTEGRATION.md)).
- Buttons: [Copy setup command], [Test], [Open in …], [Revoke access].
- **Several installs** (e.g. two Codex binaries) are all listed, and the user chooses one.
- The card shows a warning when the CLI reports API billing, and a softer *may override* hint when an API-key or cloud-provider variable is present in the environment AeroDirector can observe.
- Grants are listed with label, last used, the per-task budget ceiling ([Edit]) and [Revoke].
- Detail: [CLAUDE_CODE_INTEGRATION.md](CLAUDE_CODE_INTEGRATION.md).

### 4.2 Inspector controls for the MVP effect nodes (V1)

Each item has a linear chain of nodes. The inspector shows one collapsible group per node, in chain order, with *[Reset]* and *[Bypass]* per group. Animatable parameters have a keyframe toggle; the curve editor is Phase 5.

| Inspector tab | Node | Controls |
|---|---|---|
| Clip | `aero.transform@1` | Position X and Y, scale (uniform, with an unlink toggle), rotation; all animatable |
| Clip | `aero.crop@1` | Left, right, top, bottom; animatable, which is how a keyframed crop for reframing is built |
| Clip | `aero.opacity@1` | Opacity (0–100 %), fade in and fade out durations |
| Clip | Speed | Constant speed 0.25–4×, conform choice for high-fps sources |
| Color | `aero.color.source_adjust@1`, `aero.input_transform@1`, `aero.color.basic@1`, `aero.color.lut@1` | Exposure (log, approximate); technical transform with *Bypass* only; the brief §13 sliders; creative LUT with intensity ([DJI_MEDIA.md §6](DJI_MEDIA.md)) |
| Effects | `aero.blur@1` | Radius |
| Effects | `aero.sharpen@1` | Amount, radius |
| Effects | `aero.vignette@1` | Amount, size, softness |
| Audio | Audio item | Gain, fade in and fade out, mute, normalize |

The node ids follow the `effect_list_types` registry, which is the source of truth for ranges and defaults. Reverse, freeze frame, speed ramps and ducking are Phase 2; the other brief §14 effects are Phase 5 ([PRODUCT_SPEC.md §5](PRODUCT_SPEC.md)).

## 5. Timeline behaviours

- **Tracks.** V1 is **magnetic**: no gaps and no overlaps, so insert, delete and trim ripple by default. V2, T1 and the audio tracks are free (overwrite semantics). **Alt** toggles ripple for the current edit.
- **Snapping (N)** to the playhead, item edges and markers (and beats in Phase 4). The tolerance is ±8 screen px, and the target is highlighted.
- **Trim handles** show the remaining source handle as a faint extension. Hard limits come from media length. A transition that lacks handles says so inline, with the same text as `INSUFFICIENT_HANDLES`.
- **Selection:** click, Shift for a range, Ctrl to toggle, and marquee. Copy/paste keeps relative offsets and pastes at the playhead.
- **Drag:** the UI draws a local ghost and sends **one** Command on release. Slider scrubs are ephemeral preview overrides, and one Command is committed on release, so undo granularity matches intent.
- **Item indicators:** speed badge (`0.5×`; ramp icon in Phase 2); `ƒ` fx; color/LUT dot; *approximate color* corner (warning orange); offline (red hatch); proxy-tier dot; **AI origin** (amber corner; tooltip: "from draft drf_4n8x · Claude Code · WSL"); *normalize pending* on audio.
- **Zoom:** Ctrl+wheel, `+` / `-`, and `Z` to fit, anchored at the cursor. Filmstrip density and the waveform pyramid level follow the zoom level.
- **Rendering:** a single virtualized `<canvas>` for tracks, items, filmstrips and waveforms. The DOM is used for headers, the inspector and menus.
- **Time display:** `HH:MM:SS;FF` drop-frame at 29.97/59.94 by default (non-drop optional), and `HH:MM:SS:FF` otherwise.

## 6. Keyboard map

All shortcuts live in one keymap file, and conflicts are checked by a unit test. They work after clicking the video (SP-04 gate: 100/100).

| Key | Action | Scope |
|---|---|---|
| Space | Play / pause | global |
| J / K / L | Reverse / stop / forward; repeat = 2×, 4× (audio muted at ≠1×) | global |
| ← / → | ∓1 frame | global |
| Shift+← / Shift+→ | ∓1 s | global |
| ↑ / ↓ | Previous / next edit point | Edit |
| I / O | Mark in / out | global |
| S | Split at playhead (selected items, else all unlocked tracks under the playhead) | Edit |
| Delete | Lift (ripples on V1) | Edit |
| Shift+Delete | Ripple delete | Edit |
| Alt (held) | Toggle ripple for the current drag or trim | Edit |
| M | Add marker | global |
| N | Snapping on/off | Edit |
| `+` / `-` / Z | Zoom in / out / fit | Edit |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo (main only) | global |
| Ctrl+C / V / X / D | Copy / paste / cut / duplicate | Edit |
| 1–5, P, X, U | Rate, pick, reject, unflag | Review |
| Ctrl+E | Export dialog | global |
| Ctrl+Shift+A | Toggle A/B (main ↔ draft) while reviewing | Review card |

`X` means *reject* in Review and is unbound in Edit (cut is Ctrl+X), so there is no conflict.

## 7. AI change review

**Review card** (it appears when an agent calls `draft_submit`):

```
◩ Claude Code · WSL — "Tighten the second half"         draft drf_4n8x · based on rev 31 · 14 changes
  DJI_0034  trim out  00:12;10 → 00:10;02
  DJI_0037  removed
  DJI_0040  moved  after DJI_0041
  DJI_0042  exposure  0.0 → −0.5   ·  LUT intensity 1.00 → 0.80
  Transition DJI_0040→0041  cut → crossfade 12 f
  [Accept]  [Discard]  [Compare A/B]  [Regenerate…]          preview: 1/3 renders used · 7 frames sent ↑
```

**A/B compare:**

- The monitor source switches main ↔ draft on a **shared playhead**.
- The timeline shows the draft overlay: **amber outline** = changed, **ghost** = removed, **+ badge** = added.
- Clicking a diff row selects the item and seeks to it.

**Accepting:**

- **Accept** creates one grouped revision on main, which is one undo step ("AI: Tighten the second half — 14 changes").
- Accepting is **human-only**. No setting, MCP tool or keyboard shortcut lets an agent accept.
- The MVP has no partial accept (it depends on the rebase stretch).

**Stale draft (Ruling 2).** When main changed after the draft's base:

- **Accept is disabled.** The banner says: *"The timeline changed since this draft was made (you made 3 edits). Accepting could overwrite your work."*
- The offered actions are **[Regenerate…]** and **[Review only]**:
  - *Regenerate* produces the hand-off brief (copied, or sent through assisted launch).
  - *Review only* keeps the draft viewable in A/B.
- **If the V2 rebase stretch ships**, a third action appears: **[Rebase into new draft]**. It shows excluded changes in red with their collisions ("Exposure on DJI_0034: you set +1.0 at 14:02; Claude's −0.5 not applied"). Each exclusion can be force-included individually, and the result is reviewed again as *current main → new draft*.

**Other review behaviour:**

- **Drafts list:** open, submitted, accepted and discarded drafts per task. Accepted drafts keep their log for audit.
- **Render confirmation:** an agent's `render_final` raises a modal (through the preview handshake) showing the revision, preset, destination and estimated size, with *[Render] [Decline]*.
- **Trusted mode** is the only exception to that modal. It is set per project, off by default, and shown by a persistent amber-outlined badge while it is on. It skips the confirmation **only** for `render_final` into the project's `exports/` folder. It never overwrites an existing file (every export is create-new with a numbered suffix), and it never skips draft acceptance: accepting a draft stays a human action in the review card.

## 8. Data-leaves-computer indicator

Every tool result reaches the connected client, so the chip shows **two counts, metadata and pixels**, for the current task ([MCP_DESIGN.md §7.1](MCP_DESIGN.md)).

- **Top-bar chip**, `--ad-egress` violet, with an upward-arrow glyph:
  - *No AI client connected:* hidden.
  - *Client bound, no results sent yet:* "AI connected" in neutral text, with a violet outline.
  - *Metadata only:* "↑ metadata · 14 reads · 38 KB" in neutral text, with a violet outline.
  - *Pixels sent this task:* "↑ 7 frames · 2.1 MB · metadata 14 reads" with a violet fill. Pixels always take the filled style, so they cannot be mistaken for metadata.
  - Clicking the chip opens the **egress ledger**, one row per result: kind (metadata or pixels), tool, grant, task, media, bytes and time, with a thumbnail strip for pixel rows.
- **Consent prompt** (first pixel request in a task under *Ask*): *"Allow sending frames **to the connected AI client** (which may upload them to its provider)?"* Buttons: *[Allow for this task] [Always for this client] [Deny]*. The answer is stored with the task, so a reconnect does not ask again; a new task does. While the prompt is open, the call waits up to the client timeout and then returns `PRIVACY_BLOCKED` with a hint.
- **Metadata** needs no per-task prompt. The project-approval prompt says that the client receives minimized metadata, which reaches its provider.
- **Activity rows** that sent pixels carry the filled violet ↑ marker; metadata rows carry an outlined one.
- **Settings and setup** state the boundary: *"AeroDirector controls what its own tools send. Your AI CLI's own file and web tools are governed by that CLI."*

## 9. Error UX

Every failure is a typed `UserError {title, message, actions[], technical_details, log_path}` (brief §40). Raw process exit codes are never shown, and *View details* opens the technical text and the log.

| Situation | What the user sees |
|---|---|
| HEVC/Main10 has no validated route | Preset row: **"HEVC 10-bit isn't available on this PC."** Explicit choices: *[Export H.264 8-bit (higher bitrate)]* and, if the SP-02 licence audit passed, *[Export DNxHR HQX 10-bit (.mov)]*. The format is never substituted silently (E-3). |
| A hardware encode fails mid-render | "Hardware HEVC encoding failed using NVENC." A retry button appears **only** if another validated route exists (*[Retry with Intel QSV]*). Otherwise: *[Choose another format] [View details]*. |
| Disk full / I/O error on commit | Top bar: ***Not saved*** (red) + dialog *"Your last change could not be saved. Free space on D: and retry."* Nothing is shown as saved until the commit succeeds. |
| Source changed since import | Export blocked: `SOURCE_CHANGED` → *"DJI_0034 changed on disk. [Verify 3 sources (~2 min)] [Export anyway]"* |
| Media offline | Red hatch on items; *[Relink…]*. Relinked media plays immediately with a *Verifying* badge until the full hash confirms it. |
| Project on a network volume | Open refused: *"Projects can't live on network drives. [Copy to a local folder…]"* |
| Project in a sync folder | Persistent badge *"In OneDrive — may corrupt while open"*; *[Move project…] [Export sync-safe package]* |
| Decoder worker crashed | Toast: *"Decoder restarted"*; recovery ≤1 s |
| Normalization pending | Item badge; the export dialog says *"Waiting for loudness measurement"* |
| Agent call outside policy | Activity row with the reason (`BUDGET_EXHAUSTED`, `PRIVACY_BLOCKED`, `TASK_CANCELLED`, `LINT_UNRESOLVED`, `TOOL_NOT_IN_TASK_TYPE`); the task card offers **+1 iteration** on exhaustion; nothing is modal unless the user's input is needed |
| Second instance | *"This project is open in another AeroDirector window. [Switch to it]"* |

Logs are written so a human or a Troubleshooting task (Phase 3) can use them: diagnostics come from an allow-listed schema, with paths, GPS and secrets removed (C20).

## 10. Accessibility baseline

- Text contrast ≥4.5:1, and focus rings use `--ad-accent` at 2 px.
- Every action is reachable from the keyboard.
- Status is never conveyed by color alone (every badge has an icon or text).
- `prefers-reduced-motion` is honoured.
- Hit targets are ≥24 px.
- **When:** a WCAG 2.1 AA audit runs before V1 exit.
