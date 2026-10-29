import type { TimelineClip } from '../bindings.ts';

const FLICKS_PER_SEC = 705_600_000;

export function computeTimelineDurationFlicks(clips: readonly TimelineClip[]): bigint {
  if (clips.length === 0) return 0n;
  let max = 0n;
  for (const c of clips) {
    const end = BigInt(c.sequence_start) + BigInt(c.duration);
    if (end > max) max = end;
  }
  return max;
}

export function formatTotalDuration(flicks: bigint): string {
  const sec = Number(flicks) / FLICKS_PER_SEC;
  return `${sec.toFixed(1)}s`;
}

export function formatSequenceRateDisplay(rate: string | null): string {
  if (rate === null) return '—';
  const m = /^(\d+)\/(\d+)$/.exec(rate);
  if (!m) return rate;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (den === 0) return rate;
  const decimal = num / den;
  return `${rate} (${decimal.toFixed(2)} fps)`;
}
