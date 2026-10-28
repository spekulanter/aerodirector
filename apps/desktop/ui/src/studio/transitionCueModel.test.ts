import { transitionCueRatio } from './transitionCueModel.ts';
import type { TimelineClip } from '../bindings.ts';
import { strict as assert } from 'node:assert';

function clip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: 'clp_0000000000000001',
    media_id: 'med_0000000000000001',
    sequence_start: 0,
    duration: 705600000,
    source_in: { num: '0', den: '1' },
    source_out: { num: '1', den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    video_look: 'none',
    ...overrides,
  };
}

// returns 0 when transition_in_frames is 0
assert.equal(transitionCueRatio(clip(), 23520000), 0);

// returns 0 when flicksPerFrame is 0
assert.equal(transitionCueRatio(clip({ transition_in_frames: 24 }), 0), 0);

// returns 0 when clip duration is 0
assert.equal(transitionCueRatio(clip({ transition_in_frames: 24, duration: 0 }), 23520000), 0);

// 24fps, 24 frames = 1s transition on 1s clip → ratio = 1.0
assert.equal(transitionCueRatio(clip({ transition_in_frames: 24 }), 29400000), 1);

// 24fps, 24 frames = 1s transition on 2s clip → ratio = 0.5
const half = transitionCueRatio(clip({ transition_in_frames: 24, duration: 1411200000 }), 29400000);
assert.ok(Math.abs(half - 0.5) < 1e-9, `expected ~0.5 got ${half}`);

// clamps to 1 when transition exceeds clip duration
assert.equal(transitionCueRatio(clip({ transition_in_frames: 100, duration: 705600000 }), 29400000), 1);

// 30fps, 6 frames = 0.2s transition on 10s clip → ratio = 0.02
const small = transitionCueRatio(clip({ transition_in_frames: 6, duration: 7056000000 }), 23520000);
assert.ok(Math.abs(small - 0.02) < 1e-9, `expected ~0.02 got ${small}`);

console.log('transitionCueModel: all 7 checks passed');
