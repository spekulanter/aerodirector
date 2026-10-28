// Tests for One Tap transition integration.
// Verifies that transition presets generate correct EditRequests and integrate
// with the existing clip state.
import { describe, it, expect } from 'vitest';
import type { TimelineClip } from '../bindings.ts';
import { applyOneTapTransition, needsTransitionUpdate } from './oneTapTransitionIntegration.ts';

function makeClip(clipId: number, transitionFrames: number): TimelineClip {
  return {
    clip_id: `clip-${clipId}`,
    media_id: `media-${clipId}`,
    sequence_start: 0,
    duration: 100,
    source_in: { num: '0', den: '1' },
    source_out: { num: '100', den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: transitionFrames,
  };
}

describe('applyOneTapTransition', () => {
  it('returns empty array for empty clips', () => {
    const requests = applyOneTapTransition([], 'FADE_MEDIUM', 24);
    expect(requests).toEqual([]);
  });

  it('skips first clip (no preceding clip to dissolve from)', () => {
    const clips = [makeClip(1, 0), makeClip(2, 0), makeClip(3, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_MEDIUM', 24);
    expect(requests).toHaveLength(2);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).clip_id).toBe('clip-2');
    expect((requests[1] as { type: 'set_transition'; clip_id: string; frames: number }).clip_id).toBe('clip-3');
  });

  it('generates correct frames for FADE_SHORT at 24fps', () => {
    const clips = [makeClip(1, 0), makeClip(2, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_SHORT', 24);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).frames).toBe(12); // 0.5s at 24fps
  });

  it('generates correct frames for FADE_SHORT at 30fps', () => {
    const clips = [makeClip(1, 0), makeClip(2, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_SHORT', 30);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).frames).toBe(15); // 0.5s at 30fps
  });

  it('generates correct frames for FADE_MEDIUM at 24fps', () => {
    const clips = [makeClip(1, 0), makeClip(2, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_MEDIUM', 24);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).frames).toBe(24); // 1s at 24fps
  });

  it('generates correct frames for FADE_LONG at 30fps', () => {
    const clips = [makeClip(1, 0), makeClip(2, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_LONG', 30);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).frames).toBe(60); // 2s at 30fps
  });

  it('generates 0 frames for NONE preset (hard cut)', () => {
    const clips = [makeClip(1, 24), makeClip(2, 24)];
    const requests = applyOneTapTransition(clips, 'NONE', 24);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).frames).toBe(0);
  });

  it('skips clips that already have the target transition', () => {
    const clips = [makeClip(1, 0), makeClip(2, 24), makeClip(3, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_MEDIUM', 24);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { type: 'set_transition'; clip_id: string; frames: number }).clip_id).toBe('clip-3');
  });

  it('handles single clip (no transitions possible)', () => {
    const clips = [makeClip(1, 0)];
    const requests = applyOneTapTransition(clips, 'FADE_MEDIUM', 24);
    expect(requests).toEqual([]);
  });
});

describe('needsTransitionUpdate', () => {
  it('returns false for empty clips', () => {
    expect(needsTransitionUpdate([], 'FADE_MEDIUM', 24)).toBe(false);
  });

  it('returns false for single clip', () => {
    const clips = [makeClip(1, 0)];
    expect(needsTransitionUpdate(clips, 'FADE_MEDIUM', 24)).toBe(false);
  });

  it('returns true when clips need transition update', () => {
    const clips = [makeClip(1, 0), makeClip(2, 0)];
    expect(needsTransitionUpdate(clips, 'FADE_MEDIUM', 24)).toBe(true);
  });

  it('returns false when clips already have target transition', () => {
    const clips = [makeClip(1, 0), makeClip(2, 24), makeClip(3, 24)];
    expect(needsTransitionUpdate(clips, 'FADE_MEDIUM', 24)).toBe(false);
  });

  it('returns true when any clip differs from target', () => {
    const clips = [makeClip(1, 0), makeClip(2, 24), makeClip(3, 0)];
    expect(needsTransitionUpdate(clips, 'FADE_MEDIUM', 24)).toBe(true);
  });
});
