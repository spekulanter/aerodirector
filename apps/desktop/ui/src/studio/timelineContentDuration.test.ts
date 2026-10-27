// Self-asserting script, same convention as trimModel.test.ts.
// Run: node --experimental-strip-types src/studio/timelineContentDuration.test.ts
import { timelineContentDuration } from './timelineContentDuration.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const exact = { num: '0', den: '1' } as TimelineClip['source_in'];
function clip(id: string, start: number, duration: number): TimelineClip {
  return {
    clip_id: id,
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration,
    source_in: exact,
    source_out: exact,
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  };
}

// Empty timeline has zero content duration.
assert(timelineContentDuration([]) === 0, 'empty clips → 0');

// Single clip returns its duration.
assert(timelineContentDuration([clip('a', 0, 100)]) === 100, 'single clip');

// Sums durations across multiple clips.
assert(
  timelineContentDuration([
    clip('a', 0, 100),
    clip('b', 500, 200),
    clip('c', 1000, 300),
  ]) === 600,
  'sums multiple clips',
);

// Content duration differs from timeline span when gaps exist.
const gapped = [clip('a', 0, 100), clip('b', 500, 100)];
assert(timelineContentDuration(gapped) === 200, 'content excludes gaps');
const span = Math.max(...gapped.map((c) => c.sequence_start + c.duration));
assert(span === 600, 'span includes gaps');

// Protected clips are included.
assert(
  timelineContentDuration([
    { ...clip('a', 0, 100), protected: true },
    clip('b', 100, 200),
  ]) === 300,
  'includes protected clips',
);

console.log('timelineContentDuration: all checks passed');
