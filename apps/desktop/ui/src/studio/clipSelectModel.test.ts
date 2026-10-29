// Focused checks for adjacent-clip selection. Self-asserting script,
// same convention as ./reorderModel.test.ts.
// Run: node --experimental-strip-types src/studio/clipSelectModel.test.ts
import { selectAdjacentClip } from './clipSelectModel.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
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

const A = 'clp_000000000000000a';
const B = 'clp_000000000000000b';
const C = 'clp_000000000000000c';

// --- 1. Empty clips → null regardless of direction or selection ---
assert(selectAdjacentClip([], null, 'left') === null, 'empty+left → null');
assert(selectAdjacentClip([], null, 'right') === null, 'empty+right → null');
assert(selectAdjacentClip([], A, 'left') === null, 'empty+selected+left → null');

// --- 2. Single clip, no selection → selects the only clip ---
const single = [clip(A, 0, 100)];
assert(selectAdjacentClip(single, null, 'left') === A, 'single+left → A');
assert(selectAdjacentClip(single, null, 'right') === A, 'single+right → A');

// --- 3. Single clip, already selected → null (edge clamp) ---
assert(selectAdjacentClip(single, A, 'left') === null, 'single+selected+left → null (edge)');
assert(selectAdjacentClip(single, A, 'right') === null, 'single+selected+right → null (edge)');

// --- 4. No selection → first (left) or last (right) ---
const clips = [clip(A, 0, 100), clip(B, 100, 100), clip(C, 200, 100)];
assert(selectAdjacentClip(clips, null, 'left') === A, 'no-sel+left → first (A)');
assert(selectAdjacentClip(clips, null, 'right') === C, 'no-sel+right → last (C)');

// --- 5. Middle clip navigates both directions ---
assert(selectAdjacentClip(clips, B, 'left') === A, 'B+left → A');
assert(selectAdjacentClip(clips, B, 'right') === C, 'B+right → C');

// --- 6. Edge clamp: first clip left → null, last clip right → null ---
assert(selectAdjacentClip(clips, A, 'left') === null, 'A+left → null (edge)');
assert(selectAdjacentClip(clips, C, 'right') === null, 'C+right → null (edge)');

// --- 7. Ordering by sequence_start, not array order ---
const shuffled = [clip(C, 200, 100), clip(A, 0, 100), clip(B, 100, 100)];
assert(selectAdjacentClip(shuffled, null, 'left') === A, 'shuffled+left → A (first by start)');
assert(selectAdjacentClip(shuffled, null, 'right') === C, 'shuffled+right → C (last by start)');
assert(selectAdjacentClip(shuffled, A, 'right') === B, 'shuffled A+right → B (adjacent by start)');
assert(selectAdjacentClip(shuffled, C, 'left') === B, 'shuffled C+left → B (adjacent by start)');

// --- 8. Stale selection (clip no longer in timeline) → first/last fallback ---
assert(selectAdjacentClip(clips, 'clp_000000000000000z', 'left') === A, 'stale+left → first');
assert(selectAdjacentClip(clips, 'clp_000000000000000z', 'right') === C, 'stale+right → last');

// --- 9. Non-contiguous sequence_start values still order correctly ---
const sparse = [clip(A, 0, 50), clip(B, 1000, 50), clip(C, 5000, 50)];
assert(selectAdjacentClip(sparse, A, 'right') === B, 'sparse A+right → B');
assert(selectAdjacentClip(sparse, B, 'left') === A, 'sparse B+left → A');
assert(selectAdjacentClip(sparse, B, 'right') === C, 'sparse B+right → C');

console.log('clipSelectModel: all 9 checks passed');
