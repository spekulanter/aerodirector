// The sizes a ready-made opening can be had in, and which of them are on this
// computer. The rest is fetched when somebody wants it.

import type { Quality, Ready, ReadySize } from './model.ts';

export type SizeFilter = Quality | 'all';

export const SIZE_NAME: Record<Quality, string> = { '2k': '2K', '4k': '4K' };

/** What the shelf shows for a filter. An own one has a single size. */
export const hasSize = (one: Ready, filter: SizeFilter) =>
  filter === 'all' || (one.own ? one.own.quality === filter : one.sizes.some((s) => s.quality === filter));

/** Whether there is anything to choose between. */
export const areMixed = (list: readonly Ready[]) =>
  (['2k', '4k'] as const).every((size) => list.some((one) => hasSize(one, size)));

const biggest = (sizes: ReadySize[]) => [...sizes].sort((a, b) => b.quality.localeCompare(a.quality))[0];

/** The size to use: the one of the filter, else the biggest that is here, else
 * the biggest there is. Null for an own one, which has no choice. */
export function sizeToUse(one: Ready, filter: SizeFilter): ReadySize | null {
  if (one.own) return null;
  if (filter !== 'all') return one.sizes.find((s) => s.quality === filter) ?? null;
  return biggest(one.sizes.filter((s) => s.here)) ?? biggest(one.sizes) ?? null;
}

export const keyOf = (id: string, quality: Quality) => `${id}@${quality}`;

/** The name without the size that was asked for. */
export const idOf = (key: string) => key.split('@')[0] ?? key;

/** What is still to be fetched of these: names and how much it is. */
export function missingOf(list: readonly Ready[], filter: SizeFilter): { keys: string[]; bytes: number } {
  const sizes = list.flatMap((one) => {
    // Without a filter one size is enough, and the smaller one comes sooner.
    if (filter === 'all') return one.own || one.sizes.some((s) => s.here) ? [] : one.sizes.slice(0, 1).map((s) => ({ one, s }));
    return one.sizes.filter((s) => s.quality === filter && !s.here).map((s) => ({ one, s }));
  });
  return { keys: sizes.map(({ one, s }) => keyOf(one.id, s.quality)), bytes: sizes.reduce((sum, { s }) => sum + s.bytes, 0) };
}

export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))}\u00a0MB`;
