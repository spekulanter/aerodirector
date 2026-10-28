import type { MediaDescriptor } from '../bindings.ts';
import { FLICKS_PER_SECOND } from '../api/time.ts';

export function computeSelectedDurationFlicks(
  selectedIds: Set<string>,
  media: MediaDescriptor[],
): bigint {
  if (selectedIds.size === 0) return 0n;

  let totalFlicks = 0n;
  for (const m of media) {
    if (!selectedIds.has(m.id)) continue;
    const fpsNum = BigInt(m.frame_rate.num);
    const fpsDen = BigInt(m.frame_rate.den);
    if (fpsNum === 0n || fpsDen === 0n) continue;

    const frames = BigInt(m.frame_count);
    const flicks = (frames * FLICKS_PER_SECOND * fpsDen) / fpsNum;
    totalFlicks += flicks;
  }
  return totalFlicks;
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
