// Focused tests for Inspector audio-slider commit deduplication and clamping.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/inspectorAudioDedup.test.ts
import { prepareGain, prepareFade, dedupCommit, AUDIO_GRID_FLICKS, FLICKS_PER_SEC, formatFadeForDisplay, formatGainForDisplay, computeHalfDurationSec } from './inspectorAudioDedup.ts';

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

// Background music text Enter blurs synchronously (onBlur commits) and then
// the key handler commits again. Slider input can likewise overlap mouseup,
// keyup and blur. The ref is updated before awaiting the edit, so all paths
// share the same last-committed value and create one undoable edit.
const bgmCommits: number[] = [];
let lastCommittedBgmVolume = -6;
function commitBgmVolume(rawValue: number) {
  const value = dedupCommit(prepareGain(rawValue), lastCommittedBgmVolume);
  if (value !== null) {
    lastCommittedBgmVolume = value;
    bgmCommits.push(value);
  }
}
commitBgmVolume(2.5); // text onBlur caused by Enter
commitBgmVolume(2.5); // Enter handler after blur
assert(bgmCommits.length === 1 && bgmCommits[0] === 2.5, 'Enter plus blur commits BGM volume once');
commitBgmVolume(7); // slider mouseup
commitBgmVolume(7); // slider keyup
commitBgmVolume(7); // slider blur
assert(bgmCommits.length === 2 && bgmCommits[1] === 7, 'slider event overlap creates one BGM volume edit');

// --- Simulated negative fade scenario ---
const fadeSubmitted: number[] = [];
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

// --- prepareFade floor alignment for odd half-durations ---
// At 29.97fps, 1 frame = 23,543,520 flicks. Half = 11,771,760 flicks.
// 11,771,760 / 14,700 = 800.8 → floor = 800 * 14,700 = 11,760,000.
// With Math.round this would be 801 * 14,700 = 11,774,700 > 11,771,760 (exceeds backend half-dur).
const halfFrameFlicks = 11_771_760; // half of 1 frame at 29.97fps
const halfFrameSecs = halfFrameFlicks / FLICKS_PER_SEC;
const prepared = prepareFade(1.0, halfFrameSecs); // 1s fade capped to half-frame
assert(prepared <= halfFrameFlicks, `prepareFade floor: ${prepared} <= ${halfFrameFlicks} (exact half-dur)`);
assert(prepared === 800 * AUDIO_GRID_FLICKS, `prepareFade floor: 800 grid units = ${800 * AUDIO_GRID_FLICKS}`);
assert(prepared % AUDIO_GRID_FLICKS === 0, 'prepareFade result is grid-aligned');

// --- Regression test: rejected backend edit does not trap later edits or replay stale on retry ---
// Simulates AudioSection queue logic:
// 1. Rejected edit pops head immediately, resets lastCommittedGain to clip's authoritative value.
// 2. Later valid edit is processed without waiting for Retry or being blocked.
// 3. Any retry mechanism will not replay stale rejected requests.
interface MockEditRequest {
  type: string;
  gain_db?: number;
}

let clipAuthoritativeGain = 0;
const queue: MockEditRequest[] = [];
let lastCommittedRef = clipAuthoritativeGain;
const processed: MockEditRequest[] = [];

async function mockDrainQueue(mockBackend: (req: MockEditRequest) => Promise<boolean>) {
  while (queue.length > 0) {
    const next = queue[0];
    let ok = false;
    try {
      ok = await mockBackend(next);
    } catch {
      ok = false;
    }
    queue.shift(); // always popped
    processed.push(next);
    if (!ok) {
      // Authoritative reset after rejection
      lastCommittedRef = clipAuthoritativeGain;
      continue;
    }
    if (next.gain_db !== undefined) {
      clipAuthoritativeGain = next.gain_db;
      lastCommittedRef = next.gain_db;
    }
  }
}

// Scenario 1: First request fails (rejected by backend), second request succeeds.
queue.push({ type: 'set_audio_gain', gain_db: 999 }); // invalid / rejected
queue.push({ type: 'set_audio_gain', gain_db: 3.0 }); // valid

await mockDrainQueue(async (req) => {
  return (req.gain_db ?? 0) <= 12; // reject > 12dB
});

