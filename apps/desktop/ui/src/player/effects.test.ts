import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { halves, hits, view, WAYS, effectNow } from './effects.ts';
import type { Closer } from './effects.ts';

const rate = { num: 30, den: 1 };
const still = { motion: 'none', effect: 'none', part: 0.5, seconds: 1, length: 2, beat: 0 } as const;

// The same numbers as the test of the export.
test('beats fall into the clip they belong to', () => {
  const beats = [15, 30, 45, 60, 75, 90];
  assert.deepEqual(hits(beats, 30, 40, rate), [0, 15, 30]);
  assert.deepEqual(hits(beats, 31, 40, rate), [0, 14, 29]);
  assert.deepEqual(hits([0, 6, 12, 18, 24], 0, 30, rate), [0, 12, 24]);
  assert.deepEqual(hits([], 100, 40, rate), [0, 15, 30]);
});

test('a still clip shows the whole picture', () => {
  assert.deepEqual(view(still), { window: [0, 0, 1, 1], turn: 0 });
});

test('a pulse is strongest on the beat and gone before the next', () => {
  const wide = (beat: number | null) => view({ ...still, effect: 'pulse', beat }).window[2];
  assert.ok(Math.abs(wide(0) - 1 / 1.07) < 1e-9);
  assert.ok(wide(0.5) > 0.99);
  assert.equal(wide(null), 1);
});

test('a shake or a tilt never leaves the picture', () => {
  for (const effect of ['none', 'shake'] as const)
    for (const motion of ['none', 'roll_left', 'roll_right', 'drift_up', 'snap_in'] as const)
      for (let t = 0; t <= 1; t += 0.02) {
        const { window, turn } = view({ motion, effect, part: t, seconds: t, length: 1, beat: t / 2 });
        const [left, top, w, h] = window;
        // Corners in heights of the picture, around its middle.
        for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          const x = (dx * w * (16 / 9)) / 2;
          const y = (dy * h) / 2;
          const sx = (left + w / 2) * (16 / 9) + Math.cos(turn) * x + Math.sin(turn) * y;
          const sy = top + h / 2 + Math.cos(turn) * y - Math.sin(turn) * x;
          assert.ok(sx > -1e-9 && sx < 16 / 9 + 1e-9 && sy > -1e-9 && sy < 1 + 1e-9, `${motion} ${effect} ${t}`);
        }
      }
});

const place: Closer = { spot: { x: 7000, y: 3000 }, zoom: 200, way: 'in', quick: false };
/** Where the marked place is on the screen. */
const seen = (to: Closer, part: number, length = 29 / 30) => {
  const [left, top, w, h] = view({ motion: { to }, effect: 'none', part, seconds: part * length, length, beat: null }).window;
  return [(0.7 - left) / w, (0.3 - top) / h].map((v) => Number(v.toFixed(4)));
};

// The export is held to the same numbers in `the_camera_goes_to_the_marked_place`.
test('the camera goes to the marked place', () => {
  assert.deepEqual([seen(place, 0), seen(place, 1)], [[0.7, 0.3], [0.5, 0.5]]);
  assert.deepEqual(seen(place, 10 / 29), [0.658, 0.342]);
  const way = (way: Closer['way'], quick = false) => ({ ...place, way, quick });
  assert.deepEqual([seen(way('out'), 0), seen(way('out'), 1)], [[0.5, 0.5], [0.7, 0.3]]);
  assert.deepEqual([seen(way('return'), 0), seen(way('return'), 0.5), seen(way('return'), 1)], [[0.7, 0.3], [0.5, 0.5], [0.7, 0.3]]);
  assert.deepEqual([seen(way('stay'), 0), seen(way('stay'), 1)], [[0.5, 0.5], [0.5, 0.5]]);
  // A quick way takes as long in a long clip as in a short one.
  assert.deepEqual(seen(way('in', true), 0.7 / 8, 8), [0.5, 0.5]);
  assert.ok(seen(way('in', true), 0.35 / 8, 8)[0]! > 0.55);
});

test('a place at the edge keeps the picture filled', () => {
  for (const way of WAYS)
    for (let part = 0; part <= 1; part += 0.05) {
      const corner: Closer = { spot: { x: 10_000, y: 0 }, zoom: 250, way, quick: part > 0.5 };
      const [left, top, w, h] = view({ ...still, motion: { to: corner }, part }).window;
      assert.ok(left >= -1e-9 && top >= -1e-9 && left + w <= 1 + 1e-9 && top + h <= 1 + 1e-9);
    }
});

test('a divided clip goes to its place once', () => {
  const ways = (way: Closer['way']) => halves({ to: { ...place, way } }).map((m) => (typeof m === 'string' ? m : m.to.way));
  assert.deepEqual([ways('in'), ways('out'), ways('return')], [['in', 'stay'], ['stay', 'out'], ['in', 'out']]);
  assert.deepEqual(halves('push_in'), ['push_in', 'push_in']);
});

test('an effect comes and goes softly inside a clip and at once at its edges', () => {
  const thirty = { num: 30, den: 1 };
  const at = (local: number, part: { from: number; frames: number } | null) => effectNow(part, local, 90, 100, thirty);
  assert.deepEqual(at(0, null), { part: 0, seconds: 0, strength: 1 });
  assert.equal(at(99, null).part, 1, 'under the next transition too');
  const inside = { from: 30, frames: 45 };
  assert.deepEqual([29, 30, 36, 42, 63, 69, 75].map((f) => at(f, inside).strength), [0, 0, 0.5, 1, 1, 0.5, 0]);
  assert.equal(at(30, inside).part, 0);
  assert.equal(at(74, inside).part, 1);
  // A part that reaches the end of the clip goes on under the next transition.
  assert.equal(at(99, { from: 30, frames: 60 }).strength, 1);
});
