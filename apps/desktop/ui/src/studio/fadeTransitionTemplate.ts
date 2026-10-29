// Pure helper for applying fade transition effects to timeline clips.
// Generates EditRequests that flow through the existing preview and export pipeline.
// The backend already applies FFmpeg xfade filters when transition_in_frames > 0.

import type { EditRequest, TimelineClip } from '../bindings.ts';

/**
 * Apply a fade transition effect to clips (except the first, which has no preceding clip).
 * Returns EditRequests that set transition_in_frames for each applicable clip.
 *
 * @param clips - Timeline clips to apply transitions to
 * @param transitionFrames - Number of frames for the fade transition (0 = hard cut)
 * @returns Array of EditRequests to apply the fade transition effect
 *
 * @example
 * ```ts
 * const requests = applyFadeTransition(clips, 24); // 1-second fade at 24fps
 * await Promise.all(requests.map(r => commands.applyEdit(revision, r)));
 * ```
 */
export function applyFadeTransition(
  clips: TimelineClip[],
  transitionFrames: number,
): EditRequest[] {
  if (transitionFrames < 0) {
    throw new Error('transitionFrames must be non-negative');
  }

  // First clip never has a transition (no preceding clip to dissolve from).
  // All subsequent clips get the same transition duration for a consistent effect.
  return clips.slice(1).map((clip) => ({
    type: 'set_transition' as const,
    clip_id: clip.clip_id,
    frames: transitionFrames,
    kind: 'fade',
  }));
}

/**
 * Clear all fade transitions (reset to hard cuts).
 * Convenience wrapper around applyFadeTransition with 0 frames.
 */
export function clearFadeTransitions(clips: TimelineClip[]): EditRequest[] {
  return applyFadeTransition(clips, 0);
}

/**
 * Preset transition durations in frames at common frame rates.
 * These are the "ready-made templates" users can apply.
 */
export const TRANSITION_PRESETS = {
  /** No transition (hard cut) */
  NONE: 0,
  /** 0.5 second fade at 24fps */
  FADE_SHORT_24: 12,
  /** 1 second fade at 24fps */
  FADE_MEDIUM_24: 24,
  /** 2 second fade at 24fps */
  FADE_LONG_24: 48,
  /** 0.5 second fade at 30fps */
  FADE_SHORT_30: 15,
  /** 1 second fade at 30fps */
  FADE_MEDIUM_30: 30,
  /** 2 second fade at 30fps */
  FADE_LONG_30: 60,
} as const;

export type TransitionPreset = keyof typeof TRANSITION_PRESETS;
