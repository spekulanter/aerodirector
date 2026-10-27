import type { MediaDescriptor } from '../bindings';

interface Rational {
  num: bigint;
  den: bigint;
}

function parseFrameRate(rate: string): Rational | null {
  const m = /^(\d+)\/(\d+)$/.exec(rate);
  if (!m) return null;
  const num = BigInt(m[1]);
  const den = BigInt(m[2]);
  if (num === 0n || den === 0n) return null;
  // Reduce rational
  const gcd = (a: bigint, b: bigint): bigint => b === 0n ? a : gcd(b, a % b);
  const g = gcd(num < 0n ? -num : num, den < 0n ? -den : den);
  return { num: num / g, den: den / g };
}

function formatFrameTimecode(frames: bigint, rate: Rational): string {
  const fps = (rate.num + rate.den - 1n) / rate.den;
  if (fps === 0n) return '00:00:00:00';
  const totalSeconds = frames / fps;
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;
  const ff = frames % fps;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${ff.toString().padStart(2, '0')}`;
}

/**
 * Computes the total duration of all media items in the bin.
 * Sums frame counts and formats using the most common frame rate.
 * Returns "—" if no media or no valid frame rate.
 */
export function computeTotalDuration(media: MediaDescriptor[]): string {
  if (media.length === 0) return '—';

  const totalFrames = media.reduce((sum, m) => sum + Math.max(0, m.frame_count), 0);
  if (totalFrames === 0) return '00:00:00:00';

  // Find the most common frame rate
  const rateCounts = new Map<string, number>();
  for (const m of media) {
    const key = `${m.frame_rate.num}/${m.frame_rate.den}`;
    rateCounts.set(key, (rateCounts.get(key) || 0) + 1);
  }

  let dominantRate = '';
  let maxCount = 0;
  for (const [key, count] of rateCounts) {
    if (count > maxCount) {
      maxCount = count;
      dominantRate = key;
    }
  }

  const rate = parseFrameRate(dominantRate);
  if (!rate) return '—';

  return formatFrameTimecode(BigInt(totalFrames), rate);
}
