# AeroDirector roadmap

**Goal:** build the smallest DJI-first video editor that is useful for personal work, and build it
quickly. Then add One Tap, AI/MCP and Studio improvements one step at a time.

Order: **A0 → B → D → A1 → C → R / E.**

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

## B — One Tap + Quick Adjust

Starts as soon as the A0 media and edit pipeline is stable. It can begin as a second lane once
proxies/sampling exist.

- **Analysis:** DJI SRT telemetry, FFmpeg-sampled frames, exposure, sharpness, motion, and
  candidate windows of 3–8 s. No research-grade computer vision.
- **Planner:** profile `Cinematic`, template `Highlight`, lengths of 30, 60, 90 s or custom. Its
  output is a normal editable timeline, never a black-box video.
- **Model additions, only as One Tap needs them:** dissolve, music track, gain/fades, one creative
  look, origin/generation tags.
- **Protection rules:** protected/manual clips, pinned timeline ranges, never-use and prefer source
  intervals, and AI-editable regions. Manual edits are protected by default, and a split keeps
  protection. A request like "keep the first 20 s exactly and extend to 90 s" must be representable.
- **Quick Adjust:** duration, pacing, amount of transitions, music, replace a clip, regenerate the
  unprotected parts.

## D — MCP (external AI control)

Uses the official MCP SDK, runs local only, and goes through the same `aero-api`.

- **Tools:** inspect project, media and timeline; thumbnails; split, trim, move and replace;
  protect/pin; undo/redo; run One Tap; regenerate; export.
- **Clients first:** Claude Code, Codex, Omnigent, OpenCode.
- **Not in D:** hosted or tunnelled MCP.

## A1 — Solid Studio foundation

- **Editing:** drag trim and drag move, snapping, zoom, constant speed of about 0.5×–2×.
- **Project care:** simple relink of missing media, rolling backups, better export controls.
- **Mini 3 validation:** 4K at 24/25/30, 2.7K up to 60, 1080p up to 60, mixed frame rates in one
  project, and 4K30 export from mixed sources.
- **Live preview:** only if the simple preview has become a measured usability problem.

## C — In-app AI Director

- Uses an OpenAI-compatible endpoint, OpenRouter or a local model, with an API key the user
  supplies.
- Reuses the MCP tool concepts.
- Each logical request becomes one undoable edit batch that respects protection rules.

## R — Release (before sharing externally)

- Build and verify the redistributable MLT/FFmpeg runtime.
- Audit licences and enforce a dependency/module allowlist.
- Verify the permitted 4K encoder route.
- Build the NSIS installer, with notices and source obligations.
- Make sure the local dev runtime is never shipped.

## E — Later (must not delay A0/B/D)

Telemetry overlays, maps/flight path, beat detection, 9:16 social, more profiles/templates/looks,
titles, a second AI provider, 4K60, HEVC, 10-bit, D-Log/D-Log M, HDR, VLM tagging, OTIO,
transcription, multicam, stabilisation, advanced colour.

Creative library, built so far (the original "dissolve only, one look" list is out of date):

- 9 creative looks and 19 transitions as closed enums with fixed FFmpeg strings; a look can be set
  for the whole project or for one clip.
- An Effects tab with instant previews; looks and transitions are dragged onto clips and cuts.
- An instant live preview (proxies played directly, looks and transitions blended with CSS), so
  nothing waits for a render. The export stays the exact FFmpeg result.
- Creative One Tap ("Surprise me"): a seeded director with five recipes (pace, transition family,
  look, slow motion, music mood), cuts on a beat grid with an intro/build/peak/outro arc, and music
  composed for the cut by `aero-music`, applied as one undoable edit. Same seed, same film.

## Rebuild (branch `prestavba`, from 2026-12-27)

One project makes one short 16:9 film. Two modes over the same film, **quick cut** and **Studio**,
and an AI director that can do everything both can.

- [x] The app sees the footage: camera moves, shots, sharpness, exposure, look-alikes, without
      telemetry, so any drone works.
- [x] AI tools that look, choose, assemble and check (see [`AI_CONTROL.md`](AI_CONTROL.md)).
- [x] Eight film templates as data, beats and high point of the person's own music, one colour
      table for preview and export, titles, speed ramps, soft picture motion, grain, vignette, bars.
- [x] New look to click through on demo data: open the interface with `?novy`.
- [x] The new look runs on the real project, with the director inside the app, the choice of who
      directs, composes and reviews, music by GPT and all export settings.
- [x] Studio: multi-select, copy, several titles at once, an effects gallery with live previews on
      the person's own shots.
- [x] Eight ways for the letters of a title to arrive (typing, letter by letter, word by word,
      rising, focusing, landing, uncovering, the quiet way of the style), the same in the preview
      and the export.
- [x] Eight titles with something drawn around them (lines, frame, ridge, stamp, calendar, diary, tag,
      credits), one drawing for the preview and the export; any title can be dragged in the picture.
- [x] Own titles saved for every film, a digital zoom to a place marked in the picture, matching of
      light and white balance between shots (`aero-render/src/matching.rs`), and one frame of the film
      saved as a picture through the export's own filters.
- [x] Titles: nine more fonts for a theme (from Windows), any other font of the computer, size,
      colour, and the day of filming in one click.
- [x] The timeline shows what is done to a clip: transition, speed with its curve, zoom, effect and
      own colours; a click on a mark opens its settings.
- [x] Twenty-three ready-made openings and closings (`crates/aero-studio/intros`) with their own sound,
      and own ones: from a video, or from a short film made in the Studio; renamed, moved, deleted.
