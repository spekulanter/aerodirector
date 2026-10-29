// Pure helpers for Inspector audio-slider commit deduplication and clamping.
// Extracted so the decision logic can be unit-tested without a DOM.

export const GAIN_MIN = -60;
export const GAIN_MAX = 12;
export const FLICKS_PER_SEC = 705_600_000;
export const AUDIO_GRID_FLICKS = 14_700;

/** Clamp and round gain to one decimal place within [-60, +12]. */
export function prepareGain(raw: number): number {
  const safe = Number.isFinite(raw) ? raw : 0;
  const clamped = Math.max(GAIN_MIN, Math.min(GAIN_MAX, safe));
  return Math.round(clamped * 10) / 10;
}

/**
 * Align a fade duration (seconds) to the 48 kHz sample grid, clamped to >= 0.
 * Optional `maxSeconds` enforces a duration-aware cap (e.g., half clip duration)
 * so invalid fades are prevented before submit rather than rejected after.
 * The max cap uses floor alignment to ensure the result never exceeds the
 * exact backend half-duration (which uses floor/grid division).
 */
export function prepareFade(seconds: number, maxSeconds?: number): number {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const flicks = Math.round(safe * FLICKS_PER_SEC);
  let aligned = Math.round(flicks / AUDIO_GRID_FLICKS) * AUDIO_GRID_FLICKS;
  if (maxSeconds !== undefined) {
    const maxFlicks = Math.max(0, Math.round(maxSeconds * FLICKS_PER_SEC));
    // Floor-align the max so prepared duration <= exact backend half-duration
    const maxAligned = Math.floor(maxFlicks / AUDIO_GRID_FLICKS) * AUDIO_GRID_FLICKS;
    aligned = Math.min(aligned, maxAligned);
  }
  return aligned;
}

/**
 * Decide whether a commit should fire an edit request.
 * Returns the prepared value if it differs from `lastCommitted`, or null to suppress.
 */
export function dedupCommit(
  prepared: number,
  lastCommitted: number,
): number | null {
  if (prepared === lastCommitted) return null;
  return prepared;
}

/**
 * Format a fade duration (in flicks) for display with 6 decimal places.
 * This preserves sub-millisecond precision (e.g., 48kHz one-sample fade ≈ 0.000021s).
 * Using fewer decimals (e.g., 3) would round sub-millisecond fades to "0.000",
 * causing data loss on blur-commit.
 */
export function formatFadeForDisplay(flicks: number): string {
  const safe = Number.isFinite(flicks) ? Math.max(0, flicks) : 0;
  return (safe / FLICKS_PER_SEC).toFixed(6);
}

/**
 * Format audio gain (in dB) for display with 1 decimal place.
 * Matches the precision used in the UI slider and text input.
 */
export function formatGainForDisplay(db: number): string {
  // Handle NaN as 0, but preserve Infinity for clamping
  const safe = Number.isNaN(db) ? 0 : db;
  const clamped = Math.max(GAIN_MIN, Math.min(GAIN_MAX, safe));
  return clamped.toFixed(1);
}

/**
 * Compute the half-duration cap (in seconds) from a clip's duration in flicks.
 * This is the maximum valid fade duration for a clip, used to constrain fade sliders.
 * The result is not grid-aligned; callers should use prepareFade() with this as maxSeconds
 * to get a grid-aligned value.
 */
export function computeHalfDurationSec(clipDurationFlicks: number): number {
  const safe = Number.isFinite(clipDurationFlicks) ? Math.max(0, clipDurationFlicks) : 0;
  return (safe / FLICKS_PER_SEC) / 2;
}
