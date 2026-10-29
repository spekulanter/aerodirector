// Self-asserting script for fadeTransitionTemplate.ts
// Run with: node --experimental-strip-types fadeTransitionTemplate.test.ts

import {
  applyFadeTransition,
  clearFadeTransitions,
  TRANSITION_PRESETS,
} from './fadeTransitionTemplate.ts';
import type { TimelineClip } from '../bindings.ts';

type TestAssert = {
  equal<Actual, Expected extends Actual>(actual: Actual, expected: Expected, message?: string): asserts actual is Expected;
  ok(value: unknown, message?: string): asserts value;
  deepEqual(actual: unknown, expected: unknown, message?: string): void;
  throws(callback: () => unknown, expected: RegExp, message?: string): void;
};

const assert: TestAssert = {
  equal(actual, expected, message = 'values should match') {
    if (actual !== expected) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  },
  ok(value, message = 'expected a truthy value') {
    if (!value) throw new Error(message);
  },
  deepEqual(actual: unknown, expected: unknown, message = 'values should deeply match') {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(message);
  },
  throws(callback: () => unknown, expected: RegExp, message = 'expected callback to throw') {
    try {
      callback();
    } catch (error) {
      if (expected.test(String(error))) return;
      throw new Error(`${message}: ${String(error)}`);
    }
    throw new Error(message);
  },
};

// Test helpers
function makeClip(clipId: string): TimelineClip {
  return {
    clip_id: clipId,
    media_id: `media-${clipId}`,
    sequence_start: 0,
    duration: 30,
    source_in: { num: '0', den: '1' },
    source_out: { num: '30', den: '1' },
    protected: false,
    muted: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    transition_kind: 'fade',
  };
}

// Test 1: applyFadeTransition generates correct EditRequests
{
  const clips = [makeClip('c1'), makeClip('c2'), makeClip('c3')];
  const requests = applyFadeTransition(clips, 24);

  assert.equal(requests.length, 2, 'Should generate 2 requests (skip first clip)');
  assert.equal(requests[0].type, 'set_transition');
  assert.equal(requests[0].clip_id, 'c2');
  assert.equal(requests[0].frames, 24);
  assert.equal(requests[1].type, 'set_transition');
  assert.equal(requests[1].clip_id, 'c3');
  assert.equal(requests[1].frames, 24);
  console.log('✓ Test 1 passed: applyFadeTransition generates correct EditRequests');
}

// Test 2: applyFadeTransition with 0 frames clears transitions
{
  const clips = [makeClip('c1'), makeClip('c2')];
  const requests = applyFadeTransition(clips, 0);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].type, 'set_transition');
  assert.equal(requests[0].frames, 0);
  console.log('✓ Test 2 passed: applyFadeTransition with 0 frames clears transitions');
}

// Test 3: clearFadeTransitions is equivalent to applyFadeTransition(clips, 0)
{
  const clips = [makeClip('c1'), makeClip('c2'), makeClip('c3')];
  const clear = clearFadeTransitions(clips);
  const zero = applyFadeTransition(clips, 0);

  assert.deepEqual(clear, zero, 'clearFadeTransitions should match applyFadeTransition(clips, 0)');
  console.log('✓ Test 3 passed: clearFadeTransitions is equivalent to applyFadeTransition(clips, 0)');
}

// Test 4: applyFadeTransition rejects negative frames
{
  const clips = [makeClip('c1'), makeClip('c2')];
  assert.throws(
    () => applyFadeTransition(clips, -1),
    /transitionFrames must be non-negative/,
    'Should reject negative frames',
  );
  console.log('✓ Test 4 passed: applyFadeTransition rejects negative frames');
}

// Test 5: applyFadeTransition handles single clip (no transitions possible)
{
  const clips = [makeClip('c1')];
  const requests = applyFadeTransition(clips, 24);

  assert.equal(requests.length, 0, 'Single clip should have no transitions');
  console.log('✓ Test 5 passed: applyFadeTransition handles single clip');
}

// Test 6: applyFadeTransition handles empty clip list
{
  const requests = applyFadeTransition([], 24);

  assert.equal(requests.length, 0, 'Empty clip list should return empty requests');
  console.log('✓ Test 6 passed: applyFadeTransition handles empty clip list');
}

// Test 7: TRANSITION_PRESETS has expected values
{
  assert.equal(TRANSITION_PRESETS.NONE, 0);
  assert.equal(TRANSITION_PRESETS.FADE_MEDIUM_24, 24);
  assert.equal(TRANSITION_PRESETS.FADE_MEDIUM_30, 30);
  console.log('✓ Test 7 passed: TRANSITION_PRESETS has expected values');
}

// Test 8: EditRequests have correct shape for backend consumption
{
  const clips = [makeClip('c1'), makeClip('c2')];
  const requests = applyFadeTransition(clips, 24);

  const req = requests[0];
  assert.equal(req.type, 'set_transition');
  assert.equal(typeof req.clip_id, 'string');
  assert.equal(typeof req.frames, 'number');
  assert.ok(req.clip_id.length > 0, 'clip_id should be non-empty string');
  assert.ok(req.frames >= 0, 'frames should be non-negative');
  console.log('✓ Test 8 passed: EditRequests have correct shape for backend consumption');
}

console.log('\n✅ All fadeTransitionTemplate tests passed!');
