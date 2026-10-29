// Pure helpers for Inspector transition-frames input validation.
// Extracted so the decision logic can be unit-tested without a DOM.

/**
 * Validate and normalise a raw transition-frames input to a non-negative
 * integer suitable for `EditRequest::SetTransition { frames }`.
 *
 * Returns the clamped integer if the input is a finite non-negative number,
 * or `null` when the input is not a usable frame count (NaN, Infinity,
 * negative, or non-integer). The caller must not mutate state on `null`.
 *
 * Zero is valid and means "hard cut" (no transition).
 */
export function prepareTransitionFrames(raw: number): number | null {
  if (!Number.isFinite(raw)) return null;
  if (raw < 0) return null;
  const truncated = Math.trunc(raw);
  return truncated;
}

/**
 * Decide whether a commit should fire an edit request.
 * Returns the prepared value if it differs from `lastCommitted`, or null to suppress.
 */
export function dedupTransitionCommit(
  prepared: number,
  lastCommitted: number,
): number | null {
  if (prepared === lastCommitted) return null;
  return prepared;
}
