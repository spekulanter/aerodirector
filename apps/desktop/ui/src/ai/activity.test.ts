import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, follow, sentText } from './activity.ts';
import type { Activity, Entry } from './activity.ts';

const step = (more: Partial<Activity>): Activity => ({
  tool: 'look_at_footage',
  done: false,
  ok: true,
  pictures: 0,
  count: null,
  error: null,
  ...more,
});

test('a finished step takes the place of the running one', () => {
  let log: Entry[] = follow([], step({}));
  log = follow(log, step({ done: true, count: 24, pictures: 24 }));
  log = follow(log, step({ tool: 'make_film' }));
  assert.deepEqual(
    log.map((e) => [e.id, describe(e)]),
    [
      [1, 'Pozrel 24 záberov'],
      [2, 'Skladá film…'],
    ],
  );
});

test('steps done at the same time all come to an end', () => {
  let log: Entry[] = [];
  for (const [tool, done] of [
    ['look_at_film', false],
    ['check_film', false],
    ['look_at_film', true],
    ['check_film', true],
  ] as const) {
    log = follow(log, step({ tool, done }));
  }
  assert.deepEqual(log.map(describe), ['Pozrel si hotový film', 'Kontrola prešla']);
});

test('words follow the number and a failure is not called done', () => {
  assert.equal(describe(step({ done: true, count: 1 })), 'Pozrel 1 záber');
  assert.equal(describe(step({ done: true, count: 3 })), 'Pozrel 3 zábery');
  assert.match(describe(step({ done: true, ok: false })), /nepodarilo/);
  assert.equal(describe(step({ tool: 'check_film', done: true, count: 0 })), 'Kontrola prešla');
  assert.equal(describe(step({ tool: 'check_film', done: true, count: 1 })), 'Kontrola našla 1 nedostatok');
  assert.equal(describe(step({ tool: 'something_new', done: true })), 'Hotovo');
});

test('says what left the computer', () => {
  assert.match(sentText(0), /neodišiel žiadny obrázok/);
  assert.equal(sentText(2), 'Odišli 2 náhľady. Žiadne video ani poloha.');
  assert.equal(sentText(71), 'Odišlo 71 náhľadov. Žiadne video ani poloha.');
  assert.equal(sentText(2, true), 'Odišli 2 náhľady a zvuk filmu. Žiadne video ani poloha.');
  assert.equal(sentText(0, true), 'Odišiel zvuk filmu. Žiadne video ani poloha.');
});
