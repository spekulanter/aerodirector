// Self-asserting tests for Source Monitor reset-marks pure logic.
// Run: node --experimental-strip-types src/studio/sourceMonitorReset.test.ts

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function marksAtDefault(markIn: number, markOut: number, frameCount: number): boolean {
  return markIn === 0 && markOut === Math.max(0, frameCount - 1);
}

function defaultMarkOut(frameCount: number): number {
  return Math.max(0, frameCount - 1);
}

// marksAtDefault: true when both marks are at clip boundaries.
assert(marksAtDefault(0, 99, 100) === true, 'marks at 0..99 for 100-frame clip should be default');
assert(marksAtDefault(0, 0, 1) === true, 'marks at 0..0 for single-frame clip should be default');
assert(marksAtDefault(0, 0, 0) === true, 'marks at 0..0 for zero-frame clip should be default');

// marksAtDefault: false when either mark has been moved.
assert(marksAtDefault(5, 99, 100) === false, 'markIn moved should not be default');
assert(marksAtDefault(0, 50, 100) === false, 'markOut moved should not be default');
assert(marksAtDefault(10, 20, 100) === false, 'both marks moved should not be default');

// defaultMarkOut: always last frame (or 0 for empty/single).
assert(defaultMarkOut(100) === 99, 'default markOut for 100 frames is 99');
assert(defaultMarkOut(1) === 0, 'default markOut for 1 frame is 0');
assert(defaultMarkOut(0) === 0, 'default markOut for 0 frames is 0');

// Round-trip: after reset, marksAtDefault must be true.
const frameCount = 240;
const resetIn = 0;
const resetOut = defaultMarkOut(frameCount);
assert(marksAtDefault(resetIn, resetOut, frameCount) === true, 'after reset marks should be at default');

console.log('All sourceMonitorReset tests passed.');
