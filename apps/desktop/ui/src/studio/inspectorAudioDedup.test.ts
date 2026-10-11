// Focused tests for Inspector audio-slider commit deduplication and clamping.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/inspectorAudioDedup.test.ts
import { prepareGain, prepareFade, dedupCommit, AUDIO_GRID_FLICKS, FLICKS_PER_SEC } from './inspectorAudioDedup.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- prepareGain ---
assert(prepareGain(0) === 0, 'prepareGain(0) === 0');
assert(prepareGain(-60) === -60, 'prepareGain(-60) === -60');
assert(prepareGain(12) === 12, 'prepareGain(12) === 12');
assert(prepareGain(-61) === -60, 'prepareGain clamps below -60');
assert(prepareGain(13) === 12, 'prepareGain clamps above +12');
assert(prepareGain(3.456) === 3.5, 'prepareGain rounds to 1 decimal');
assert(prepareGain(NaN) === 0, 'prepareGain(NaN) === 0');
assert(prepareGain(Infinity) === 0, 'prepareGain(Infinity) === 0');

// --- prepareFade ---
assert(prepareFade(0) === 0, 'prepareFade(0) === 0');
assert(prepareFade(-1) === 0, 'prepareFade clamps negative to 0');
assert(prepareFade(-0.001) === 0, 'prepareFade clamps tiny negative to 0');
assert(prepareFade(NaN) === 0, 'prepareFade(NaN) === 0');
assert(prepareFade(Infinity) === 0, 'prepareFade(Infinity) === 0');
// 1 second = 705_600_000 flicks; grid = 14_700; 705_600_000 / 14_700 = 48_000 exactly
assert(prepareFade(1) === 705_600_000, 'prepareFade(1s) aligns to 705600000 flicks');
// 0.5s = 352_800_000 flicks; 352_800_000 / 14_700 = 24_000 exactly
assert(prepareFade(0.5) === 352_800_000, 'prepareFade(0.5s) aligns to 352800000 flicks');
// Small value that doesn't align perfectly: 0.0001s = 70_560 flicks; 70_560 / 14_700 ≈ 4.8 → rounds to 5 * 14_700 = 73_500
assert(prepareFade(0.0001) === 5 * AUDIO_GRID_FLICKS, 'prepareFade snaps to grid');

// --- dedupCommit ---
assert(dedupCommit(5, 5) === null, 'dedupCommit suppresses identical value');
assert(dedupCommit(0, 0) === null, 'dedupCommit suppresses identical zero');
assert(dedupCommit(3.5, 0) === 3.5, 'dedupCommit passes through new value');
assert(dedupCommit(0, 3.5) === 0, 'dedupCommit passes through return to zero');
assert(dedupCommit(-10, -10) === null, 'dedupCommit suppresses identical negative');

// --- Simulated duplicate-commit scenario ---
// Simulates: user drags slider → mouseup fires commit, then blur fires commit again.
let submitted: number[] = [];
let lastCommitted = 0;

function simulateCommit(rawValue: number) {
  const prepared = prepareGain(rawValue);
  const value = dedupCommit(prepared, lastCommitted);
  if (value !== null) {
    lastCommitted = value;
    submitted.push(value);
  }
}

simulateCommit(5);    // mouseup
simulateCommit(5);    // blur (duplicate — must be suppressed)
simulateCommit(5);    // keyup (duplicate — must be suppressed)
assert(submitted.length === 1, `duplicate suppression: expected 1 submit, got ${submitted.length}`);
assert(submitted[0] === 5, 'submitted value is 5');

// Now user changes value
submitted = [];
lastCommitted = 5;
simulateCommit(8);
simulateCommit(8); // blur duplicate
assert(submitted.length === 1, `new value then duplicate: expected 1 submit, got ${submitted.length}`);
assert(submitted[0] === 8, 'submitted value is 8');

// --- Simulated negative fade scenario ---
let fadeSubmitted: number[] = [];
let lastFadeCommitted = 0;

function simulateFadeCommit(rawValue: number) {
  const prepared = prepareFade(rawValue);
  const value = dedupCommit(prepared, lastFadeCommitted);
  if (value !== null) {
    lastFadeCommitted = value;
    fadeSubmitted.push(value);
  }
}

simulateFadeCommit(-1);  // negative input → clamped to 0 → same as lastCommitted → suppressed
assert(fadeSubmitted.length === 0, `negative fade clamped to 0 matches initial, should suppress`);

simulateFadeCommit(0.5); // valid new value
assert(fadeSubmitted.length === 1, 'valid fade submitted once');
assert(fadeSubmitted[0] === 352_800_000, 'fade value is 0.5s in flicks');

// --- prepareFade with maxSeconds cap ---
// 1s fade capped to 0.25s max → 0.25s aligned
assert(prepareFade(1.0, 0.25) === prepareFade(0.25), 'prepareFade caps to maxSeconds');
// 0.1s fade with 0.5s max → no capping needed
assert(prepareFade(0.1, 0.5) === prepareFade(0.1), 'prepareFade no cap when under max');
// 0 fade with any max → 0
assert(prepareFade(0, 0.5) === 0, 'prepareFade zero stays zero with cap');
// Negative fade with cap → 0
assert(prepareFade(-1, 0.5) === 0, 'prepareFade negative clamped to 0 with cap');
// maxSeconds = 0 → always 0
assert(prepareFade(1.0, 0) === 0, 'prepareFade maxSeconds=0 forces 0');

console.log('All inspectorAudioDedup tests passed.');
