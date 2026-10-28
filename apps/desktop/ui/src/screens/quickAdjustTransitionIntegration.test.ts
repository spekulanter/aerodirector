// Tests for quickAdjustTransitionIntegration pure helpers.
// Run with: node --experimental-strip-types quickAdjustTransitionIntegration.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQuickAdjustTransition,
  needsQuickAdjustTransitionUpdate,
  formatQuickAdjustTransitionLabel,
} from './quickAdjustTransitionIntegration.ts';
import type { TimelineClip } from '../bindings.ts';

function makeClip(clipId: string, transitionFrames = 0): TimelineClip {
  return {
    clip_id: clipId,
    media_id: `media-${clipId}`,
    source_path: `/media/${clipId}.mp4`,
    sequence_start: 0,
    duration: 100,
    in_point: { num: '0', den: '1' },
    out_point: { num: '100', den: '1' },
    trim_start: { num: '0', den: '1' },
    trim_end: { num: '0', den: '1' },
    transition_in_frames: transitionFrames,
    protected: false,
  } as TimelineClip;
}

describe('applyQuickAdjustTransition', () => {
  it('returns empty array for empty clips', () => {
    const result = applyQuickAdjustTransition([], 'FADE_SHORT', 24);
    assert.deepEqual(result, []);
  });

  it('skips first clip (no preceding clip)', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    const result = applyQuickAdjustTransition(clips, 'FADE_SHORT', 24);
    assert.equal(result.length, 1);
    assert.equal(result[0].clip_id, 'c2');
    assert.equal(result[0].type, 'set_transition');
    assert.equal(result[0].frames, 12); // FADE_SHORT at 24fps
  });

  it('generates correct frame counts at 24fps', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0), makeClip('c3', 0)];
    
    const short = applyQuickAdjustTransition(clips, 'FADE_SHORT', 24);
    assert.equal(short[0].frames, 12);
    
    const medium = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 24);
    assert.equal(medium[0].frames, 24);
    
    const long = applyQuickAdjustTransition(clips, 'FADE_LONG', 24);
    assert.equal(long[0].frames, 48);
  });

  it('generates correct frame counts at 30fps', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    
    const short = applyQuickAdjustTransition(clips, 'FADE_SHORT', 30);
    assert.equal(short[0].frames, 15);
    
    const medium = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 30);
    assert.equal(medium[0].frames, 30);
    
    const long = applyQuickAdjustTransition(clips, 'FADE_LONG', 30);
    assert.equal(long[0].frames, 60);
  });

  it('NONE preset generates 0 frames', () => {
    const clips = [makeClip('c1', 12), makeClip('c2', 12)];
    const result = applyQuickAdjustTransition(clips, 'NONE', 24);
    assert.equal(result.length, 1);
    assert.equal(result[0].frames, 0);
  });

  it('skips clips already matching target frames', () => {
    const clips = [
      makeClip('c1', 0),
      makeClip('c2', 12), // already FADE_SHORT
      makeClip('c3', 0),
    ];
    const result = applyQuickAdjustTransition(clips, 'FADE_SHORT', 24);
    assert.equal(result.length, 1);
    assert.equal(result[0].clip_id, 'c3');
  });

  it('returns empty when all clips already match', () => {
    const clips = [
      makeClip('c1', 0),
      makeClip('c2', 24),
      makeClip('c3', 24),
    ];
    const result = applyQuickAdjustTransition(clips, 'FADE_MEDIUM', 24);
    assert.deepEqual(result, []);
  });
});

describe('needsQuickAdjustTransitionUpdate', () => {
  it('returns false for empty clips', () => {
    assert.equal(needsQuickAdjustTransitionUpdate([], 'FADE_SHORT', 24), false);
  });

  it('returns false for single clip', () => {
    const clips = [makeClip('c1', 0)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', 24), false);
  });

  it('returns true when clips differ from preset', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 0)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', 24), true);
  });

  it('returns false when all clips match preset', () => {
    const clips = [makeClip('c1', 0), makeClip('c2', 12), makeClip('c3', 12)];
    assert.equal(needsQuickAdjustTransitionUpdate(clips, 'FADE_SHORT', 24), false);
  });
});

describe('formatQuickAdjustTransitionLabel', () => {
  it('formats NONE', () => {
    assert.equal(formatQuickAdjustTransitionLabel('NONE'), 'No transition');
  });

  it('formats FADE_SHORT', () => {
    assert.equal(formatQuickAdjustTransitionLabel('FADE_SHORT'), 'Short fade (0.5s)');
  });

  it('formats FADE_MEDIUM', () => {
    assert.equal(formatQuickAdjustTransitionLabel('FADE_MEDIUM'), 'Medium fade (1s)');
  });

  it('formats FADE_LONG', () => {
    assert.equal(formatQuickAdjustTransitionLabel('FADE_LONG'), 'Long fade (2s)');
  });
});
