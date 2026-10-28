// Quick Adjust transition integration: applies a chosen fade transition preset
// to all clips after Quick Adjust regeneration. Uses the same edit API (applyBatch
// with set_transition requests) so the result is editable and undoable.
//
// The backend already applies transitions during planning (Cinematic = 24 frames,
// Highlight = 0 frames), but this allows users to override with a different preset
// after regeneration if desired.
import type { EditRequest, TimelineClip } from '../bindings';

/**
 * Transition preset keys for Quick Adjust integration.
 * Maps to frame counts at common frame rates.
 */
export type QuickAdjustTransitionPreset = 'NONE' | 'FADE_SHORT' | 'FADE_MEDIUM' | 'FADE_LONG';

/**
 * Frame counts for each preset at 24fps and 30fps.
 * Matches TRANSITION_PRESETS from fadeTransitionTemplate.ts.
 */
const PRESET_FRAMES = {
  NONE: 0,
  FADE_SHORT_24: 12,
  FADE_SHORT_30: 15,
  FADE_MEDIUM_24: 24,
  FADE_MEDIUM_30: 30,
  FADE_LONG_24: 48,
  FADE_LONG_30: 60,
} as const;

/**
 * Compute the number of frames for a transition preset at the given FPS.
 * First clip never has a transition (no preceding clip to dissolve from).
 */
function framesForPreset(preset: QuickAdjustTransitionPreset, fps: number): number {
  const is24 = fps <= 24;
  switch (preset) {
    case 'NONE':
      return PRESET_FRAMES.NONE;
    case 'FADE_SHORT':
      return is24 ? PRESET_FRAMES.FADE_SHORT_24 : PRESET_FRAMES.FADE_SHORT_30;
    case 'FADE_MEDIUM':
      return is24 ? PRESET_FRAMES.FADE_MEDIUM_24 : PRESET_FRAMES.FADE_MEDIUM_30;
    case 'FADE_LONG':
      return is24 ? PRESET_FRAMES.FADE_LONG_24 : PRESET_FRAMES.FADE_LONG_30;
  }
}

/**
 * Generate EditRequests to apply a transition preset to all clips (except the first).
 * Returns an empty array if the preset matches the current state (no-op).
 *
 * @param clips - Timeline clips from the regenerated plan
 * @param preset - Chosen transition preset
 * @param fps - Sequence frame rate (24, 30, etc.)
 * @returns Array of set_transition EditRequests to apply via applyBatch
 */
export function applyQuickAdjustTransition(
  clips: TimelineClip[],
  preset: QuickAdjustTransitionPreset,
  fps: number,
): EditRequest[] {
  if (clips.length === 0) return [];
  const frames = framesForPreset(preset, fps);
  // Skip the first clip (no preceding clip to dissolve from).
  // Only generate requests for clips whose transition_in_frames differs from the target.
  return clips
    .slice(1)
    .filter((clip) => clip.transition_in_frames !== frames)
    .map((clip) => ({
      type: 'set_transition' as const,
      clip_id: clip.clip_id,
      frames,
    }));
}

/**
 * Check if a transition preset differs from the current clip state.
 * Returns true if applyQuickAdjustTransition would generate any requests.
 */
export function needsQuickAdjustTransitionUpdate(
  clips: TimelineClip[],
  preset: QuickAdjustTransitionPreset,
  fps: number,
): boolean {
  if (clips.length <= 1) return false;
  const frames = framesForPreset(preset, fps);
  return clips.slice(1).some((clip) => clip.transition_in_frames !== frames);
}

/**
 * Human-readable label for a transition preset.
 */
export function formatQuickAdjustTransitionLabel(preset: QuickAdjustTransitionPreset): string {
  switch (preset) {
    case 'NONE':
      return 'No transition';
    case 'FADE_SHORT':
      return 'Short fade (0.5s)';
    case 'FADE_MEDIUM':
      return 'Medium fade (1s)';
    case 'FADE_LONG':
      return 'Long fade (2s)';
  }
}
