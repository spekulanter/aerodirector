import test from 'node:test';
import assert from 'node:assert/strict';
import { Clock, isHeard } from './clock.ts';

/** The browser's frames, one at a time. */
function stage() {
  let now = 0;
  let next: ((at: number) => void) | null = null;
  const before = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame, performance: globalThis.performance };
  globalThis.requestAnimationFrame = (tick) => {
    next = tick;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {
    next = null;
  };
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
  return {
    pass: (ms: number) => {
      now += ms;
      const tick = next;
      next = null;
      tick?.(now);
    },
    end: () => {
      globalThis.requestAnimationFrame = before.raf;
      globalThis.cancelAnimationFrame = before.caf;
      Object.defineProperty(globalThis, 'performance', { value: before.performance, configurable: true });
    },
  };
}

test('the film runs as many times faster as was chosen, from where it stands', () => {
  const time = stage();
  try {
    const clock = new Clock();
    clock.setFilm({ num: 30, den: 1 }, 3000);
    clock.play();
    time.pass(1000);
    assert.equal(clock.frame, 30);
    clock.setSpeed(4);
    assert.equal(clock.frame, 30);
    time.pass(1000);
    assert.equal(clock.frame, 150);
    clock.setSpeed(1);
    time.pass(1000);
    assert.equal(clock.frame, 180);
  } finally {
    time.end();
  }
});

test('faster and slower go step by step and stop at the ends', () => {
  const clock = new Clock();
  const steps = [1, 1, 1, 1, -1].map((by) => {
    clock.hurry(by as 1 | -1);
    return clock.speed;
  });
  assert.deepEqual(steps, [2, 4, 8, 8, 4]);
  for (let i = 0; i < 4; i += 1) clock.hurry(-1);
  assert.equal(clock.speed, 1);
  assert.deepEqual(([1, 2, 4, 8] as const).map(isHeard), [true, true, false, false]);
});
