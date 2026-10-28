// Tests for lookModel.ts — pure decision helper for video look presets.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lookPresetAction, isLookActive } from './lookModel.ts';
import type { TimelineClip } from '../bindings.ts';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: 'clip-1',
    media_id: 'media-1',
    sequence_start: 0,
    duration: 100,
    source_in: { num: '0', den: '1' },
    source_out: { num: '100', den: '1' },
    protected: true,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    video_look: 'none',
    ...overrides,
  };
}

describe('lookPresetAction', () => {
  it('returns disabled in demo mode', () => {
    const result = lookPresetAction({
      clip: makeClip(),
      preset: 'WARM_CINEMATIC',
      mode: 'demo',
      busy: false,
    });
    assert.equal(result.kind, 'disabled');
    if (result.kind === 'disabled') {
      assert.match(result.reason, /native app/);
    }
  });

  it('returns disabled when no clip selected', () => {
    const result = lookPresetAction({
      clip: null,
      preset: 'WARM_CINEMATIC',
      mode: 'native',
      busy: false,
    });
    assert.equal(result.kind, 'disabled');
    if (result.kind === 'disabled') {
      assert.match(result.reason, /Select a clip/);
    }
  });

  it('returns disabled when busy', () => {
    const result = lookPresetAction({
      clip: makeClip(),
      preset: 'WARM_CINEMATIC',
      mode: 'native',
      busy: true,
    });
    assert.equal(result.kind, 'disabled');
    if (result.kind === 'disabled') {
      assert.match(result.reason, /in progress/);
    }
  });

  it('returns ready with set_video_look request for WARM_CINEMATIC', () => {
    const clip = makeClip();
    const result = lookPresetAction({
      clip,
      preset: 'WARM_CINEMATIC',
      mode: 'native',
      busy: false,
    });
    assert.equal(result.kind, 'ready');
    if (result.kind === 'ready') {
      assert.equal(result.look, 'warm_cinematic');
      assert.equal(result.label, 'Warm Cinematic');
      assert.deepEqual(result.request, {
        type: 'set_video_look',
        clip_id: 'clip-1',
        look: 'warm_cinematic',
      });
    }
  });

  it('returns ready with set_video_look request for BLACK_AND_WHITE', () => {
    const clip = makeClip();
    const result = lookPresetAction({
      clip,
      preset: 'BLACK_AND_WHITE',
      mode: 'native',
      busy: false,
    });
    assert.equal(result.kind, 'ready');
    if (result.kind === 'ready') {
      assert.equal(result.look, 'black_and_white');
      assert.equal(result.label, 'Black & White');
      assert.deepEqual(result.request, {
        type: 'set_video_look',
        clip_id: 'clip-1',
        look: 'black_and_white',
      });
    }
  });

  it('returns ready with none look for NONE preset', () => {
    const clip = makeClip({ video_look: 'warm_cinematic' });
    const result = lookPresetAction({
      clip,
      preset: 'NONE',
      mode: 'native',
      busy: false,
    });
    assert.equal(result.kind, 'ready');
    if (result.kind === 'ready') {
      assert.equal(result.look, 'none');
      assert.deepEqual(result.request, {
        type: 'set_video_look',
        clip_id: 'clip-1',
        look: 'none',
      });
    }
  });

  it('returns ready with set_video_look request for VINTAGE', () => {
    const clip = makeClip();
    const result = lookPresetAction({
      clip,
      preset: 'VINTAGE',
      mode: 'native',
      busy: false,
    });
    assert.equal(result.kind, 'ready');
    if (result.kind === 'ready') {
      assert.equal(result.look, 'vintage');
      assert.equal(result.label, 'Vintage');
      assert.deepEqual(result.request, {
        type: 'set_video_look',
        clip_id: 'clip-1',
        look: 'vintage',
      });
    }
  });
});

describe('isLookActive', () => {
  it('returns false when clip is null', () => {
    assert.equal(isLookActive(null, 'WARM_CINEMATIC'), false);
  });

  it('returns true when clip has matching look', () => {
    const clip = makeClip({ video_look: 'warm_cinematic' });
    assert.equal(isLookActive(clip, 'WARM_CINEMATIC'), true);
  });

  it('returns true when clip has black_and_white look', () => {
    const clip = makeClip({ video_look: 'black_and_white' });
    assert.equal(isLookActive(clip, 'BLACK_AND_WHITE'), true);
  });

  it('returns false when clip has different look', () => {
    const clip = makeClip({ video_look: 'none' });
    assert.equal(isLookActive(clip, 'WARM_CINEMATIC'), false);
  });

  it('returns true for NONE when clip has no look', () => {
    const clip = makeClip({ video_look: 'none' });
    assert.equal(isLookActive(clip, 'NONE'), true);
  });

  it('returns true when clip has vintage look', () => {
    const clip = makeClip({ video_look: 'vintage' });
    assert.equal(isLookActive(clip, 'VINTAGE'), true);
  });
});
