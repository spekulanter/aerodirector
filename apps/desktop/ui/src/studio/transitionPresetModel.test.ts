// Self-asserting script for transitionPresetModel.ts
// Run with: node --experimental-strip-types transitionPresetModel.test.ts

import { resolveTransitionKind, transitionDurationAction, transitionKindAction, transitionPresetAction } from './transitionPresetModel.ts';
import type { TimelineClip } from '../bindings.ts';
import type { TransitionKind } from './transitionPresetModel.ts';

type TestAssert = {
  equal<Actual, Expected extends Actual>(actual: Actual, expected: Expected, message?: string): asserts actual is Expected;
  ok(value: unknown, message?: string): asserts value;
};

const assert: TestAssert = {
  equal(actual, expected, message = 'values should match') {
    if (actual !== expected) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  },
  ok(value, message = 'expected a truthy value') {
    if (!value) throw new Error(message);
  },
};

function makeClip(clipId: string, transitionFrames = 0, transitionKind: TransitionKind = 'fade'): TimelineClip {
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
    transition_in_frames: transitionFrames,
    transition_kind: transitionKind,
  };
}

// Test 1: demo mode → disabled
{
  const result = transitionPresetAction({
    clip: makeClip('c1'),
    preset: 'FADE_MEDIUM',
    fps: 24,
    mode: 'demo',
    busy: false,
  });
  assert.equal(result.kind, 'disabled');
  assert.ok(result.reason.includes('native app'));
  console.log('✓ Test 1 passed: demo mode returns disabled');
}

// Test 2: no clip → disabled
{
  const result = transitionPresetAction({
    clip: null,
    preset: 'FADE_SHORT',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'disabled');
  assert.ok(result.reason.includes('Select a clip'));
  console.log('✓ Test 2 passed: no clip returns disabled');
}

// Test 3: busy → disabled
{
  const result = transitionPresetAction({
    clip: makeClip('c1'),
    preset: 'FADE_LONG',
    fps: 30,
    mode: 'native',
    busy: true,
  });
  assert.equal(result.kind, 'disabled');
  assert.ok(result.reason.includes('in progress'));
  console.log('✓ Test 3 passed: busy returns disabled');
}

// Test 4: NONE preset → 0 frames at 24fps
{
  const result = transitionPresetAction({
    clip: makeClip('c1'),
    preset: 'NONE',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.frames, 0);
    assert.equal(result.request.type, 'set_transition');
    assert.equal(result.request.clip_id, 'c1');
    assert.equal(result.request.frames, 0);
  }
  console.log('✓ Test 4 passed: NONE preset generates 0 frames');
}

// Test 5: FADE_SHORT at 24fps → 12 frames
{
  const result = transitionPresetAction({
    clip: makeClip('c2'),
    preset: 'FADE_SHORT',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.frames, 12);
    assert.equal(result.request.type, 'set_transition');
    assert.equal(result.request.frames, 12);
  }
  console.log('✓ Test 5 passed: FADE_SHORT at 24fps → 12 frames');
}

// Test 6: FADE_MEDIUM at 30fps → 30 frames
{
  const result = transitionPresetAction({
    clip: makeClip('c3'),
    preset: 'FADE_MEDIUM',
    fps: 30,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.frames, 30);
    assert.equal(result.request.type, 'set_transition');
    assert.equal(result.request.frames, 30);
  }
  console.log('✓ Test 6 passed: FADE_MEDIUM at 30fps → 30 frames');
}

// Test 7: FADE_LONG at 24fps → 48 frames
{
  const result = transitionPresetAction({
    clip: makeClip('c4'),
    preset: 'FADE_LONG',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.frames, 48);
    assert.equal(result.request.type, 'set_transition');
    assert.equal(result.request.frames, 48);
  }
  console.log('✓ Test 7 passed: FADE_LONG at 24fps → 48 frames');
}

// Test 8: labels and descriptions are present
{
  const result = transitionPresetAction({
    clip: makeClip('c1'),
    preset: 'FADE_MEDIUM',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.ok(result.label.length > 0, 'label should be non-empty');
    assert.ok(result.description.length > 0, 'description should be non-empty');
  }
  console.log('✓ Test 8 passed: labels and descriptions present');
}

// Custom duration selection targets the selected clip and creates the native edit request.
{
  const result = transitionDurationAction({
    clip: makeClip('selected-clip'),
    seconds: 1.25,
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.request.type, 'set_transition');
    if (result.request.type === 'set_transition') {
      assert.equal(result.request.clip_id, 'selected-clip');
      assert.equal(result.request.frames, 30);
    }
  }
  console.log('✓ Custom duration selection creates set_transition for the selected clip');
}

// Durations map to the nearest renderer frame at the sequence frame rate.
{
  const result = transitionDurationAction({
    clip: makeClip('c5'),
    seconds: 0.52,
    fps: 30,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.frames, 16);
    if (result.request.type === 'set_transition') assert.equal(result.request.frames, 16);
  }
  console.log('✓ Custom duration rounds seconds to frames at sequence fps');
}

// Changing the kind preserves the existing duration and targets the selected clip.
{
  const result = transitionKindAction({
    clip: makeClip('kind-clip', 24, 'fade'),
    kind: 'wipeleft',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.request.type, 'set_transition');
    if (result.request.type === 'set_transition') {
      assert.equal(result.request.clip_id, 'kind-clip');
      assert.equal(result.request.frames, 24);
      assert.equal(result.request.kind, 'wipeleft');
    }
  }
  console.log('✓ Transition kind change preserves duration');
}

// Existing clips keep their selected fixed kind when duration presets are applied.
{
  const clip = makeClip('preset-clip', 24, 'slideup');
  assert.equal(resolveTransitionKind(clip), 'slideup');
  const result = transitionPresetAction({ clip, preset: 'FADE_SHORT', fps: 24, mode: 'native', busy: false });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready' && result.request.type === 'set_transition') {
    assert.equal(result.request.kind, 'slideup');
    assert.equal(result.request.frames, 12);
  }
  console.log('✓ Duration preset preserves selected transition kind');
}

console.log('\n✅ All transition model tests passed');
