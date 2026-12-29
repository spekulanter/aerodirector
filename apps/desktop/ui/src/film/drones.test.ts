import assert from 'node:assert/strict';
import test from 'node:test';
import { byDrone } from './drones.ts';

test('openings are sorted by the drone they show', () => {
  const ids = ['svetlo', 'suciastky', 'vrstvy', 'skladacka', 'dovnutra3', 'dovnutra4', 'dovnutra5', 'dovnutra8mini', 'roztiahnutie8se'];
  const list = [...ids.map((id) => ({ id, own: null })), { id: 'own17988', own: {} }];
  assert.deepEqual(
    byDrone(list).map((g) => [g.drone, ...g.items.map((i) => i.id)]),
    [
      ['Vlastné', 'own17988'],
      ['DJI Mini 3', 'svetlo', 'suciastky', 'dovnutra3'],
      ['DJI Mini 4 Pro', 'vrstvy', 'dovnutra4'],
      ['DJI Mini 5 Pro', 'skladacka', 'dovnutra5'],
      ['Fimi X8 Mini', 'dovnutra8mini'],
      ['Fimi X8 SE', 'roztiahnutie8se'],
    ],
  );
});
