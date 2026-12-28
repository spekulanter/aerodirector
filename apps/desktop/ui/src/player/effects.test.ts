import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { hits, view } from './effects.ts';

const rate = { num: 30, den: 1 };
const still = { motion: 'none', effect: 'none', part: 0.5, seconds: 1, beat: 0 } as const;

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
        const { window, turn } = view({ motion, effect, part: t, seconds: t, beat: t / 2 });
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
