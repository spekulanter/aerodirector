import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLOUR, extraOf, FAMILIES, familyOf, fragment, KINDS, LIGHT, needsOf, PLAIN } from './shaders.ts';
import { EFFECTS } from './effects.ts';
import type { Transition } from './transitions.ts';

const all = Object.keys(KINDS) as Transition[];

test('every transition has a program that draws it', () => {
  for (const kind of all) assert.ok(FAMILIES.includes(familyOf(kind)), kind);
  assert.equal(familyOf('fade'), 'simple');
  assert.equal(familyOf('pixelize'), 'simple');
  assert.equal(familyOf('whip_down'), 'whip');
  assert.equal(familyOf('spin'), 'rush');
  assert.equal(familyOf('blur'), 'blur');
  assert.equal(familyOf('beat_zoom'), 'landing');
  assert.equal(familyOf('zoom_blend'), 'closer');
  assert.equal(familyOf('zoom_punch'), 'punch');
  assert.equal(familyOf('lens'), 'lens');
  assert.equal(familyOf('lens_close'), 'closing');
  assert.equal(familyOf('negative'), 'negative');
  assert.equal(familyOf('torn_paper'), 'torn');
  assert.equal(familyOf('snapshot'), 'snapshot');
});

test('programs stay small, because a card needs long for a big one', () => {
  for (const family of FAMILIES) {
    for (const effects of [PLAIN, LIGHT, COLOUR, LIGHT | COLOUR]) {
      const text = fragment(family, effects);
      assert.ok(text.startsWith('#version 300 es'));
      // Both kinds meet only where two different effects blend into each other.
      assert.ok(text.length < (effects === (LIGHT | COLOUR) ? 9000 : 7600), `${family} has ${text.length} letters`);
      // A blur in every picture is what costs the most.
      assert.equal(text.includes('vec3 softB('), (effects & LIGHT) > 0 || family === 'blur', family);
      // Each picture is looked at in one place, or once in a loop.
      const looks = text.slice(text.indexOf('vec3 b(vec2 at) {')).split(/\b[ab]\(/).length;
      assert.ok(looks <= 12, `${family} looks ${looks} times`);
    }
  }
  assert.ok(!fragment('still', PLAIN).includes('rawA'));
});

test('a clip asks only for what its effect needs', () => {
  const blurred = EFFECTS.filter((e) => extraOf(e) === LIGHT);
  assert.deepEqual(blurred.sort(), ['dream', 'miniature', 'photo', 'sunlight']);
  for (const e of ['none', 'pulse', 'shake'] as const) assert.equal(extraOf(e), PLAIN);
  assert.equal(extraOf('window'), COLOUR);
});

test('a film says what it needs before the player comes to it', () => {
  const clip = (transition: Transition, transitionFrames: number, effect: 'none' | 'dream' = 'none') => ({ transition, transitionFrames, effect });
  assert.deepEqual(needsOf([clip('spin', 10), clip('zoom_punch', 10), clip('fade', 0, 'dream'), clip('blur', 12)]), [
    { transition: null, effects: PLAIN },
    { transition: null, effects: PLAIN },
    { transition: 'zoom_punch', effects: PLAIN },
    { transition: null, effects: LIGHT },
    { transition: null, effects: PLAIN },
    { transition: 'blur', effects: LIGHT },
  ]);
});
