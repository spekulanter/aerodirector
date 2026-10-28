import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTransitionKind,
  isValidTransitionKind,
  needsTransitionKindUpdate,
  resolveTransitionKind,
  type TransitionKind,
} from './oneTapTransitionKind.ts';
import type { TimelineClip } from '../bindings.ts';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: 'clip-1',
    media_id: 'media-1',
    sequence_start: 0,
    duration: 1000,
    source_in: { ticks: '0', time_base: { num: 1, den: 24 } },
    source_out: { ticks: '24000', time_base: { num: 24, den: 1 } },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    transition_kind: 'fade',
    ...overrides,
  };
}

test('isValidTransitionKind accepts valid kinds', () => {
  assert.equal(isValidTransitionKind('cut'), true);
  assert.equal(isValidTransitionKind('fade'), true);
  assert.equal(isValidTransitionKind('wipeleft'), true);
  assert.equal(isValidTransitionKind('wiperight'), true);
  assert.equal(isValidTransitionKind('slideleft'), true);
  assert.equal(isValidTransitionKind('slideright'), true);
});

test('isValidTransitionKind rejects invalid kinds', () => {
  assert.equal(isValidTransitionKind('invalid'), false);
  assert.equal(isValidTransitionKind(''), false);
  assert.equal(isValidTransitionKind('FADE'), false);
});

test('resolveTransitionKind defaults to fade for missing/invalid', () => {
  assert.equal(resolveTransitionKind(makeClip({ transition_kind: '' })), 'fade');
  assert.equal(resolveTransitionKind(makeClip({ transition_kind: 'invalid' })), 'fade');
  assert.equal(resolveTransitionKind(makeClip({ transition_kind: 'fade' })), 'fade');
  assert.equal(resolveTransitionKind(makeClip({ transition_kind: 'cut' })), 'cut');
  assert.equal(resolveTransitionKind(makeClip({ transition_kind: 'wipeleft' })), 'wipeleft');
});

test('applyTransitionKind generates correct requests for cut', () => {
  const clips = [makeClip({ clip_id: 'c1' }), makeClip({ clip_id: 'c2' })];
  const requests = applyTransitionKind(clips, 'cut');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].type, 'set_transition');
  assert.equal(requests[0].clip_id, 'c1');
  assert.equal(requests[0].frames, 0);
  assert.equal(requests[0].kind, 'fade'); // cut uses 0 frames, kind doesn't matter
  assert.equal(requests[1].clip_id, 'c2');
  assert.equal(requests[1].frames, 0);
});

test('applyTransitionKind generates correct requests for fade', () => {
  const clips = [makeClip({ clip_id: 'c1' })];
  const requests = applyTransitionKind(clips, 'fade');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].frames, 24);
  assert.equal(requests[0].kind, 'fade');
});

test('applyTransitionKind generates correct requests for wipe', () => {
  const clips = [makeClip({ clip_id: 'c1' })];
  const requests = applyTransitionKind(clips, 'wipeleft');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].frames, 24);
  assert.equal(requests[0].kind, 'wipeleft');
});

test('needsTransitionKindUpdate detects when update is needed', () => {
  const clips = [makeClip({ transition_in_frames: 0, transition_kind: 'fade' })];
  assert.equal(needsTransitionKindUpdate(clips, 'fade'), true); // needs 24 frames
  assert.equal(needsTransitionKindUpdate(clips, 'cut'), false); // already cut
});

test('needsTransitionKindUpdate detects kind mismatch', () => {
  const clips = [makeClip({ transition_in_frames: 24, transition_kind: 'fade' })];
  assert.equal(needsTransitionKindUpdate(clips, 'fade'), false);
  assert.equal(needsTransitionKindUpdate(clips, 'wipeleft'), true); // kind mismatch
});
