import { describe, it, expect } from 'vitest';
import { applyOneTapLook, needsLookUpdate, LOOK_PRESET_LABELS } from './oneTapLookIntegration';
import type { TimelineClip } from '../bindings';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: 'clip-1',
    media_id: 'media-1',
    sequence_start: 0,
    duration: 100,
    source_in: { num: '0', den: '1' },
    source_out: { num: '100', den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    video_look: 'none',
    ...overrides,
  };
}

describe('applyOneTapLook', () => {
  it('returns empty array for NONE preset', () => {
    const clips = [makeClip(), makeClip({ clip_id: 'clip-2' })];
    const result = applyOneTapLook(clips, 'NONE');
    expect(result).toEqual([]);
  });

  it('generates requests for all clips when preset is WARM_CINEMATIC', () => {
    const clips = [makeClip(), makeClip({ clip_id: 'clip-2' })];
    const result = applyOneTapLook(clips, 'WARM_CINEMATIC');
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      type: 'set_video_look',
      clip_id: 'clip-1',
      look: 'warm_cinematic',
    });
    expect(result[1]).toEqual({
      type: 'set_video_look',
      clip_id: 'clip-2',
      look: 'warm_cinematic',
    });
  });

  it('generates requests for BLACK_AND_WHITE preset', () => {
    const clips = [makeClip()];
    const result = applyOneTapLook(clips, 'BLACK_AND_WHITE');
    expect(result).toHaveLength(1);
    expect(result[0].look).toBe('black_and_white');
  });

  it('generates requests for VINTAGE preset', () => {
    const clips = [makeClip()];
    const result = applyOneTapLook(clips, 'VINTAGE');
    expect(result).toHaveLength(1);
    expect(result[0].look).toBe('vintage');
  });

  it('skips clips that already have the target look', () => {
    const clips = [
      makeClip({ video_look: 'warm_cinematic' }),
      makeClip({ clip_id: 'clip-2', video_look: 'none' }),
    ];
    const result = applyOneTapLook(clips, 'WARM_CINEMATIC');
    expect(result).toHaveLength(1);
    expect(result[0].clip_id).toBe('clip-2');
  });

  it('returns empty array when all clips already have the target look', () => {
    const clips = [
      makeClip({ video_look: 'vintage' }),
      makeClip({ clip_id: 'clip-2', video_look: 'vintage' }),
    ];
    const result = applyOneTapLook(clips, 'VINTAGE');
    expect(result).toEqual([]);
  });

  it('handles empty clips array', () => {
    const result = applyOneTapLook([], 'WARM_CINEMATIC');
    expect(result).toEqual([]);
  });
});

describe('needsLookUpdate', () => {
  it('returns false for NONE preset when all clips have no look', () => {
    const clips = [makeClip(), makeClip({ clip_id: 'clip-2' })];
    expect(needsLookUpdate(clips, 'NONE')).toBe(false);
  });

  it('returns true for NONE preset when any clip has a look', () => {
    const clips = [
      makeClip({ video_look: 'none' }),
      makeClip({ clip_id: 'clip-2', video_look: 'warm_cinematic' }),
    ];
    expect(needsLookUpdate(clips, 'NONE')).toBe(true);
  });

  it('returns true when clips need look update', () => {
    const clips = [makeClip()];
    expect(needsLookUpdate(clips, 'WARM_CINEMATIC')).toBe(true);
  });

  it('returns false when all clips already have target look', () => {
    const clips = [
      makeClip({ video_look: 'black_and_white' }),
      makeClip({ clip_id: 'clip-2', video_look: 'black_and_white' }),
    ];
    expect(needsLookUpdate(clips, 'BLACK_AND_WHITE')).toBe(false);
  });

  it('returns false for empty clips array with NONE preset', () => {
    expect(needsLookUpdate([], 'NONE')).toBe(false);
  });

  it('returns false for empty clips array with non-NONE preset', () => {
    expect(needsLookUpdate([], 'WARM_CINEMATIC')).toBe(false);
  });
});

describe('LOOK_PRESET_LABELS', () => {
  it('has labels for all presets', () => {
    expect(LOOK_PRESET_LABELS.NONE).toBe('None');
    expect(LOOK_PRESET_LABELS.WARM_CINEMATIC).toBe('Warm Cinematic');
    expect(LOOK_PRESET_LABELS.BLACK_AND_WHITE).toBe('Black & White');
    expect(LOOK_PRESET_LABELS.VINTAGE).toBe('Vintage');
  });
});
