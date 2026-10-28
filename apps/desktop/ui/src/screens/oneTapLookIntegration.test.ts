import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVideoLook,
  isValidVideoLook,
  needsVideoLookUpdate,
  resolveVideoLook,
  VIDEO_LOOK_LABELS,
  VIDEO_LOOKS,
  type VideoLook,
} from './oneTapLookIntegration.ts';
import type { TimelineClip } from '../bindings.ts';

const baseClip = (overrides: Partial<TimelineClip> = {}): TimelineClip => ({
  clip_id: 'clip-1',
  media_id: 'media-1',
  sequence_start: 0,
  duration: 5,
  source_in: { num: '0', den: '1' },
  source_out: { num: '5', den: '1' },
  protected: false,
  audio_gain_db: 0,
  audio_fade_in: 0,
  audio_fade_out: 0,
  transition_in_frames: 0,
  transition_kind: 'fade',
  video_look: 'none',
  ...overrides,
});

describe('oneTapLookIntegration', () => {
  describe('VIDEO_LOOKS', () => {
    it('contains all supported looks', () => {
      assert.equal(VIDEO_LOOKS.length, 5);
      assert.ok(VIDEO_LOOKS.includes('none'));
      assert.ok(VIDEO_LOOKS.includes('natural'));
      assert.ok(VIDEO_LOOKS.includes('warm_cinematic'));
      assert.ok(VIDEO_LOOKS.includes('black_and_white'));
      assert.ok(VIDEO_LOOKS.includes('vintage'));
    });
  });

  describe('VIDEO_LOOK_LABELS', () => {
    it('provides human-readable labels for all looks', () => {
      assert.equal(VIDEO_LOOK_LABELS.none, 'None');
      assert.equal(VIDEO_LOOK_LABELS.natural, 'Natural');
      assert.equal(VIDEO_LOOK_LABELS.warm_cinematic, 'Warm Cinematic');
      assert.equal(VIDEO_LOOK_LABELS.black_and_white, 'Black & White');
      assert.equal(VIDEO_LOOK_LABELS.vintage, 'Vintage');
    });
  });

  describe('isValidVideoLook', () => {
    it('accepts valid looks', () => {
      assert.ok(isValidVideoLook('none'));
      assert.ok(isValidVideoLook('natural'));
      assert.ok(isValidVideoLook('warm_cinematic'));
      assert.ok(isValidVideoLook('black_and_white'));
      assert.ok(isValidVideoLook('vintage'));
    });

    it('rejects invalid looks', () => {
      assert.ok(!isValidVideoLook('sepia'));
      assert.ok(!isValidVideoLook(''));
      assert.ok(!isValidVideoLook('unknown'));
    });
  });

  describe('resolveVideoLook', () => {
    it('returns the clip look when present', () => {
      const clip = baseClip({ video_look: 'warm_cinematic' });
      assert.equal(resolveVideoLook(clip), 'warm_cinematic');
    });

    it('defaults to none when look is missing', () => {
      const clip = baseClip();
      delete (clip as Partial<TimelineClip>).video_look;
      assert.equal(resolveVideoLook(clip), 'none');
    });

    it('defaults to none for invalid look', () => {
      const clip = baseClip({ video_look: 'invalid' as VideoLook });
      assert.equal(resolveVideoLook(clip), 'none');
    });
  });

  describe('applyVideoLook', () => {
    it('generates set_video_look requests for all clips', () => {
      const clips = [
        baseClip({ clip_id: 'clip-1' }),
        baseClip({ clip_id: 'clip-2' }),
      ];
      const requests = applyVideoLook(clips, 'vintage');
      assert.equal(requests.length, 2);
      assert.equal(requests[0].type, 'set_video_look');
      assert.equal(requests[0].clip_id, 'clip-1');
      assert.equal(requests[0].look, 'vintage');
      assert.equal(requests[1].clip_id, 'clip-2');
      assert.equal(requests[1].look, 'vintage');
    });

    it('handles empty clip list', () => {
      const requests = applyVideoLook([], 'natural');
      assert.equal(requests.length, 0);
    });
  });

  describe('needsVideoLookUpdate', () => {
    it('returns true when clips have different looks', () => {
      const clips = [
        baseClip({ video_look: 'none' }),
        baseClip({ video_look: 'warm_cinematic' }),
      ];
      assert.ok(needsVideoLookUpdate(clips, 'vintage'));
    });

    it('returns false when all clips already have the target look', () => {
      const clips = [
        baseClip({ video_look: 'natural' }),
        baseClip({ video_look: 'natural' }),
      ];
      assert.ok(!needsVideoLookUpdate(clips, 'natural'));
    });

    it('returns true for empty clip list (no clips to check)', () => {
      assert.ok(!needsVideoLookUpdate([], 'none'));
    });
  });
});
