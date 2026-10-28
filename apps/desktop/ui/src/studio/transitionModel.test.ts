// Self-asserting script for transitionModel.ts
// Run with: node --experimental-strip-types transitionModel.test.ts

import { strict as assert } from 'node:assert';
import { transitionDurationAction, transitionPresetAction, transitionKindAction, resolveTransitionKind } from './transitionModel.ts';
import type { TimelineClip } from '../bindings.ts';

function makeClip(clipId: string, transitionFrames = 0, kind = 'fade'): TimelineClip {
  return {
    clip_id: clipId,
    media_id: `media-${clipId}`,
    sequence_start: 0,
    duration: 30,
    source_in: { num: '0', den: '1' },
    source_out: { num: '30', den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: transitionFrames,
    transition_kind: kind,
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
    if (result.request.type === 'set_transition') {
      assert.equal(result.request.clip_id, 'c1');
      assert.equal(result.request.frames, 0);
      assert.equal(result.request.kind, 'fade');
    }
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
      assert.equal(result.request.kind, 'fade');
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

// Transition kind action preserves current duration and changes the kind.
{
  const result = transitionKindAction({
    clip: makeClip('c6', 24, 'fade'),
    kind: 'wipeleft',
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.equal(result.request.type, 'set_transition');
    if (result.request.type === 'set_transition') {
      assert.equal(result.request.clip_id, 'c6');
      assert.equal(result.request.frames, 24);
      assert.equal(result.request.kind, 'wipeleft');
    }
  }
  console.log('✓ Transition kind action preserves frames and sets kind');
}

// resolveTransitionKind defaults to "fade" for unknown kinds.
{
  assert.equal(resolveTransitionKind(makeClip('c7', 0, 'fade')), 'fade');
  assert.equal(resolveTransitionKind(makeClip('c8', 0, 'wipeleft')), 'wipeleft');
  assert.equal(resolveTransitionKind(makeClip('c9', 0, 'unknown')), 'fade');
  assert.equal(resolveTransitionKind(makeClip('c10', 0, '')), 'fade');
  console.log('✓ resolveTransitionKind handles known and unknown kinds');
}

// Duration description includes the transition kind label.
{
  const result = transitionDurationAction({
    clip: makeClip('c11', 0, 'slideleft'),
    seconds: 1.0,
    fps: 24,
    mode: 'native',
    busy: false,
  });
  assert.equal(result.kind, 'ready');
  if (result.kind === 'ready') {
    assert.ok(result.description.includes('slide left'), `description should mention kind: ${result.description}`);
  }
  console.log('✓ Duration description includes transition kind label');
}

console.log('\n✅ All transition model tests passed');
