// Self-asserting script, same convention as trimModel.test.ts.
// Run: node --experimental-strip-types src/studio/stepModel.test.ts
import { multiFrameDelta } from './stepModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const FRAME_24 = 23_520_000; // 1 frame at 24fps

// Left produces negative delta.
assert(multiFrameDelta('left', 10, FRAME_24) === -10 * FRAME_24, 'left 10 frames at 24fps');

// Right produces positive delta.
assert(multiFrameDelta('right', 10, FRAME_24) === 10 * FRAME_24, 'right 10 frames at 24fps');

// Unit grid.
assert(multiFrameDelta('left', 10, 1) === -10, 'left with unit grid');
assert(multiFrameDelta('right', 10, 1) === 10, 'right with unit grid');

// Custom step size.
assert(multiFrameDelta('right', 5, 100) === 500, 'right 5 steps of 100');
assert(multiFrameDelta('left', 3, 1000) === -3000, 'left 3 steps of 1000');

// Zero step size.
assert(multiFrameDelta('left', 0, FRAME_24) === 0, 'zero step size');
assert(multiFrameDelta('right', 0, FRAME_24) === 0, 'zero step size right');
