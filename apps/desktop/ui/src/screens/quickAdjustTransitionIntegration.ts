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
 * Duration in seconds for each transition preset.
 * Frame counts are derived from these durations and the actual sequence FPS.
 */
const PRESET_DURATIONS: Record<QuickAdjustTransitionPreset, number> = {
  NONE: 0,
  FADE_SHORT: 0.5,
  FADE_MEDIUM: 1.0,
  FADE_LONG: 2.0,
};

/**
 * Compute the number of frames for a transition preset at the given FPS.
 * Uses Math.round so the displayed duration is as close as representable.
 * Works for any FPS: 24, 25, 30, 48, 60, 29.97, etc.
 * First clip never has a transition (no preceding clip to dissolve from).
 */
function framesForPreset(preset: QuickAdjustTransitionPreset, fps: number): number {
  if (fps <= 0) return 0;
  return Math.round(PRESET_DURATIONS[preset] * fps);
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
