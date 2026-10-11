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
