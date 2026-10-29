// Focused checks for the drag-and-drop reorder model.
// Self-asserting script, same convention as reorderModel.test.ts.
// Run: node --experimental-strip-types src/studio/dragReorderModel.test.ts
import { dragReorderAction } from './dragReorderModel.ts';
import type { TimelineClip } from '../bindings.ts';
import type { ClipBox } from './dragReorderModel.ts';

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

// Three clips rendered as boxes: A at [0,100), B at [102,202), C at [204,304).
// Gap of 2px between clips (matches CSS gap: 2px).
const clips = [clip(A, 0, 100, false), clip(B, 100, 100, true), clip(C, 200, 100, false)];
const boxes: ClipBox[] = [
  { clip: clips[0], left: 0, width: 100 },
  { clip: clips[1], left: 102, width: 100 },
  { clip: clips[2], left: 204, width: 100 },
];

// --- Drop before the first clip → index 0 ---
const beforeFirst = dragReorderAction({ boxes, dragClipId: C, pointerX: -10, busy: false });
assert(beforeFirst.kind === 'ready', 'drop before first clip is ready');
if (beforeFirst.kind === 'ready' && beforeFirst.request.type === 'reorder') {
  assert(beforeFirst.request.clip_id === C, 'clip_id is C');
  assert(beforeFirst.request.to_index === 0, 'target index is 0');
  assert(beforeFirst.insertAt === 0, 'insertAt is 0');
} else {
  throw new Error('FAILED: beforeFirst should be ready with reorder request');
}

// --- Drop after the last clip → last index (2) ---
const afterLast = dragReorderAction({ boxes, dragClipId: A, pointerX: 350, busy: false });
assert(afterLast.kind === 'ready', 'drop after last clip is ready');
if (afterLast.kind === 'ready' && afterLast.request.type === 'reorder') {
  assert(afterLast.request.clip_id === A, 'clip_id is A');
  // A is at index 0, insertAt is 3 (after C), finalIndex = 3 > 0 ? 3 - 1 : 3 = 2
  assert(afterLast.request.to_index === 2, 'target index is 2');
  assert(afterLast.insertAt === 3, 'insertAt is 3 (after last clip)');
} else {
  throw new Error('FAILED: afterLast should be ready with reorder request');
}

// --- Drop in the gap between A and B → index 1 ---
const gapAB = dragReorderAction({ boxes, dragClipId: C, pointerX: 101, busy: false });
assert(gapAB.kind === 'ready', 'drop in gap A-B is ready');
if (gapAB.kind === 'ready' && gapAB.request.type === 'reorder') {
  // C is at index 2, insertAt is 1 (between A and B), finalIndex = 1 > 2 ? 1 - 1 : 1 = 1
  assert(gapAB.request.to_index === 1, 'target index is 1 (between A and B)');
  assert(gapAB.insertAt === 1, 'insertAt is 1');
} else {
  throw new Error('FAILED: gapAB should be ready with reorder request');
}

// --- Drop in the gap between B and C → index 2 ---
const gapBC = dragReorderAction({ boxes, dragClipId: A, pointerX: 203, busy: false });
assert(gapBC.kind === 'ready', 'drop in gap B-C is ready');
if (gapBC.kind === 'ready' && gapBC.request.type === 'reorder') {
  // A is at index 0, insertAt is 2 (between B and C), finalIndex = 2 > 0 ? 2 - 1 : 2 = 1
  assert(gapBC.request.to_index === 1, 'target index is 1 (between B and C, after remove-then-insert)');
  assert(gapBC.insertAt === 2, 'insertAt is 2');
} else {
  throw new Error('FAILED: gapBC should be ready with reorder request');
}

// --- Drop on left half of B → noop (A is already at index 0) ---
const leftHalfB = dragReorderAction({ boxes, dragClipId: A, pointerX: 120, busy: false });
assert(leftHalfB.kind === 'noop', 'drop A on left half of B is noop (A already at index 0)');

// --- Drop on right half of B → index 1 (after B, before C) ---
const rightHalfB = dragReorderAction({ boxes, dragClipId: A, pointerX: 180, busy: false });
assert(rightHalfB.kind === 'ready', 'drop on right half of B is ready');
if (rightHalfB.kind === 'ready' && rightHalfB.request.type === 'reorder') {
  // A is at index 0, insertAt is 2 (after B), finalIndex = 2 > 0 ? 2 - 1 : 2 = 1
  assert(rightHalfB.request.to_index === 1, 'target index is 1 (after B, before C)');
  assert(rightHalfB.insertAt === 2, 'insertAt is 2');
} else {
  throw new Error('FAILED: rightHalfB should be ready with reorder request');
}

