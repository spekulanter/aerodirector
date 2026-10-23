// Focused checks for the clip-navigation decision. Self-asserting script,
// same convention as reorderModel.test.ts.
// Run: node --experimental-strip-types src/studio/clipNavigation.test.ts
import { navigateClip } from './clipNavigation.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function assertEq<T>(actual: T, expected: T, what: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`FAILED: ${what}\n  expected ${e}\n  actual   ${a}`);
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
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  };
}

const clips = [clip('a', 0, 100), clip('b', 100, 200), clip('c', 300, 150)];

// ─── Empty clips ───────────────────────────────────────────────────────
assertEq(navigateClip([], 0, 'up'), null, 'empty up returns null');
assertEq(navigateClip([], 0, 'down'), null, 'empty down returns null');

// ─── Basic navigation ──────────────────────────────────────────────────
assertEq(
  navigateClip(clips, 150, 'up'),
  { clipId: 'a', playhead: 0 },
  'Up from inside clip b goes to clip a start',
);
assertEq(
  navigateClip(clips, 150, 'down'),
  { clipId: 'c', playhead: 300 },
  'Down from inside clip b goes to clip c start',
);

// ─── Wrap-around ───────────────────────────────────────────────────────
assertEq(
  navigateClip(clips, 0, 'up'),
  { clipId: 'c', playhead: 300 },
  'Up from before first clip wraps to last',
);
assertEq(
  navigateClip(clips, 500, 'down'),
  { clipId: 'a', playhead: 0 },
  'Down from after last clip wraps to first',
);

// ─── Boundary: exactly at a clip start ─────────────────────────────────
assertEq(
  navigateClip(clips, 100, 'down'),
  { clipId: 'c', playhead: 300 },
  'Down from exactly at clip b start goes to clip c',
);
assertEq(
  navigateClip(clips, 300, 'up'),
  { clipId: 'b', playhead: 100 },
  'Up from exactly at clip c start goes to clip b',
);

// ─── Single clip ───────────────────────────────────────────────────────
const single = [clip('only', 0, 500)];
assertEq(
  navigateClip(single, 0, 'up'),
  { clipId: 'only', playhead: 0 },
  'single clip up returns itself',
);
assertEq(
  navigateClip(single, 0, 'down'),
  { clipId: 'only', playhead: 0 },
  'single clip down returns itself',
);

// ─── Unsorted input ────────────────────────────────────────────────────
const unsorted = [clip('c', 300, 150), clip('a', 0, 100), clip('b', 100, 200)];
assertEq(
  navigateClip(unsorted, 150, 'down'),
  { clipId: 'c', playhead: 300 },
  'Down with unsorted input finds next by sequence_start',
);
assertEq(
  navigateClip(unsorted, 150, 'up'),
  { clipId: 'a', playhead: 0 },
  'Up with unsorted input finds prev by sequence_start',
);

console.log('clipNavigation: all checks passed');
