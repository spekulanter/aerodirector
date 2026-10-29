// Focused checks for the mouse edge-drag trim model.
// Self-asserting script, same convention as dragReorderModel.test.ts.
// Run: node --experimental-strip-types src/studio/dragTrimModel.test.ts
import { dragTrimAction, trimEdgeAtX, TRIM_HANDLE_PX, beginTrimDrag, updateTrimDrag, describeTrimAction, mediaSourceFlicks, srcTimeFlicks } from './dragTrimModel.ts';
import type { ClipBox } from './dragTrimModel.ts';
import type { ExactTime, MediaDescriptor, TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const EXACT = (num: string, den: string): ExactTime => ({ num, den });

function clip(id: string, start: number, duration: number, sourceIn: ExactTime, sourceOut: ExactTime, prot = false): TimelineClip {
  return {
    clip_id: id,
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration,
    source_in: sourceIn,
    source_out: sourceOut,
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

// 1 frame at 30fps = 23_520_000 flicks.
const GRID = BigInt(23_520_000);
const FRAME = Number(GRID);

// Clip A: 10 frames, source frames [30, 40) of a 60-frame media.
// Box width 100px → 10px per frame (1 frame = 10px).
const srcIn = EXACT('1', '1'); // 30/30 s
const srcOut = EXACT('4', '3'); // 40/30 s
const a = clip(A, 0, FRAME * 10, srcIn, srcOut, false);
const boxA: ClipBox = { clip: a, left: 0, width: 100 };
const MEDIA = BigInt(FRAME * 60);

// ─── Edge hit zones ────────────────────────────────────────────────────

const hz = { clip: a, left: 100, width: 100 };
assert(TRIM_HANDLE_PX === 8, 'default handle width is 8px');
assert(trimEdgeAtX(hz, 100) === 'in', 'left border grabs in edge');
assert(trimEdgeAtX(hz, 108) === 'in', 'within in handle grabs in edge');
assert(trimEdgeAtX(hz, 109) === null, 'just past in handle selects nothing');
assert(trimEdgeAtX(hz, 200) === 'out', 'right border grabs out edge');
assert(trimEdgeAtX(hz, 192) === 'out', 'within out handle grabs out edge');
assert(trimEdgeAtX(hz, 191) === null, 'just past out handle selects nothing');
assert(trimEdgeAtX(hz, 150) === null, 'middle of clip selects nothing');
assert(trimEdgeAtX(hz, 99) === null, 'left of clip selects nothing');
assert(trimEdgeAtX(hz, 201) === null, 'right of clip selects nothing');

// Narrow clip: nearer edge wins in the overlap.
const narrow = { clip: a, left: 0, width: 10 };
assert(trimEdgeAtX(narrow, 4) === 'in', 'narrow clip nearer-left grabs in');
assert(trimEdgeAtX(narrow, 6) === 'out', 'narrow clip nearer-right grabs out');
assert(trimEdgeAtX(narrow, 5) === 'in', 'narrow clip tie favors in');

// ─── Pointer delta → frame trims ───────────────────────────────────────

const base = { box: boxA, grid: GRID, busy: false, mediaSourceFlicks: MEDIA };

// In edge: drag right by one frame → shrink (positive delta).
const inShrink = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 10 });
assert(inShrink.kind === 'ready', 'in shrink is ready');
if (inShrink.kind === 'ready' && inShrink.request.type === 'trim') {
  assert(inShrink.request.edge === 'in', 'in shrink edge is in');
  assert(inShrink.request.delta === FRAME, `in shrink delta is +1 frame, got ${inShrink.request.delta}`);
  assert(inShrink.request.clip_id === A, 'clip_id preserved');
} else {
  throw new Error('FAILED: inShrink should be ready with trim request');
}

// In edge: drag left by two frames → grow (negative delta).
const inGrow = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: -20 });
assert(inGrow.kind === 'ready', 'in grow is ready');
if (inGrow.kind === 'ready' && inGrow.request.type === 'trim') {
  assert(inGrow.request.delta === -2 * FRAME, `in grow delta is -2 frames, got ${inGrow.request.delta}`);
} else {
  throw new Error('FAILED: inGrow should be ready with trim request');
}

