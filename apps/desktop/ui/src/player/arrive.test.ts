import test from 'node:test';
import assert from 'node:assert/strict';
import { arrivalAt, partsOf } from './arrive.ts';

test('a title falls apart into letters with their marks, or into words', () => {
  assert.deepEqual(partsOf('Dom č. 5', 'typing'), ['D', 'o', 'm', ' ', 'č', '.', ' ', '5']);
  assert.deepEqual(partsOf('e\u0301a', 'letters'), ['e\u0301', 'a']);
  assert.deepEqual(partsOf('Ráno nad dedinou', 'words'), ['Ráno ', 'nad ', 'dedinou']);
  assert.deepEqual(partsOf('Ráno nad dedinou', 'rise'), ['Ráno nad dedinou']);
});

test('letters come one after the other and leave time to read', () => {
  const early = arrivalAt('typing', 8, 160, 3000);
  assert.deepEqual(early.parts, [1, 1, 1, 0, 0, 0, 0, 0]);
  assert.equal(early.halo, 0);
  assert.ok(arrivalAt('letters', 80, 0, 3000).ready <= 1201);
  const done = arrivalAt('words', 3, 3000, 3000);
  assert.deepEqual([done.parts, done.halo], [[1, 1, 1], 1]);
});