assert(processed.length === 2, 'both requests processed; second request was not blocked by first failure');
assert(clipAuthoritativeGain === 3.0, 'authoritative gain updated by second valid request');
assert(lastCommittedRef === 3.0, 'lastCommitted tracking matches authoritative value');
assert(queue.length === 0, 'queue is completely drained');

// Scenario 2: Stale rejected request is not replayed on retry.
// Simulating retry action when error occurred:
const staleQueueLength = queue.length;
assert(staleQueueLength === 0, 'stale rejected request was popped and not left in queue for Retry');

// --- Regression: sub-millisecond fade survives display round-trip at 6 decimals ---
// A 48kHz one-sample fade = 1 grid unit = 14,700 flicks ≈ 0.0000208s.
// At .toFixed(3) this displayed as "0.000" and blur committed zero — data loss.
// At .toFixed(6) the display shows "0.000021" and parses back to a non-zero value.
const oneSampleFlicks = AUDIO_GRID_FLICKS; // 14,700
const oneSampleSec = oneSampleFlicks / FLICKS_PER_SEC;
assert(oneSampleSec > 0 && oneSampleSec < 0.001, 'one-sample fade is sub-millisecond');

// The old .toFixed(3) would round to "0.000" — verify this is indeed the bug
assert((oneSampleSec).toFixed(3) === '0.000', 'toFixed(3) loses sub-millisecond fade (the bug)');

// The fix: .toFixed(6) preserves microsecond precision
const displayText = oneSampleSec.toFixed(6);
assert(displayText !== '0.000000', `toFixed(6) preserves sub-millisecond fade: "${displayText}"`);
const parsedBack = parseFloat(displayText);
assert(parsedBack > 0, `parsed-back value is non-zero: ${parsedBack}`);

// Full round-trip: prepareFade → display → parse → prepareFade
const oneSamplePrepared = prepareFade(oneSampleSec);
assert(oneSamplePrepared === oneSampleFlicks, `prepareFade preserves one-sample: ${oneSamplePrepared} === ${oneSampleFlicks}`);
const redisplayed = (oneSamplePrepared / FLICKS_PER_SEC).toFixed(6);
const reparsed = parseFloat(redisplayed);
const reprepared = prepareFade(reparsed);
assert(reprepared === oneSamplePrepared, `full round-trip preserves value: ${reprepared} === ${oneSamplePrepared}`);

// Dedup: blur without editing should suppress commit (no data loss)
assert(dedupCommit(oneSamplePrepared, oneSamplePrepared) === null, 'dedup suppresses blur-without-edit on sub-millisecond fade');

// Verify a slightly larger sub-millisecond value (10 samples) also survives
const tenSamplesFlicks = 10 * AUDIO_GRID_FLICKS;
const tenSamplesSec = tenSamplesFlicks / FLICKS_PER_SEC;
const tenDisplay = tenSamplesSec.toFixed(6);
const tenParsed = parseFloat(tenDisplay);
const tenReprepared = prepareFade(tenParsed);
assert(tenReprepared === tenSamplesFlicks, `10-sample round-trip: ${tenReprepared} === ${tenSamplesFlicks}`);

console.log('All inspectorAudioDedup tests passed.');