// Out edge: drag right by two frames → grow (positive delta).
const outGrow = dragTrimAction({ ...base, edge: 'out', startPointerX: 100, pointerX: 120 });
assert(outGrow.kind === 'ready', 'out grow is ready');
if (outGrow.kind === 'ready' && outGrow.request.type === 'trim') {
  assert(outGrow.request.edge === 'out', 'out grow edge is out');
  assert(outGrow.request.delta === 2 * FRAME, `out grow delta is +2 frames, got ${outGrow.request.delta}`);
} else {
  throw new Error('FAILED: outGrow should be ready with trim request');
}

// Out edge: drag left by two frames → shrink (negative delta).
const outShrink = dragTrimAction({ ...base, edge: 'out', startPointerX: 100, pointerX: 80 });
assert(outShrink.kind === 'ready', 'out shrink is ready');
if (outShrink.kind === 'ready' && outShrink.request.type === 'trim') {
  assert(outShrink.request.delta === -2 * FRAME, `out shrink delta is -2 frames, got ${outShrink.request.delta}`);
} else {
  throw new Error('FAILED: outShrink should be ready with trim request');
}

// ─── Grid snap: sub-frame drag is a noop ───────────────────────────────

const subFrame = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 4 });
assert(subFrame.kind === 'noop', 'sub-half-frame drag is noop');

const justOver = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 6 });
assert(justOver.kind === 'ready', 'over-half-frame drag snaps up to 1 frame');
if (justOver.kind === 'ready' && justOver.request.type === 'trim') {
  assert(justOver.request.delta === FRAME, `snapped delta is 1 frame, got ${justOver.request.delta}`);
} else {
  throw new Error('FAILED: justOver should be ready');
}

const still = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 0 });
assert(still.kind === 'noop', 'no pointer movement is noop');

// ─── Minimum one-frame bound ───────────────────────────────────────────

const oneFrame = clip(A, 0, FRAME, srcIn, srcOut, false);
const oneBox: ClipBox = { clip: oneFrame, left: 0, width: 100 };
const atMinIn = dragTrimAction({ box: oneBox, edge: 'in', startPointerX: 0, pointerX: 100, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(atMinIn.kind === 'disabled', '1-frame clip cannot shrink in');
if (atMinIn.kind === 'disabled') {
  assert(/minimum duration/.test(atMinIn.reason), `min in reason, got: ${atMinIn.reason}`);
}
const atMinOut = dragTrimAction({ box: oneBox, edge: 'out', startPointerX: 100, pointerX: 0, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(atMinOut.kind === 'disabled', '1-frame clip cannot shrink out');
if (atMinOut.kind === 'disabled') {
  assert(/minimum duration/.test(atMinOut.reason), `min out reason, got: ${atMinOut.reason}`);
}

// A large shrink request clamps to the available room (10-frame clip → 9).
const clampIn = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 300 });
assert(clampIn.kind === 'ready', 'oversized in shrink clamps and is ready');
if (clampIn.kind === 'ready' && clampIn.request.type === 'trim') {
  assert(clampIn.request.delta === 9 * FRAME, `in shrink clamps to 9 frames, got ${clampIn.request.delta}`);
} else {
  throw new Error('FAILED: clampIn should be ready');
}
const clampOut = dragTrimAction({ ...base, edge: 'out', startPointerX: 100, pointerX: -200 });
assert(clampOut.kind === 'ready', 'oversized out shrink clamps and is ready');
if (clampOut.kind === 'ready' && clampOut.request.type === 'trim') {
  assert(clampOut.request.delta === -9 * FRAME, `out shrink clamps to -9 frames, got ${clampOut.request.delta}`);
} else {
  throw new Error('FAILED: clampOut should be ready');
}

// ─── Source-duration bounds ────────────────────────────────────────────

// In grow is capped by source_in (30 frames of head).
const inGrowClamp = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: -400 });
assert(inGrowClamp.kind === 'ready', 'oversized in grow clamps and is ready');
if (inGrowClamp.kind === 'ready' && inGrowClamp.request.type === 'trim') {
  assert(inGrowClamp.request.delta === -30 * FRAME, `in grow clamps to 30 frames, got ${inGrowClamp.request.delta}`);
} else {
  throw new Error('FAILED: inGrowClamp should be ready');
}

