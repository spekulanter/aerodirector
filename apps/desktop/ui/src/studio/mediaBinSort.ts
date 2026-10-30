import type { MediaDescriptor } from '../bindings';

export type SortMode = 'name' | 'duration';
export type SortOrder = 'asc' | 'desc';

function filename(media: MediaDescriptor): string {
  return media.original_path.split(/[\\/]/).pop() || '';
}

export function compareMediaByName(a: MediaDescriptor, b: MediaDescriptor): number {
  return filename(a).localeCompare(filename(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function compareMediaByDuration(a: MediaDescriptor, b: MediaDescriptor): number {
  const left =
    BigInt(a.duration.ticks) *
    BigInt(a.duration.time_base.num) *
    BigInt(b.duration.time_base.den);
  const right =
    BigInt(b.duration.ticks) *
    BigInt(b.duration.time_base.num) *
    BigInt(a.duration.time_base.den);

  if (left === right) return compareMediaByName(a, b);
  return left < right ? -1 : 1;
}

export function sortMedia(
  media: MediaDescriptor[],
  mode: SortMode,
  order: SortOrder,
): MediaDescriptor[] {
  const compare = mode === 'duration' ? compareMediaByDuration : compareMediaByName;
  const direction = order === 'asc' ? 1 : -1;
  return [...media].sort((a, b) => direction * compare(a, b));
}
