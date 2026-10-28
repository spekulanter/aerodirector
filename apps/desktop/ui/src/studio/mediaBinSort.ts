import type { MediaDescriptor } from '../bindings';

export type SortMode = 'name' | 'duration';
export type SortOrder = 'asc' | 'desc';

function extractFilename(path: string): string {
  return path.split(/[\\/]/).pop() || '';
}

function computeDurationFrames(m: MediaDescriptor): number {
  return Math.max(0, m.frame_count);
}

export function compareMediaByName(a: MediaDescriptor, b: MediaDescriptor): number {
  const aName = extractFilename(a.original_path);
  const bName = extractFilename(b.original_path);
  return aName.localeCompare(bName);
}

export function compareMediaByDuration(a: MediaDescriptor, b: MediaDescriptor): number {
  const aDuration = computeDurationFrames(a);
  const bDuration = computeDurationFrames(b);
  if (aDuration === bDuration) {
    return compareMediaByName(a, b);
  }
  return aDuration - bDuration;
}

export function sortMedia(
  media: MediaDescriptor[],
  mode: SortMode,
  order: SortOrder
): MediaDescriptor[] {
  const comparator = mode === 'duration' ? compareMediaByDuration : compareMediaByName;
  const sorted = [...media].sort(comparator);
  return order === 'desc' ? sorted.reverse() : sorted;
}