// In grow with no source before the in-point is disabled.
const noHead = clip(A, 0, FRAME * 10, EXACT('0', '1'), EXACT('1', '3'), false);
const noHeadBox: ClipBox = { clip: noHead, left: 0, width: 100 };
const noHeadGrow = dragTrimAction({ box: noHeadBox, edge: 'in', startPointerX: 0, pointerX: -20, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(noHeadGrow.kind === 'disabled', 'in grow with no source head is disabled');
if (noHeadGrow.kind === 'disabled') {
  assert(/before the in-point/.test(noHeadGrow.reason), `no-head reason, got: ${noHeadGrow.reason}`);
}

// Out grow is capped by mediaSourceFlicks - source_out (60 - 40 = 20 frames).
const outGrowClamp = dragTrimAction({ ...base, edge: 'out', startPointerX: 100, pointerX: 500 });
assert(outGrowClamp.kind === 'ready', 'oversized out grow clamps and is ready');
if (outGrowClamp.kind === 'ready' && outGrowClamp.request.type === 'trim') {
  assert(outGrowClamp.request.delta === 20 * FRAME, `out grow clamps to 20 frames, got ${outGrowClamp.request.delta}`);
} else {
  throw new Error('FAILED: outGrowClamp should be ready');
}

// Out grow with no source tail is disabled.
const noTail = clip(A, 0, FRAME * 10, srcIn, EXACT('2', '1'), false); // source_out = 60 frames
const noTailBox: ClipBox = { clip: noTail, left: 0, width: 100 };
const noTailGrow = dragTrimAction({ box: noTailBox, edge: 'out', startPointerX: 100, pointerX: 120, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(noTailGrow.kind === 'disabled', 'out grow with no source tail is disabled');
if (noTailGrow.kind === 'disabled') {
  assert(/after the out-point/.test(noTailGrow.reason), `no-tail reason, got: ${noTailGrow.reason}`);
}

// Without the media length the out grow is left to the backend (not clamped).
const unknownMedia = dragTrimAction({ box: boxA, edge: 'out', startPointerX: 100, pointerX: 500, grid: GRID, busy: false, mediaSourceFlicks: null });
assert(unknownMedia.kind === 'ready', 'out grow with unknown media length is ready');
if (unknownMedia.kind === 'ready' && unknownMedia.request.type === 'trim') {
  assert(unknownMedia.request.delta === 40 * FRAME, `unclamped out grow is 40 frames, got ${unknownMedia.request.delta}`);
} else {
  throw new Error('FAILED: unknownMedia should be ready');
}

// ─── Guards: protected, busy, unready grid ─────────────────────────────

const protectedClip = clip(A, 0, FRAME * 10, srcIn, srcOut, true);
const protBox: ClipBox = { clip: protectedClip, left: 0, width: 100 };
const prot = dragTrimAction({ box: protBox, edge: 'in', startPointerX: 0, pointerX: 10, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(prot.kind === 'disabled', 'protected clip is disabled');
if (prot.kind === 'disabled') {
  assert(/Protected/.test(prot.reason), `protected reason, got: ${prot.reason}`);
}

const busy = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 10, busy: true });
assert(busy.kind === 'disabled', 'busy disables');
if (busy.kind === 'disabled') {
  assert(/in progress/.test(busy.reason), `busy reason, got: ${busy.reason}`);
}

const noGrid = dragTrimAction({ ...base, edge: 'in', startPointerX: 0, pointerX: 10, grid: null });
assert(noGrid.kind === 'disabled', 'unready grid disables');
if (noGrid.kind === 'disabled') {
  assert(/grid/.test(noGrid.reason), `no-grid reason, got: ${noGrid.reason}`);
}

// ─── End-to-end: hit zone → drag → trim request ────────────────────────

const grabbed = trimEdgeAtX(hz, 100);
assert(grabbed === 'in', 'grab left handle');
if (grabbed) {
  const e2e = dragTrimAction({ box: { clip: a, left: 100, width: 100 }, edge: grabbed, startPointerX: 100, pointerX: 130, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
  assert(e2e.kind === 'ready', 'e2e grab + drag is ready');
  if (e2e.kind === 'ready' && e2e.request.type === 'trim') {
    assert(e2e.request.edge === 'in', 'e2e edge is in');
    assert(e2e.request.delta === 3 * FRAME, `e2e delta is +3 frames, got ${e2e.request.delta}`);
  } else {
    throw new Error('FAILED: e2e should produce trim request');
  }
}

console.log('dragTrimModel.test.ts: all checks passed');

// ─── Event/model session: pointer-down → move → committed request ──────

// mediaSourceFlicks: a descriptor whose duration is 2s = 60 frames at 30fps.
const mediaDesc = { id: 'med_0000000000000001', duration: { ticks: '2', time_base: { num: 1, den: 1 } } } as unknown as MediaDescriptor;
assert(srcTimeFlicks({ ticks: '1', time_base: { num: 1, den: 30 } }) === BigInt(FRAME), 'srcTimeFlicks: 1/30 s = 1 frame');
assert(srcTimeFlicks({ ticks: '2', time_base: { num: 1, den: 1 } }) === BigInt(FRAME * 60), 'srcTimeFlicks: 2 s = 60 frames');
assert(mediaSourceFlicks([mediaDesc], 'med_0000000000000001') === BigInt(FRAME * 60), 'mediaSourceFlicks resolves the descriptor');
assert(mediaSourceFlicks([mediaDesc], 'med_ffffffffffffffff') === null, 'mediaSourceFlicks null for unknown media');

const sessionBoxes: ClipBox[] = [boxA];

// Grabbing the middle selects no edge, so the reorder path stays free.
const midGrab = beginTrimDrag({ boxes: sessionBoxes, clipId: A, pointerX: 50, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(midGrab.kind === 'no-edge', 'middle grab is no-edge');

// Grabbing the left handle starts an In gesture.
const leftGrab = beginTrimDrag({ boxes: sessionBoxes, clipId: A, pointerX: 4, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(leftGrab.kind === 'active', 'left handle starts a trim');
if (leftGrab.kind === 'active') {
  assert(leftGrab.session.edge === 'in', 'session edge is in');
  // Move the pointer 30px right → +3 frames shrink.
  const moved = updateTrimDrag(leftGrab.session, 34);
  assert(moved.kind === 'ready', 'move produces a ready request');
  if (moved.kind === 'ready' && moved.request.type === 'trim') {
    assert(moved.request.edge === 'in', 'session request edge is in');
    assert(moved.request.delta === 3 * FRAME, `session delta is +3 frames, got ${moved.request.delta}`);
    assert(moved.request.clip_id === A, 'session request clip_id preserved');
    assert(describeTrimAction(moved, GRID) === 'Trim in +3f', `ready description, got ${describeTrimAction(moved, GRID)}`);
  } else {
    throw new Error('FAILED: moved should produce a trim request');
  }
  // Back to the start → noop, so no edit is committed.
  const back = updateTrimDrag(leftGrab.session, 4);
  assert(back.kind === 'noop', 'returning to the start is a noop');
  assert(describeTrimAction(back, GRID) === 'Trim in: no frame change.', 'noop description');
}

// Grabbing the right handle starts an Out gesture.
const rightGrab = beginTrimDrag({ boxes: sessionBoxes, clipId: A, pointerX: 96, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(rightGrab.kind === 'active', 'right handle starts a trim');
if (rightGrab.kind === 'active') {
  assert(rightGrab.session.edge === 'out', 'session edge is out');
  // Out grow during the session is capped by the media tail (60 - 40 = 20f).
  const big = updateTrimDrag(rightGrab.session, 496);
  assert(big.kind === 'ready', 'oversized out grow is ready (clamped)');
  if (big.kind === 'ready' && big.request.type === 'trim') {
    assert(big.request.delta === 20 * FRAME, `session out grow clamps to 20 frames, got ${big.request.delta}`);
  } else {
    throw new Error('FAILED: big should produce a trim request');
  }
}

// Guards surface as disabled starts carrying the model's reason.
const protectedGrab = beginTrimDrag({ boxes: [{ clip: clip(A, 0, FRAME * 10, srcIn, srcOut, true), left: 0, width: 100 }], clipId: A, pointerX: 4, grid: GRID, busy: false, mediaSourceFlicks: MEDIA });
assert(protectedGrab.kind === 'disabled', 'protected edge grab is disabled');
if (protectedGrab.kind === 'disabled') assert(/Protected/.test(protectedGrab.reason), 'protected start reason');
const busyGrab = beginTrimDrag({ boxes: sessionBoxes, clipId: A, pointerX: 4, grid: GRID, busy: true, mediaSourceFlicks: MEDIA });
assert(busyGrab.kind === 'disabled', 'busy edge grab is disabled');
const unreadyGrab = beginTrimDrag({ boxes: sessionBoxes, clipId: A, pointerX: 4, grid: null, busy: false, mediaSourceFlicks: MEDIA });
assert(unreadyGrab.kind === 'disabled', 'unready edge grab is disabled');

console.log('dragTrimModel.test.ts: session/event checks passed');