// --- formatFadeForDisplay ---
// Zero fade
assert(formatFadeForDisplay(0) === '0.000000', 'formatFadeForDisplay(0) === "0.000000"');
// One second
assert(formatFadeForDisplay(FLICKS_PER_SEC) === '1.000000', 'formatFadeForDisplay(1s) === "1.000000"');
// Half second
assert(formatFadeForDisplay(FLICKS_PER_SEC / 2) === '0.500000', 'formatFadeForDisplay(0.5s) === "0.500000"');
// Sub-millisecond: one 48kHz sample = 14,700 flicks ≈ 0.0000208s
const fmtOneSampleFlicks = AUDIO_GRID_FLICKS;
const oneSampleDisplay = formatFadeForDisplay(fmtOneSampleFlicks);
assert(oneSampleDisplay === '0.000021', `formatFadeForDisplay(one sample) === "0.000021", got "${oneSampleDisplay}"`);
// Ten samples
const tenSamplesDisplay = formatFadeForDisplay(10 * AUDIO_GRID_FLICKS);
assert(tenSamplesDisplay === '0.000208', `formatFadeForDisplay(10 samples) === "0.000208", got "${tenSamplesDisplay}"`);
// Negative input clamped to 0
assert(formatFadeForDisplay(-1000) === '0.000000', 'formatFadeForDisplay negative clamped to 0');
// NaN treated as 0
assert(formatFadeForDisplay(NaN) === '0.000000', 'formatFadeForDisplay(NaN) === "0.000000"');
// Infinity treated as 0
assert(formatFadeForDisplay(Infinity) === '0.000000', 'formatFadeForDisplay(Infinity) === "0.000000"');
// Round-trip: format then parse should preserve value
const fmtOriginalFlicks = 12345 * AUDIO_GRID_FLICKS;
const fmtDisplay = formatFadeForDisplay(fmtOriginalFlicks);
const fmtParsed = parseFloat(fmtDisplay);
const fmtReprepared = prepareFade(fmtParsed);
assert(fmtReprepared === fmtOriginalFlicks, `formatFadeForDisplay round-trip preserves value: ${fmtReprepared} === ${fmtOriginalFlicks}`);

// --- formatGainForDisplay ---
// Zero gain
assert(formatGainForDisplay(0) === '0.0', 'formatGainForDisplay(0) === "0.0"');
// Positive gain
assert(formatGainForDisplay(6) === '6.0', 'formatGainForDisplay(6) === "6.0"');
// Negative gain
assert(formatGainForDisplay(-12) === '-12.0', 'formatGainForDisplay(-12) === "-12.0"');
// Fractional gain rounded to 1 decimal
assert(formatGainForDisplay(3.456) === '3.5', 'formatGainForDisplay(3.456) === "3.5"');
assert(formatGainForDisplay(-7.89) === '-7.9', 'formatGainForDisplay(-7.89) === "-7.9"');
// Clamping: below -60
assert(formatGainForDisplay(-61) === '-60.0', 'formatGainForDisplay(-61) clamped to "-60.0"');
// Clamping: above +12
assert(formatGainForDisplay(13) === '12.0', 'formatGainForDisplay(13) clamped to "12.0"');
// NaN treated as 0
assert(formatGainForDisplay(NaN) === '0.0', 'formatGainForDisplay(NaN) === "0.0"');
// Infinity clamped to max
assert(formatGainForDisplay(Infinity) === '12.0', 'formatGainForDisplay(Infinity) clamped to "12.0"');
assert(formatGainForDisplay(-Infinity) === '-60.0', 'formatGainForDisplay(-Infinity) clamped to "-60.0"');

// --- computeHalfDurationSec ---
// Zero duration
assert(computeHalfDurationSec(0) === 0, 'computeHalfDurationSec(0) === 0');
// 10 seconds = 10 * FLICKS_PER_SEC; half = 5 seconds
const tenSecFlicks = 10 * FLICKS_PER_SEC;
assert(computeHalfDurationSec(tenSecFlicks) === 5, 'computeHalfDurationSec(10s) === 5');
// 1 second; half = 0.5 seconds
assert(computeHalfDurationSec(FLICKS_PER_SEC) === 0.5, 'computeHalfDurationSec(1s) === 0.5');
// Negative duration clamped to 0
assert(computeHalfDurationSec(-1000) === 0, 'computeHalfDurationSec negative clamped to 0');
// NaN treated as 0
assert(computeHalfDurationSec(NaN) === 0, 'computeHalfDurationSec(NaN) === 0');
// Infinity treated as 0
assert(computeHalfDurationSec(Infinity) === 0, 'computeHalfDurationSec(Infinity) === 0');
// Integration: computeHalfDurationSec + prepareFade should respect the cap
const clipDurationFlicks = 4 * FLICKS_PER_SEC; // 4 seconds
const halfDur = computeHalfDurationSec(clipDurationFlicks); // 2 seconds
const fadeValue = prepareFade(3.0, halfDur); // try 3s fade, capped to 2s
const expectedMaxFade = prepareFade(2.0); // 2s aligned
assert(fadeValue === expectedMaxFade, `computeHalfDurationSec + prepareFade integration: ${fadeValue} === ${expectedMaxFade}`);

console.log('All new audio display helper tests passed.');
