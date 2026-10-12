// Focused checks for the positional-reorder decision. Self-asserting script,
// same convention as ../screens/oneTapModel.test.ts.
// Run: node --experimental-strip-types src/studio/reorderModel.test.ts
import { reorderAction } from './reorderModel.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const exact = { ticks: '0', time_base: { num: 1, den: 24 } } as unknown as TimelineClip['source_in'];
function clip(id: string, start: number, duration: number, prot: boolean): TimelineClip {
  return {
    clip_id: id,
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration,
    source_in: exact,
    source_out: exact,
    protected: prot,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  };
}

const A = 'clp_000000000000000a';
const B = 'clp_000000000000000b';
const C = 'clp_000000000000000c';

// Three clips: A at 0, B at 100, C at 200 (arbitrary flicks units).
const clips = [clip(A, 0, 100, false), clip(B, 100, 100, true), clip(C, 200, 100, false)];
const base = { clips, busy: false, hasGrid: true };

// --- In-bounds reorder: move B (index 1) left -> index 0 ---
const leftB = reorderAction({ ...base, selectedId: B, direction: 'left' });
assert(leftB.kind === 'ready', 'B can move left');
if (leftB.kind === 'ready' && leftB.request.type === 'reorder') {
  assert(leftB.request.clip_id === B, 'clip_id preserved');
  assert(leftB.request.to_index === 0, 'target index is 0');
} else {
  throw new Error('FAILED: leftB should be ready with reorder request');
}

// --- In-bounds reorder: move B (index 1) right -> index 2 ---
const rightB = reorderAction({ ...base, selectedId: B, direction: 'right' });
assert(rightB.kind === 'ready', 'B can move right');
if (rightB.kind === 'ready' && rightB.request.type === 'reorder') {
  assert(rightB.request.to_index === 2, 'target index is 2');
} else {
  throw new Error('FAILED: rightB should be ready with reorder request');
}

// --- Boundary no-op: A (index 0) cannot move left ---
const leftA = reorderAction({ ...base, selectedId: A, direction: 'left' });
assert(leftA.kind === 'disabled', 'A cannot move left');
assert(leftA.kind === 'disabled' && /boundary/.test(leftA.reason), 'boundary reason');

// --- Boundary no-op: C (index 2, last) cannot move right ---
const rightC = reorderAction({ ...base, selectedId: C, direction: 'right' });
assert(rightC.kind === 'disabled', 'C cannot move right');
assert(rightC.kind === 'disabled' && /boundary/.test(rightC.reason), 'boundary reason');

// --- No selection ---
const none = reorderAction({ ...base, selectedId: null, direction: 'left' });
assert(none.kind === 'disabled' && /Select a clip/.test(none.reason), 'no selection');

// --- Busy disables ---
const busyResult = reorderAction({ ...base, selectedId: B, direction: 'left', busy: true });
assert(busyResult.kind === 'disabled' && /in progress/.test(busyResult.reason), 'busy disables');

// --- No grid disables ---
const noGrid = reorderAction({ ...base, selectedId: B, direction: 'left', hasGrid: false });
assert(noGrid.kind === 'disabled' && /grid/.test(noGrid.reason), 'no grid disables');

// --- Stale selection (clip not on timeline) ---
const stale = reorderAction({ ...base, selectedId: 'clp_00000000000000ff', direction: 'left' });
assert(stale.kind === 'disabled' && /not on the timeline/.test(stale.reason), 'stale selection');

// --- Protected clip metadata is preserved (reorder only changes position) ---
// The reorder request carries the clip_id; the core command repacks V1 and
// preserves all metadata (protected, gain, fades, trim, source ranges).
const protClip = clip(B, 100, 100, true);
const protectedClips = [clip(A, 0, 100, false), protClip, clip(C, 200, 100, false)];
const protResult = reorderAction({ ...base, clips: protectedClips, selectedId: B, direction: 'left' });
assert(protResult.kind === 'ready', 'protected clip can be reordered');
if (protResult.kind === 'ready' && protResult.request.type === 'reorder') {
  assert(protResult.request.clip_id === B, 'clip_id preserved for protected clip');
} else {
  throw new Error('FAILED: protResult should be ready with reorder request');
}
// The request is an absolute-index reorder; the core command preserves metadata.

// --- Single clip: both directions are boundary no-ops ---
const single = [clip(A, 0, 100, false)];
const singleLeft = reorderAction({ clips: single, selectedId: A, direction: 'left', busy: false, hasGrid: true });
assert(singleLeft.kind === 'disabled' && /boundary/.test(singleLeft.reason), 'single clip left is boundary');
const singleRight = reorderAction({ clips: single, selectedId: A, direction: 'right', busy: false, hasGrid: true });
assert(singleRight.kind === 'disabled' && /boundary/.test(singleRight.reason), 'single clip right is boundary');

// --- Empty timeline ---
const empty = reorderAction({ clips: [], selectedId: A, direction: 'left', busy: false, hasGrid: true });
assert(empty.kind === 'disabled', 'empty timeline disables');

console.log('reorderModel.test.ts: all checks passed');
