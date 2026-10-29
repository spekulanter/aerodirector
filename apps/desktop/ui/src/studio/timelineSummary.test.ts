// Focused checks for project-level timeline summary helpers.
// Self-asserting script, same convention as trimModel.test.ts.
// Run: node --experimental-strip-types src/studio/timelineSummary.test.ts
import { computeTimelineDurationFlicks, formatTotalDuration, formatSequenceRateDisplay } from './timelineSummary.ts';
import type { TimelineClip } from '../bindings.ts';

function assertEq<T>(actual: T, expected: T, what: string) {
  if (actual !== expected) throw new Error(`FAILED: ${what} — expected ${String(expected)}, got ${String(actual)}`);
}

const exact = { ticks: '0', time_base: { num: 1, den: 24 } } as unknown as TimelineClip['source_in'];
function clip(id: string, start: number, duration: number): TimelineClip {
  return {
    clip_id: id,
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration,
    source_in: exact,
    source_out: exact,
    protected: false,
    muted: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    transition_kind: 'fade',
  };
}

// --- computeTimelineDurationFlicks ---

assertEq(computeTimelineDurationFlicks([]), 0n, 'empty timeline → 0 flicks');

assertEq(
  computeTimelineDurationFlicks([clip('a', 0, 100)]),
  100n,
  'single clip at origin → duration',
);

assertEq(
  computeTimelineDurationFlicks([clip('a', 200, 100)]),
  300n,
  'single clip offset → sequence_start + duration',
);

// max(0+100, 100+50, 300+200) = 500
assertEq(
  computeTimelineDurationFlicks([
    clip('a', 0, 100),
    clip('b', 100, 50),
    clip('c', 300, 200),
  ]),
  500n,
  'multiple clips → max clip end, not sum',
);

// Gap between clips: max(0+100, 500+200) = 700
assertEq(
  computeTimelineDurationFlicks([
    clip('a', 0, 100),
    clip('b', 500, 200),
  ]),
  700n,
  'clips with gap → max end includes gap',
);

// --- formatTotalDuration ---

assertEq(formatTotalDuration(0n), '0.0s', 'zero flicks → 0.0s');

// 705600000 flicks = 1.0s exactly
assertEq(formatTotalDuration(705600000n), '1.0s', 'one second of flicks');

// 705600000 * 5 = 3528000000 = 5.0s
assertEq(formatTotalDuration(3528000000n), '5.0s', 'five seconds of flicks');

// 30000/1001 rate: one frame = 705600000 * 1001 / 30000 = 23543520 flicks
// 30 frames = 706305600 flicks = 1.000...01s ≈ 1.0s
assertEq(formatTotalDuration(706305600n), '1.0s', 'NTSC 30 frames ≈ 1.0s');

// --- formatSequenceRateDisplay ---

assertEq(formatSequenceRateDisplay(null), '—', 'null rate → dash');

assertEq(
  formatSequenceRateDisplay('30000/1001'),
  '30000/1001 (29.97 fps)',
  'NTSC 29.97',
);

assertEq(
  formatSequenceRateDisplay('24/1'),
  '24/1 (24.00 fps)',
  'integer 24 fps',
);

assertEq(
  formatSequenceRateDisplay('30/1'),
  '30/1 (30.00 fps)',
  'integer 30 fps',
);

assertEq(
  formatSequenceRateDisplay('60000/1001'),
  '60000/1001 (59.94 fps)',
  'NTSC 59.94',
);

console.log('timelineSummary: all checks passed');
