// Which drone a ready-made opening shows. There are many of them, so the shelf
// is sorted by it.

/** The end of its id, or all of it, says which drone it is. */
const DRONES: [drone: string, ids: RegExp][] = [
  ['DJI Mini 4 Pro', /^(vrstvy|dovnutra4)$/],
  ['DJI Mini 5 Pro', /^(skladacka|dovnutra5)$/],
  ['Fimi X8 Mini', /8mini$/],
  ['Fimi X8 SE', /8se$/],
];
const FIRST = 'DJI Mini 3';
const OWN = 'Vlastné';

/** The same ones in groups, the person's own at the top. */
export function byDrone<T extends { id: string; own: object | null }>(list: readonly T[]): { drone: string; items: T[] }[] {
  const drone = (one: T) => (one.own ? OWN : (DRONES.find(([, ids]) => ids.test(one.id))?.[0] ?? FIRST));
  return [OWN, FIRST, ...DRONES.map(([name]) => name)]
    .map((name) => ({ drone: name, items: list.filter((one) => drone(one) === name) }))
    .filter((group) => group.items.length > 0);
}