- [ ] Twenty closings, four for each of the five drones, 4K only: out of the lens (the last shot closes
      in it, transition `lensclose`), into the case, landing, into the sunset. Designed and in the
      catalogue; one appears in the app when its video is rendered. Their final sound comes last.
- [ ] The owner has tried it on real projects; then the old screens and calculators go.
- [x] Effects kit: whip pan, zoom blur, spin, blur, light leak and glitch transitions, five clip
      effects (miniature, dream, sunlight; beat pulse and shake only play in old films, the owner
      found them bad), five speed ramps with a freeze
      frame, snap zoom and horizon roll, five more templates (13 in all). The preview draws the same
      formulas as the export (`player/effects.ts` and `aero-render/src/effects.rs`, `joins.rs`).
- [x] Music in parts with a volume curve, and a second track with the sounds of what the pictures
      show, suggested by the AI and made by GPT.
- [x] A third track with the sounds of the edit itself: nine accents made by the app
      (`crates/aero-music/src/accents.rs`) that stay on their cuts, and the breath before a drop
      (music behind a wall, a rise, a hit). Learnt from a professional showreel together with
      cutting by contrast, ending where the film began and a name over the last picture; the
      Showreel template does all of it, the others as much as suits them.
      A breath comes only where the music is strong after the cut (energy of the beats), and muffled
      music goes with its cut when the film changes.
- [x] Five more transitions (negative, slices, torn paper, mist, snapshot) and six effects (colour
      returns, a window of colour, a photograph, only one colour), with four styles built on them (19
      templates in all). Clouds and the torn edge are computed (`crates/aero-render/src/textures.rs`)
      and the preview computes the same ones.
- [x] Padding in the sound mix has a fixed end; without one FFmpeg now and then never finished.
- [x] Moving graphics: 19 kinds (labels, pins, arrows, routes, areas, counters and more) that the
      app keeps on their place while the drone moves (`crates/aero-analysis/src/follow.rs`), drawn
      from the same numbers in the preview and the export.
- [x] Own speed curves with nine points, drawn with the mouse or by the AI.
- [x] Any speed from 25 to 400 percent exports, also when the clip ends inside a frame of its video.
- [x] Fourteen kinds of music for drone films, each tied to the film styles that suit it; the quick
      cut orders the track, waits for it and cuts the film to it.
- [x] Shot lengths come in phrases of long and short (`crates/aero-planner/src/rhythm.rs`), faster
      towards the high point; some shots race and slow down on their subject; a transition changes
      the picture on the beat, not after it. `check_film` finds films with nearly equal shots.
- [x] Openings that fly into the lens of the drone: the first shot appears in it (transition `lens`),
      and the sound of the opening goes on under it.
- [x] Four transitions that travel into the next picture (beatzoom, portal, zoomblend and zoompunch,
      measured on a film the owner cut by hand, like the template Veľké výhľady), a button on
      every cut in both modes, and sound tracks that are there before they hold a sound.
- [x] Lively films rest: `rests` in a template places calm shots between the fast ones, and
      `check_film` finds films that only rush. Neighbours never share light and colours.
- [x] Speeds that fall between frames are mixed like a camera shutter does (`falls_between` in
      `crates/aero-render/src/script.rs`); taking the nearest frame made the picture tremble.
- [x] Fast low flights are no shaking: when the pictures of a moment are too far apart to be compared,
      the analysis also compares two that are a thirtieth of a second apart
      (`crates/aero-analysis/src/lib.rs`, `near_step`). Learnt from a professional FPV reel together
      with the style `fpv` (one flight, black before the drop, a shot per bar, long flights at the
      end), jump cuts inside one shot, the effect `blackout`, the look `orange_teal`, the music
      `fpv-drop`, and shots that end when their subject is nearest (`moment` in a shot note).
- [x] Styles are the first thing in a new film: a gallery over the empty player, by what they feel like,
      each sampled on the person's own pictures in its colours and rhythm (`quick/Styles.tsx`). Later
      they are a row above the film. The Studio has the whole quick cut under "Štýly": both modes use
      the same wishes (`quick/Wishes.tsx`), so nothing can be had in one of them only.
- [x] Music follows the film. After every change, whoever makes it, whole bars of the track are played
      again or left out at places that sound alike, so that it ends with the film and every shot keeps
      what was heard under it (`aero-music/src/refit.rs` finds the places, `aero-studio/src/follow.rs`
      knows the film). Such cuts are marked `joined`; they belong to the part before them and are
      always made from the music as it was meant, so many changes do not pile up.
- [x] The person's own style, learnt from films they finished and from what they change (see
      [`AI_CONTROL.md`](AI_CONTROL.md)).
- [x] A walk through each screen for the first time, a helper with a name on every part, how-to steps
      that lead there, and parts of the screen that a person pulls larger. One file
      (`apps/desktop/ui/src/help/help.json`) feeds the helper and the AI's guide `app`: change it
      with the screen.
- [ ] Films of ten minutes. Tried on 24 clips: up to about four minutes the film is as long as asked
      and passes the checks; longer ones stop at 80 shots and at five minutes of composed music, with
      one arc and one title. They need chapters, each with its own opening, high point and music.
- [ ] Stabilisation, frame interpolation for slow motion.
- [x] An installer for one person without administrator rights, one running copy, and updates from the
      normal releases on GitHub (`apps/desktop/src/update.rs`, `.github/workflows/release.yml`).
- [ ] A signed installer, so that Windows does not warn. Shortcuts, accessibility.

## Status

See `.polly/HANDOFF.md` (local, not in git) for the live task state.