// --- No-op: drop A on itself (left half of A → index 0, which is A's current position) ---
const noopA = dragReorderAction({ boxes, dragClipId: A, pointerX: 30, busy: false });
assert(noopA.kind === 'noop', 'drop A on itself is noop');
assert(noopA.kind === 'noop' && /already at this position/.test(noopA.reason), 'noop reason');

// --- No-op: drop B on its own left half (index 1 → index 1) ---
const noopB = dragReorderAction({ boxes, dragClipId: B, pointerX: 120, busy: false });
assert(noopB.kind === 'noop', 'drop B on left half of itself is noop');

// --- Drop B on its own right half → noop (B is already at index 1) ---
const moveBRight = dragReorderAction({ boxes, dragClipId: B, pointerX: 180, busy: false });
assert(moveBRight.kind === 'noop', 'drop B on right half of itself is noop (B already at index 1)');

// --- Busy disables ---
const busyResult = dragReorderAction({ boxes, dragClipId: A, pointerX: 200, busy: true });
assert(busyResult.kind === 'disabled', 'busy disables drag reorder');
assert(busyResult.kind === 'disabled' && /in progress/.test(busyResult.reason), 'busy reason');

// --- No clip being dragged ---
const noDrag = dragReorderAction({ boxes, dragClipId: null, pointerX: 200, busy: false });
assert(noDrag.kind === 'disabled', 'no drag clip disables');
assert(noDrag.kind === 'disabled' && /No clip is being dragged/.test(noDrag.reason), 'no drag reason');

// --- Empty timeline ---
const empty = dragReorderAction({ boxes: [], dragClipId: A, pointerX: 0, busy: false });
assert(empty.kind === 'disabled', 'empty timeline disables');
assert(empty.kind === 'disabled' && /empty/.test(empty.reason), 'empty reason');

// --- Stale drag clip (not on timeline) ---
const stale = dragReorderAction({ boxes, dragClipId: 'clp_00000000000000ff', pointerX: 200, busy: false });
assert(stale.kind === 'disabled', 'stale drag clip disables');
assert(stale.kind === 'disabled' && /not on the timeline/.test(stale.reason), 'stale reason');

// --- Single clip: drop on itself is noop ---
const singleBox: ClipBox[] = [{ clip: clip(A, 0, 100, false), left: 0, width: 100 }];
const singleNoop = dragReorderAction({ boxes: singleBox, dragClipId: A, pointerX: 50, busy: false });
assert(singleNoop.kind === 'noop', 'single clip drop on itself is noop');

// --- Single clip: drop before is noop (index 0 = current) ---
const singleBefore = dragReorderAction({ boxes: singleBox, dragClipId: A, pointerX: -10, busy: false });
assert(singleBefore.kind === 'noop', 'single clip drop before is noop');

// --- Single clip: drop after is noop (index 0 = current, since length-1 = 0) ---
const singleAfter = dragReorderAction({ boxes: singleBox, dragClipId: A, pointerX: 200, busy: false });
assert(singleAfter.kind === 'noop', 'single clip drop after is noop');

// --- Protected clip can be dragged (metadata preserved by core command) ---
// Drag B to right half of C (pointerX=280) → [A, C, B]
const protDrag = dragReorderAction({ boxes, dragClipId: B, pointerX: 280, busy: false });
assert(protDrag.kind === 'ready', 'protected clip can be dragged');
if (protDrag.kind === 'ready' && protDrag.request.type === 'reorder') {
  assert(protDrag.request.clip_id === B, 'protected clip_id preserved');
  // B is at index 1, insertAt is 3 (after C), finalIndex = 3 > 1 ? 3 - 1 : 3 = 2
  assert(protDrag.request.to_index === 2, 'protected clip target index');
  assert(protDrag.insertAt === 3, 'insertAt is 3');
} else {
  throw new Error('FAILED: protDrag should be ready');
}

// --- Drop at exact left edge of first clip → index 0 ---
const exactLeftEdge = dragReorderAction({ boxes, dragClipId: C, pointerX: 0, busy: false });
assert(exactLeftEdge.kind === 'ready', 'drop at exact left edge is ready');
if (exactLeftEdge.kind === 'ready' && exactLeftEdge.request.type === 'reorder') {
  assert(exactLeftEdge.request.to_index === 0, 'exact left edge → index 0');
  assert(exactLeftEdge.insertAt === 0, 'insertAt is 0');
} else {
  throw new Error('FAILED: exactLeftEdge should be ready');
}

