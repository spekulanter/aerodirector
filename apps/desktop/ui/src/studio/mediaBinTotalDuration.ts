import type { MediaDescriptor } from '../bindings';

const FLICKS_PER_SECOND = 705600000n;

/**
 * Computes elapsed flicks for a single clip using its own frame rate.
 * elapsed = frame_count * rate.den * FLICKS_PER_SECOND / rate.num
 * Uses exact bigint arithmetic — no floating-point, no ceil/floor of fps.
 */
function clipElapsedFlicks(frameCount: number, rateNum: number, rateDen: number): bigint {
  const frames = BigInt(Math.max(0, frameCount));
  const num = BigInt(rateNum);
  const den = BigInt(rateDen);
  if (num === 0n) return 0n;
  return (frames * den * FLICKS_PER_SECOND) / num;
}

function formatElapsedFlicks(totalFlicks: bigint): string {
  if (totalFlicks <= 0n) return '00:00:00';
  const totalSeconds = totalFlicks / FLICKS_PER_SECOND;
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * Computes total elapsed duration of all media items in the bin.
 * Each clip's elapsed time is computed using its own frame rate (exact rational),
 * then summed. This is correct for mixed-rate libraries.
 * Returns "—" if no media, "00:00:00" if all clips have zero frames.
 */
export function computeTotalDuration(media: MediaDescriptor[]): string {
  if (media.length === 0) return '—';

  let totalFlicks = 0n;
  for (const m of media) {
    totalFlicks += clipElapsedFlicks(m.frame_count, m.frame_rate.num, m.frame_rate.den);
  }

  return formatElapsedFlicks(totalFlicks);
}
