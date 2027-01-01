import assert from 'node:assert/strict';
import { test } from 'node:test';
import { besideOf, findTasks, HELP, placeOf, tourOf } from './places.ts';

test('every step leads to a part of the screen that is described', () => {
  for (const step of [...HELP.tasks.flatMap((t) => t.steps), ...tourOf('quick'), ...tourOf('studio')]) {
    assert.ok(placeOf(step.place), step.place);
    assert.ok(step.do.length > 0);
  }
  for (const mode of ['quick', 'studio'] as const) {
    assert.ok(tourOf(mode).every((s) => placeOf(s.place)!.in.includes(mode)));
  }
  assert.equal(new Set(HELP.places.map((p) => p.id)).size, HELP.places.length);
  assert.equal(new Set(HELP.tasks.map((t) => t.id)).size, HELP.tasks.length);
  assert.ok(HELP.tasks.every((t) => HELP.groups[t.group]));
});

test('things are found by the words people use', () => {
  const first = (text: string) => findTasks(text)[0]?.id;
  assert.equal(first('ako spomalím záber'), 'speed');
  assert.equal(first('zvuk auta'), 'sounds');
  assert.equal(first('vlastna hudba'), 'own-music');
  assert.equal(first('prechody'), 'join');
  assert.equal(first('titulok'), 'title');
  assert.equal(first('export'), 'export');
  assert.equal(first('zväčšiť panel'), 'sizes');
  assert.equal(first('intro'), 'intro');
  assert.equal(first('vymeniť hudbu'), 'swap-music');
  assert.equal(first('priblížiť os'), 'timeline');
  assert.equal(findTasks('').length, HELP.tasks.length);
  assert.deepEqual(findTasks('xyzxyz'), []);
});

test('the card stays on the screen and beside what it speaks about', () => {
  const screen = { width: 1280, height: 720 };
  const card = { width: 340, height: 180 };
  const boxes = [
    { left: 0, top: 48, width: 276, height: 420 },
    { left: 964, top: 48, width: 316, height: 672 },
    { left: 0, top: 560, width: 964, height: 100 },
    { left: 1190, top: 8, width: 80, height: 32 },
    { left: 276, top: 48, width: 688, height: 420 },
  ];
  for (const box of boxes) {
    const { left, top } = besideOf(box, card, screen);
    assert.ok(left >= 0 && top >= 0 && left + card.width <= screen.width && top + card.height <= screen.height);
    const over = left < box.left + box.width && left + card.width > box.left && top < box.top + box.height && top + card.height > box.top;
    assert.ok(!over, JSON.stringify(box));
  }
  // Nothing beside it is large enough: in the middle.
  assert.deepEqual(besideOf({ left: 0, top: 0, width: 1280, height: 720 }, card, screen), { left: 470, top: 270 });
});
