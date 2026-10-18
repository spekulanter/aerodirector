// Pure presentation of a tail-regeneration result. Framework-free so it can be
// unit tested with `node --test` (same convention as oneTapModel.ts). Every
// number comes from the typed RegenSummary the backend produced from exact
// frame counts and rational durations; nothing is recomputed through floats and
// a shortage is never described as reaching the target.
import type { ExactTime, RegenShortfallReason, RegenSummary } from '../bindings.ts';
import { cmpExactTime, formatFrameTimecode, parseFrameRate } from '../api/time.ts';

export const SHORTFALL_REASON: Record<RegenShortfallReason, string> = {
  InsufficientCandidates: 'not enough usable clips were found — try importing more media or adjusting your pin ranges',
  BatchLimit: 'the maximum number of clips per run was reached — try regenerating with a shorter duration',
  PinnedTail: 'a pinned clip is blocking further extension — move or unpin a clip near the end to free up space',
};

// Exact rational seconds, never a rounded decimal.
export function formatExactSeconds(t: ExactTime): string {
  return t.den === '1' ? `${t.num} s` : `${t.num}/${t.den} s`;
}

// "<frames> frames (<timecode>)" for a whole, non-negative, exactly
// representable frame count at a known sequence rate; otherwise the exact
// rational seconds, so an unknown or unparsable rate never yields a guess.
export function formatFrameSpan(frames: number, rate: string, exact: ExactTime): string {
  const r = parseFrameRate(rate);
  if (r === null || !Number.isSafeInteger(frames) || frames < 0) return formatExactSeconds(exact);
  return `${frames} frames (${formatFrameTimecode(BigInt(frames), r)})`;
}

// True only when the plan provably covers the target: no shortfall reported by
// frames, reason or exact time, and the achieved length is not below the target.
// Any inconsistency counts as a shortage, never as success.
export function reachedTarget(s: RegenSummary): boolean {
  if (s.shortfall_reason !== null || s.shortfall_frames !== 0) return false;
  if (!Number.isSafeInteger(s.achieved_frames) || !Number.isSafeInteger(s.target_frames)) return false;
  if (s.achieved_frames < s.target_frames) return false;
  try {
    return cmpExactTime(s.achieved, s.target) >= 0 && BigInt(s.shortfall.num) === 0n;
  } catch {
    return false;
  }
}

export interface RegenResultView {
  tone: 'noop' | 'reached' | 'short';
  headline: string;
  lines: string[];
}

export function describeRegeneration(s: RegenSummary): RegenResultView {
  const span = (frames: number, exact: ExactTime) => formatFrameSpan(frames, s.sequence_rate, exact);
  const isUnprotected = s.scope === 'AllUnprotectedParts';

  const kept = isUnprotected
    ? `Kept unchanged: ${span(s.anchor_frames, s.anchor)} (protected and pin-touched clips).`
    : `Kept unchanged: ${span(s.anchor_frames, s.anchor)} (protected and pin-touched clips and everything before them).`;

  if (!s.changed) {
    return {
      tone: 'noop',
      headline: isUnprotected
        ? 'All unprotected parts already match the plan. Nothing was changed.'
        : 'The tail already matches the plan. Nothing was changed.',
      lines: [kept],
    };
  }

  const changed = isUnprotected
    ? `Changed: ${s.gaps_filled} ${s.gaps_filled === 1 ? 'gap' : 'gaps'} between protected or pinned clips refreshed, ${s.deleted_clips} ${s.deleted_clips === 1 ? 'clip' : 'clips'} removed, ${s.added_clips} ${s.added_clips === 1 ? 'clip' : 'clips'} added.`
    : `Changed: ${s.deleted_clips} tail ${s.deleted_clips === 1 ? 'clip' : 'clips'} removed, ${s.added_clips} ${s.added_clips === 1 ? 'clip' : 'clips'} added.`;

  const lines = [
    kept,
    changed,
    `Timeline length: ${span(s.achieved_frames, s.achieved)} of the ${span(s.target_frames, s.target)} requested.`,
  ];

  if (reachedTarget(s)) {
    return {
      tone: 'reached',
      headline: isUnprotected ? 'All unprotected parts were regenerated.' : 'The tail was regenerated.',
      lines,
    };
  }

  const reason = s.shortfall_reason === null ? 'the plan fell short' : SHORTFALL_REASON[s.shortfall_reason];
  return {
    tone: 'short',
    headline: isUnprotected
      ? `All unprotected parts were regenerated but are shorter than requested: ${span(s.shortfall_frames, s.shortfall)} short because ${reason}.`
      : `The tail was regenerated but is shorter than requested: ${span(s.shortfall_frames, s.shortfall)} short because ${reason}.`,
    lines,
  };
}
