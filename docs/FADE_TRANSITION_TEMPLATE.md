# Fade Transition Effect Template

## Overview

Minimal functional video transition template that applies fade (dissolve) effects between timeline clips. The effect flows through the existing preview and export pipeline — no UI-only controls.

## Architecture

The fade transition template leverages existing backend infrastructure:

1. **Backend Support** (already present):
   - `EditRequest::SetTransition { clip_id, frames }` in `aero-api`
   - `Command::SetTransition` in `aero-core` 
   - `transition_in_frames` field in `Clip` model
   - FFmpeg `xfade=transition=fade` filter generation in `aero-render`

2. **TypeScript Bindings** (added in this PR):
   - `set_transition` EditRequest variant in `bindings.ts`
   - `transition_in_frames` field in `TimelineClip` type

3. **Effect Template** (new):
   - `fadeTransitionTemplate.ts` — pure helper that generates EditRequests
   - `TRANSITION_PRESETS` — ready-made transition durations

## Usage

```typescript
import { applyFadeTransition, TRANSITION_PRESETS } from './studio/fadeTransitionTemplate';

// Apply 1-second fade transition at 24fps
const requests = applyFadeTransition(clips, TRANSITION_PRESETS.FADE_MEDIUM_24);

// Apply via backend
for (const request of requests) {
  await commands.applyEdit(revision, request);
}
```

## How It Works

### Preview Pipeline
When `transition_in_frames > 0`, the render graph generates FFmpeg xfade filters:
```
[v0][v1]xfade=transition=fade:duration=1.0:offset=4.0[outv]
```

This creates a dissolve effect where the last N frames of clip 0 blend into the first N frames of clip 1.

### Export Pipeline
The same FFmpeg filter script is used for export, ensuring WYSIWYG — preview matches output.

### Audio Handling
Audio uses simple concat (no crossfade) to avoid phasing artifacts. The audio duration is trimmed to match the effective video duration after xfade overlaps.

## Transition Presets

| Preset | Frames (24fps) | Frames (30fps) | Duration |
|--------|---------------|----------------|----------|
| `NONE` | 0 | 0 | Hard cut |
| `FADE_SHORT_*` | 12 | 15 | 0.5s |
| `FADE_MEDIUM_*` | 24 | 30 | 1.0s |
| `FADE_LONG_*` | 48 | 60 | 2.0s |

## Frame Accounting

Transition overlaps reduce the effective output duration:
- Two 30-frame clips with 24-frame dissolve → 36 frames output (not 60)
- `compute_effective_transition_overlap()` in `aero-render` tracks this
- Audio is trimmed to match video duration

## Testing

Run the test suite:
```bash
cd apps/desktop/ui/src/studio
node --experimental-strip-types fadeTransitionTemplate.test.ts
```

All 8 tests verify:
- EditRequest generation
- Edge cases (single clip, empty list)
- Input validation
- Preset values
- Backend compatibility

## Future Work

This PR provides the **data model and helper function**. Future PRs can add:
- UI controls in Timeline or Inspector to apply transitions
- Transition type selection (fade, wipe, slide — FFmpeg supports many)
- Per-transition customization (duration, easing)
- Visual transition preview in timeline

## Files Changed

- `apps/desktop/ui/src/bindings.ts` — expose `set_transition` and `transition_in_frames`
- `apps/desktop/ui/src/studio/fadeTransitionTemplate.ts` — new effect template helper
- `apps/desktop/ui/src/studio/fadeTransitionTemplate.test.ts` — test suite

## Backend Verification

The Rust backend already has full transition support:
- `crates/aero-core/src/command.rs:506` — `Command::SetTransition` handler
- `crates/aero-render/src/lib.rs:444-490` — xfade filter generation
- `crates/aero-api/src/lib.rs:131-134` — `EditRequest::SetTransition`

This PR only exposes the existing functionality to TypeScript and provides a ready-made template.
