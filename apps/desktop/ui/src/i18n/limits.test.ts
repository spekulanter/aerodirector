import assert from 'node:assert/strict';
import test from 'node:test';
import { againText, limitName } from './sk.ts';

test('an allowance says in plain words how long it lasts and when it is full again', () => {
  assert.deepEqual([60, 180, 300, 10_080, 43_200].map(limitName), ['1 hodina', '3 hodiny', '5 hodín', 'Týždeň', '30 dní']);
  const now = new Date(2026, 11, 28, 22, 0).getTime();
  const at = (day: number, hour: number, minute = 0) => againText(new Date(2026, 11, day, hour, minute).getTime(), now);
  assert.equal(at(28, 23, 5), 'o 23:05');
  assert.equal(at(29, 0, 20), 'zajtra o 0:20');
  assert.equal(at(31, 3), 'vo štvrtok o 3:00');
  assert.equal(at(40, 9), '9. 1. o 9:00');
});
