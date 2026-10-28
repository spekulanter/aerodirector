import type { TimelineClip } from '../bindings';

/**
 * Returns the fraction of the clip width that the transition-in cue should
 * occupy, or 0 when the clip has no fade transition. The result is clamped to
 * [0, 1] so a misconfigured value cannot produce a cue wider than the clip.
 *
 * Pure — no side effects, no edit semantics.
 */
export function transitionCueRatio(clip: TimelineClip, flicksPerFrame: number): number {
  if (clip.transition_in_frames <= 0 || flicksPerFrame <= 0) return 0;
  const transitionFlicks = clip.transition_in_frames * flicksPerFrame;
  if (clip.duration <= 0) return 0;
  const ratio = transitionFlicks / clip.duration;
  return Math.min(1, Math.max(0, ratio));
}
