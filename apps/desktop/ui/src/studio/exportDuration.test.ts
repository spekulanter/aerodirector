// Focused checks for timeline content duration computation.
// Self-asserting script, same convention as ./exportModel.test.ts.
// Run: node --experimental-strip-types src/studio/exportDuration.test.ts
import { timelineContentDuration } from './exportDuration.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function makeClip(overrides: Partial<TimelineClip>): TimelineClip {
  return {
    clip_id: 'clip-1',
    media_id: 'media-1',
    sequence_start: 0,
    duration: 1000,
    source_in: { num: 0n, den: 1n },
    source_out: { num: 1000n, den: 1n },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    ...overrides,
  };
}

// Empty timeline has zero duration.
assert(timelineContentDuration([]) === 0, 'empty timeline has zero duration');

// Single clip: duration is its end point.
assert(
  timelineContentDuration([makeClip({ sequence_start: 0, duration: 5000 })]) === 5000,
  'single clip at origin returns its duration',
);

// Single clip not at origin: duration includes the gap.
assert(
  timelineContentDuration([makeClip({ sequence_start: 2000, duration: 3000 })]) === 5000,
  'single clip with offset returns start + duration',
);

// Multiple clips: returns the maximum end point.
assert(
  timelineContentDuration([
    makeClip({ clip_id: 'a', sequence_start: 0, duration: 3000 }),
    makeClip({ clip_id: 'b', sequence_start: 5000, duration: 4000 }),
    makeClip({ clip_id: 'c', sequence_start: 2000, duration: 2000 }),
  ]) === 9000,
  'multiple clips returns maximum end point (5000 + 4000 = 9000)',
);

// Clips with gaps: still returns the furthest end.
assert(
  timelineContentDuration([
    makeClip({ clip_id: 'a', sequence_start: 0, duration: 1000 }),
    makeClip({ clip_id: 'b', sequence_start: 10000, duration: 2000 }),
  ]) === 12000,
  'clips with gaps returns furthest end (10000 + 2000 = 12000)',
);

// Overlapping clips: returns the maximum end, not the sum.
assert(
  timelineContentDuration([
    makeClip({ clip_id: 'a', sequence_start: 0, duration: 5000 }),
    makeClip({ clip_id: 'b', sequence_start: 2000, duration: 4000 }),
  ]) === 6000,
  'overlapping clips returns maximum end (2000 + 4000 = 6000, not 5000 + 4000)',
);

console.log('✓ All exportDuration tests passed');
