// Which drone a ready-made opening shows. There are many of them, so the shelf
// is sorted by it.

import type { Drone } from './model.ts';

const DRONES: [drone: Drone, name: string][] = [
  ['any', 'Univerzálne'],
  ['mini3', 'DJI Mini 3'],
  ['mini4', 'DJI Mini 4 Pro'],
  ['mini5', 'DJI Mini 5 Pro'],
  ['fimimini', 'Fimi X8 Mini'],
  ['fimix8', 'Fimi X8 SE'],
];
const OWN = 'Vlastné';

/** The same ones in groups, the person's own at the top. */
export function byDrone<T extends { drone: Drone | null }>(list: readonly T[]): { drone: string; items: T[] }[] {
  return [[null, OWN] as const, ...DRONES]
    .map(([drone, name]) => ({ drone: name, items: list.filter((one) => one.drone === drone) }))
    .filter((group) => group.items.length > 0);
}