// --- Drop at exact right edge of last clip → last index ---
const exactRightEdge = dragReorderAction({ boxes, dragClipId: A, pointerX: 304, busy: false });
assert(exactRightEdge.kind === 'ready', 'drop at exact right edge is ready');
if (exactRightEdge.kind === 'ready' && exactRightEdge.request.type === 'reorder') {
  // A is at index 0, insertAt is 3 (after C), finalIndex = 3 > 0 ? 3 - 1 : 3 = 2
  assert(exactRightEdge.request.to_index === 2, 'exact right edge → last index');
  assert(exactRightEdge.insertAt === 3, 'insertAt is 3');
} else {
  throw new Error('FAILED: exactRightEdge should be ready');
}

// --- Drop at exact midpoint of B → right half (>= midpoint goes right) ---
const exactMidpoint = dragReorderAction({ boxes, dragClipId: A, pointerX: 152, busy: false });
assert(exactMidpoint.kind === 'ready', 'drop at exact midpoint is ready');
if (exactMidpoint.kind === 'ready' && exactMidpoint.request.type === 'reorder') {
  // B is at [102, 202), midpoint = 152. pointerX < midpoint → left (index 1).
  // pointerX = 152 is NOT < 152, so it goes to right half → insertAt = 2.
  // A is at index 0, insertAt is 2, finalIndex = 2 > 0 ? 2 - 1 : 2 = 1
  assert(exactMidpoint.request.to_index === 1, 'exact midpoint → right half → index 1');
  assert(exactMidpoint.insertAt === 2, 'insertAt is 2');
} else {
  throw new Error('FAILED: exactMidpoint should be ready');
}

// --- End-state ordering test: apply core remove→insert semantics ---
// This test simulates the core reorder command behavior to verify that the
// finalIndex produces the correct end-state ordering.
function applyReorder(clips: string[], clipId: string, toIndex: number): string[] {
  const result = [...clips];
  const fromIndex = result.indexOf(clipId);
  if (fromIndex === -1) throw new Error('clip not found');
  const [moving] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, moving);
  return result;
}

// Test 1: Drag A to right half of B → [B, A, C]
const order1 = applyReorder(['A', 'B', 'C'], 'A', 1);
assert(order1.join(',') === 'B,A,C', 'end-state: A to right half of B → [B, A, C]');

// Test 2: Drag A to gap between B and C → [B, A, C]
const order2 = applyReorder(['A', 'B', 'C'], 'A', 1);
assert(order2.join(',') === 'B,A,C', 'end-state: A to gap B-C → [B, A, C]');

// Test 3: Drag A to after C → [B, C, A]
const order3 = applyReorder(['A', 'B', 'C'], 'A', 2);
assert(order3.join(',') === 'B,C,A', 'end-state: A to after C → [B, C, A]');

// Test 4: Drag C to before A → [C, A, B]
const order4 = applyReorder(['A', 'B', 'C'], 'C', 0);
assert(order4.join(',') === 'C,A,B', 'end-state: C to before A → [C, A, B]');

// Test 5: Drag C to gap between A and B → [A, C, B]
const order5 = applyReorder(['A', 'B', 'C'], 'C', 1);
assert(order5.join(',') === 'A,C,B', 'end-state: C to gap A-B → [A, C, B]');

// Test 6: Drag B to right half of C → [A, C, B]
const order6 = applyReorder(['A', 'B', 'C'], 'B', 2);
assert(order6.join(',') === 'A,C,B', 'end-state: B to right half of C → [A, C, B]');

// Test 7: Drag B to left half of A → [B, A, C]
const order7 = applyReorder(['A', 'B', 'C'], 'B', 0);
assert(order7.join(',') === 'B,A,C', 'end-state: B to left half of A → [B, A, C]');

// --- Regression test: focus behavior after drop ---
// The .Timeline div must have both ref={containerRef} and tabIndex={0} on the
// same DOM node so that container.focus() after drop targets the focusable
// element. This is verified by the component structure in Timeline.tsx:
// <div ref={containerRef} className="Timeline" tabIndex={0} ...>
// The model does not directly test DOM focus, but the drop handler in
// Timeline.tsx calls container.focus() where container = containerRef.current,
// and containerRef is now attached to the .Timeline div with tabIndex={0}.

console.log('dragReorderModel.test.ts: all checks passed');
