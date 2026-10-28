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
 * Strictly validates: each component must be all digits, no partial matches,
 * must be safe integers, no leading zeros (except "0" itself).
 * Returns null if the string is malformed or components are unsafe.
 */
export function parseFrameRate(rate: FrameRate | null | undefined): RationalRate | null {
  if (!rate) return null;
  const parts = rate.split('/');
  if (parts.length !== 2) return null;
  // Strict validation: each part must be non-empty digits only, no leading zeros.
  if (!/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
  if (parts[0].length > 1 && parts[0][0] === '0') return null; // no leading zeros
  if (parts[1].length > 1 && parts[1][0] === '0') return null; // no leading zeros
  const num = Number(parts[0]);
  const den = Number(parts[1]);
  // Must be safe integers (within 2^53-1) and positive.
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den)) return null;
  if (den === 0 || num <= 0) return null;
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
 * Maximum safe transition frame count.
 * Must fit in Number.MAX_SAFE_INTEGER (2^53-1) for safe JS number representation.
 * The backend uses u64 but we validate the safe JS range before converting.
 */
const MAX_SAFE_TRANSITION_FRAMES = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Compute the number of frames for a transition preset at the given rational rate.
 * Uses BigInt integer arithmetic with explicit half-up rounding:
 *   frames = floor((2 * dur_num * rate_num + dur_den * rate_den) / (2 * dur_den * rate_den))
 * No JS floating-point division is performed before rounding.
 *
 * Returns null if the result is out of safe representable range (> MAX_SAFE_INTEGER
 * or negative). Callers should treat null as an error/disabled state.
 */
export function computeTransitionFrames(
  preset: QuickAdjustTransitionPreset,
  rate: RationalRate,
): number | null {
  if (rate.num <= 0 || rate.den <= 0) return 0;
  const dur = PRESET_DURATION_RATIONALS[preset];
  // BigInt integer arithmetic: no floating-point at any stage.
  const num = BigInt(dur.num) * BigInt(rate.num);
  const den = BigInt(dur.den) * BigInt(rate.den);
  // Half-up rounding: floor((2*num + den) / (2*den))
  const doubled = num * 2n + den;
  const divisor = den * 2n;
  const result = doubled / divisor; // BigInt division is integer division (floor)
  // Validate safe range before converting to number.
  if (result < 0n || result > MAX_SAFE_TRANSITION_FRAMES) return null;
  return Number(result);
}

/**
 * @deprecated Use computeTransitionFrames which returns null for out-of-range.
 * Kept for backward compatibility; returns 0 for invalid/out-of-range.
 */
function framesForPreset(preset: QuickAdjustTransitionPreset, rate: RationalRate): number {
  return computeTransitionFrames(preset, rate) ?? 0;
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
  | { kind: 'mark-done' }
  | { kind: 'error'; message: string };

/**
 * Pure decision function: given the current transition state, what should the
 * effect do? This is the SINGLE source of truth for the guard logic — both
 * QuickAdjust.tsx and the test suite call this function.
 *
 * Returns:
 * - 'skip': conditions not met, in-flight, or failed awaiting retry; do nothing
 * - 'apply': generate requests and submit via edit API
 * - 'mark-done': no requests needed (NONE preset or all clips match); mark done
 * - 'error': frame count out of safe range; report error
 */
export function computeTransitionAction(opts: {
  disposition: string | null;
  jobId: number | null;
  transitionAppliedFor: number | null;
  transitionEditDone: boolean;
  transitionEditInFlight: boolean;
  transitionFailed: boolean;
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
  // After rejection, remain idle until explicit retry. Do NOT auto-retry.
  if (opts.transitionFailed) return { kind: 'skip' };

  // Validate frame count is within safe representable range.
  const frames = computeTransitionFrames(opts.preset, opts.rate);
  if (frames === null) {
    return { kind: 'error', message: 'Transition frame count exceeds safe range' };
  }

  const requests = applyQuickAdjustTransition(opts.clips, opts.preset, opts.rate);
  if (requests.length === 0) return { kind: 'mark-done' };
  return { kind: 'apply', requests };
}
