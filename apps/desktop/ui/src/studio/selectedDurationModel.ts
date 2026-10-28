import type { MediaDescriptor } from '../bindings.ts';
import { FLICKS_PER_SECOND, gcd } from '../api/time.ts';

export function computeSelectedDurationFlicks(
  selectedIds: Set<string>,
  media: MediaDescriptor[],
): bigint {
  if (selectedIds.size === 0) return 0n;

  // Accumulate exact rational duration (totalNum/totalDen seconds) across all
  // selected clips. Converting each clip to flicks individually would truncate
  // fractional flick counts; by summing as a rational and converting once at
  // the end, the total is exact even when per-clip flicks are non-integer.
  let totalNum = 0n;
  let totalDen = 1n;

  for (const m of media) {
    if (!selectedIds.has(m.id)) continue;
    const fpsNum = BigInt(m.frame_rate.num);
    const fpsDen = BigInt(m.frame_rate.den);
    if (fpsNum === 0n || fpsDen === 0n) continue;

    const frames = BigInt(m.frame_count);
    // Clip duration in seconds = frames * fpsDen / fpsNum
    // Add to running total: totalNum/totalDen + (frames*fpsDen)/fpsNum
    const newNum = totalNum * fpsNum + frames * fpsDen * totalDen;
    const newDen = totalDen * fpsNum;
    const g = gcd(newNum < 0n ? -newNum : newNum, newDen);
    totalNum = g > 0n ? newNum / g : 0n;
    totalDen = g > 0n ? newDen / g : 1n;
  }

  if (totalNum === 0n) return 0n;
  // Single conversion from rational seconds to flicks at the end
  return (totalNum * FLICKS_PER_SECOND) / totalDen;
}

export function formatDurationFromFlicks(flicks: bigint): string {
  if (flicks <= 0n) return '0:00';

  const totalSeconds = flicks / FLICKS_PER_SECOND;
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;

  if (h > 0n) {
    return `${h.toString()}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString()}:${s.toString().padStart(2, '0')}`;
}
