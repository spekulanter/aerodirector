// Quick Adjust transition integration: applies a chosen fade transition preset
// to all clips after Quick Adjust regeneration. Uses the same edit API (applyBatch
// with set_transition requests) so the result is editable and undoable.
//
// The backend already applies transitions during planning (Cinematic = 24 frames,
// Highlight = 0 frames), but this allows users to override with a different preset
// after regeneration if desired.
import type { EditRequest, FrameRate, TimelineClip } from '../bindings';

/**
 * Transition preset keys for Quick Adjust integration.
 */
export type QuickAdjustTransitionPreset = 'NONE' | 'FADE_SHORT' | 'FADE_MEDIUM' | 'FADE_LONG';

/**
 * Rational frame rate: { num, den } e.g. { num: 30000, den: 1001 } for 29.97fps.
 */
export interface RationalRate {
  num: number;
  den: number;
}

/**
 * Parse a FrameRate string (e.g. "30000/1001", "24/1") into a rational {num, den}.
 * Strictly validates: each component must be all digits, no partial matches.
 * Returns null if the string is malformed.
 */
export function parseFrameRate(rate: FrameRate | null | undefined): RationalRate | null {
  if (!rate) return null;
  const parts = rate.split('/');
  if (parts.length !== 2) return null;
  // Strict validation: each part must be non-empty digits only.
  if (!/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
  const num = Number(parts[0]);
  const den = Number(parts[1]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) return null;
  return { num, den };
}

/**
 * Preset durations as exact rational seconds (no float intermediates).
 * FADE_SHORT = 1/2s, FADE_MEDIUM = 1/1s, FADE_LONG = 2/1s.
 */
const PRESET_DURATION_RATIONALS: Record<QuickAdjustTransitionPreset, { num: number; den: number }> = {
  NONE: { num: 0, den: 1 },
  FADE_SHORT: { num: 1, den: 2 },
  FADE_MEDIUM: { num: 1, den: 1 },
  FADE_LONG: { num: 2, den: 1 },
};

/**
 * Compute the number of frames for a transition preset at the given rational rate.
 * Uses integer/rational arithmetic: frames = round(dur_num * rate_num / (dur_den * rate_den)).
 * All multiplications are integer × integer (safe for rates up to ~10^15).
 * This avoids floating-point drift for NTSC rates like 30000/1001.
 */
function framesForPreset(preset: QuickAdjustTransitionPreset, rate: RationalRate): number {
  if (rate.num <= 0 || rate.den <= 0) return 0;
  const dur = PRESET_DURATION_RATIONALS[preset];
  // Integer arithmetic: (dur.num * rate.num) / (dur.den * rate.den)
  // All values are safe integers (max ~120 * 2 = 240 for numerator, ~2 * 1001 = 2002 for denominator).
  return Math.round((dur.num * rate.num) / (dur.den * rate.den));
}

/**
 * Generate EditRequests to apply a transition preset to all clips (except the first).
 * Returns an empty array if the preset matches the current state (no-op).
 */
export function applyQuickAdjustTransition(
  clips: TimelineClip[],
  preset: QuickAdjustTransitionPreset,
  rate: RationalRate,
): EditRequest[] {
  if (clips.length === 0) return [];
  const frames = framesForPreset(preset, rate);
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
 */
export function needsQuickAdjustTransitionUpdate(
  clips: TimelineClip[],
  preset: QuickAdjustTransitionPreset,
  rate: RationalRate,
): boolean {
  if (clips.length <= 1) return false;
  const frames = framesForPreset(preset, rate);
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

// ─── Production effect decision logic ───────────────────────────────────────
// Extracted so both the component and tests exercise the SAME guard logic.

export type TransitionAction =
  | { kind: 'skip' }
  | { kind: 'apply'; requests: EditRequest[] }
  | { kind: 'mark-done' };

/**
 * Pure decision function: given the current transition state, what should the
 * effect do? This is the SINGLE source of truth for the guard logic — both
 * QuickAdjust.tsx and the test suite call this function.
 *
 * Returns:
 * - 'skip': conditions not met or in-flight; do nothing
 * - 'apply': generate requests and submit via edit API
 * - 'mark-done': no requests needed (NONE preset or all clips match); mark done
 */
export function computeTransitionAction(opts: {
  disposition: string | null;
  jobId: number | null;
  transitionAppliedFor: number | null;
  transitionEditDone: boolean;
  transitionEditInFlight: boolean;
  clips: TimelineClip[] | null;
  preset: QuickAdjustTransitionPreset;
  rate: RationalRate;
}): TransitionAction {
  if (opts.transitionEditInFlight) return { kind: 'skip' };
  if (opts.disposition !== 'applied') return { kind: 'skip' };
  if (opts.jobId === null) return { kind: 'skip' };
  if (opts.transitionAppliedFor === opts.jobId) return { kind: 'skip' };
  if (opts.clips === null) return { kind: 'skip' };
  if (opts.transitionEditDone) return { kind: 'skip' };

  const requests = applyQuickAdjustTransition(opts.clips, opts.preset, opts.rate);
  if (requests.length === 0) return { kind: 'mark-done' };
  return { kind: 'apply', requests };
}
