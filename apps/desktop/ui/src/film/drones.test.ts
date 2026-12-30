import assert from 'node:assert/strict';
import test from 'node:test';
import { byDrone } from './drones.ts';
import type { Drone } from './model.ts';

test('openings are sorted by the drone they show', () => {
  const list: { id: string; drone: Drone | null }[] = [
    { id: 'svetlo', drone: 'any' },
    { id: 'dovnutra8se', drone: 'fimix8' },
    { id: 'makro3', drone: 'mini3' },
    { id: 'vrstvy', drone: 'mini4' },
    { id: 'dovnutra3', drone: 'mini3' },
    { id: 'own17988', drone: null },
  ];
  assert.deepEqual(
    byDrone(list).map((g) => [g.drone, ...g.items.map((i) => i.id)]),
    [
      ['Vlastné', 'own17988'],
      ['Univerzálne', 'svetlo'],
      ['DJI Mini 3', 'makro3', 'dovnutra3'],
      ['DJI Mini 4 Pro', 'vrstvy'],
      ['Fimi X8 SE', 'dovnutra8se'],
    ],
  );
});
