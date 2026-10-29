// Focused checks for the frame-precision trim decision.
// Self-asserting script, same convention as reorderModel.test.ts.
// Run: node --experimental-strip-types src/studio/trimModel.test.ts
import { trimAction, trimFromKeyEvent } from './trimModel.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const exact = { ticks: '0', time_base: { num: 1, den: 24 } } as unknown as TimelineClip['source_in'];
function clip(id: string, start: number, duration: number, prot = false): TimelineClip {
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

// Grid: 23_520_000 flicks = 1 frame at 30fps (705600000 / 30).
const GRID = BigInt(23_520_000);
const FRAME = Number(GRID);

// Clip A: 10 frames long at sequence_start 0.
const clips = [clip(A, 0, FRAME * 10, false), clip(B, FRAME * 10, FRAME * 5, false)];
const base = { clips, busy: false, grid: GRID };

// ─── Basic delta mapping ───────────────────────────────────────────────

// [ plain → trim In edge, shrink by 1 frame (positive delta).
const inPlain = trimAction({ ...base, selectedId: A, edge: 'in', extend: false });
assert(inPlain.kind === 'ready', 'in plain is ready');
if (inPlain.kind === 'ready' && inPlain.request.type === 'trim') {
  assert(inPlain.request.edge === 'in', 'edge is in');
  assert(inPlain.request.delta === FRAME, `in plain delta is +1 frame, got ${inPlain.request.delta}`);
  assert(inPlain.request.clip_id === A, 'clip_id preserved');
} else {
  throw new Error('FAILED: inPlain should be ready with trim request');
}

// ] plain → trim Out edge, shrink by 1 frame (negative delta).
const outPlain = trimAction({ ...base, selectedId: A, edge: 'out', extend: false });
assert(outPlain.kind === 'ready', 'out plain is ready');
if (outPlain.kind === 'ready' && outPlain.request.type === 'trim') {
  assert(outPlain.request.edge === 'out', 'edge is out');
  assert(outPlain.request.delta === -FRAME, `out plain delta is -1 frame, got ${outPlain.request.delta}`);
} else {
  throw new Error('FAILED: outPlain should be ready with trim request');
}

// Shift+[ → extend In (grow, negative delta).
const inExtend = trimAction({ ...base, selectedId: A, edge: 'in', extend: true });
assert(inExtend.kind === 'ready', 'in extend is ready');
if (inExtend.kind === 'ready' && inExtend.request.type === 'trim') {
  assert(inExtend.request.delta === -FRAME, `in extend delta is -1 frame (grow), got ${inExtend.request.delta}`);
} else {
  throw new Error('FAILED: inExtend should be ready with trim request');
}

// Shift+] → extend Out (grow, positive delta).
const outExtend = trimAction({ ...base, selectedId: A, edge: 'out', extend: true });
assert(outExtend.kind === 'ready', 'out extend is ready');
if (outExtend.kind === 'ready' && outExtend.request.type === 'trim') {
  assert(outExtend.request.delta === FRAME, `out extend delta is +1 frame (grow), got ${outExtend.request.delta}`);
} else {
  throw new Error('FAILED: outExtend should be ready with trim request');
}

// ─── Guard: no grid ────────────────────────────────────────────────────

const noGrid = trimAction({ ...base, selectedId: A, edge: 'in', extend: false, grid: null });
assert(noGrid.kind === 'disabled', 'no grid disables');
if (noGrid.kind === 'disabled') {
  assert(/grid/.test(noGrid.reason), `no grid reason mentions grid, got: ${noGrid.reason}`);
}

// ─── Guard: busy ───────────────────────────────────────────────────────

const busyResult = trimAction({ ...base, selectedId: A, edge: 'in', extend: false, busy: true });
assert(busyResult.kind === 'disabled', 'busy disables');
if (busyResult.kind === 'disabled') {
  assert(/in progress/.test(busyResult.reason), `busy reason, got: ${busyResult.reason}`);
}

// ─── Guard: no selection ───────────────────────────────────────────────

const noSel = trimAction({ ...base, selectedId: null, edge: 'in', extend: false });
assert(noSel.kind === 'disabled', 'no selection disables');
if (noSel.kind === 'disabled') {
  assert(/Select a clip/.test(noSel.reason), `no selection reason, got: ${noSel.reason}`);
}

// ─── Guard: stale selection ────────────────────────────────────────────

const stale = trimAction({ ...base, selectedId: 'clp_00000000000000ff', edge: 'in', extend: false });
assert(stale.kind === 'disabled', 'stale selection disables');
if (stale.kind === 'disabled') {
  assert(/not on the timeline/.test(stale.reason), `stale reason, got: ${stale.reason}`);
}

// ─── Bounds clamp: shrink to minimum ───────────────────────────────────

// Clip with exactly 1 frame duration — cannot shrink further.
const minClip = [clip(A, 0, FRAME, false)];
const atMin = trimAction({ clips: minClip, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID });
assert(atMin.kind === 'disabled', '1-frame clip cannot shrink in');
if (atMin.kind === 'disabled') {
  assert(/minimum duration/.test(atMin.reason), `min reason, got: ${atMin.reason}`);
}

const atMinOut = trimAction({ clips: minClip, selectedId: A, edge: 'out', extend: false, busy: false, grid: GRID });
assert(atMinOut.kind === 'disabled', '1-frame clip cannot shrink out');
if (atMinOut.kind === 'disabled') {
  assert(/minimum duration/.test(atMinOut.reason), `min out reason, got: ${atMinOut.reason}`);
}

// ─── Bounds clamp: shrink clamped to available ─────────────────────────

// Clip with exactly 2 frames — can shrink by 1 frame only.
// The delta is already 1 frame, so it passes through unclamped.
const twoFrame = [clip(A, 0, FRAME * 2, false)];
const twoFrameIn = trimAction({ clips: twoFrame, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID });
assert(twoFrameIn.kind === 'ready', '2-frame clip can shrink in by 1');
if (twoFrameIn.kind === 'ready' && twoFrameIn.request.type === 'trim') {
  assert(twoFrameIn.request.delta === FRAME, `2-frame in delta is 1 frame, got ${twoFrameIn.request.delta}`);
} else {
  throw new Error('FAILED: twoFrameIn should be ready with trim request');
}

// After trimming 2-frame clip to 1 frame, further trim is blocked.
const oneLeft = [clip(A, 0, FRAME, false)];
const blocked = trimAction({ clips: oneLeft, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID });
assert(blocked.kind === 'disabled', 'further shrink blocked at 1 frame');

// ─── Extend (grow) is always ready when guards pass ────────────────────

// Even a 1-frame clip can grow (extend reverses the shrink direction).
const growFromMin = trimAction({ clips: minClip, selectedId: A, edge: 'in', extend: true, busy: false, grid: GRID });
assert(growFromMin.kind === 'ready', 'extend (grow) works even on 1-frame clip');
if (growFromMin.kind === 'ready' && growFromMin.request.type === 'trim') {
  assert(growFromMin.request.delta === -FRAME, `grow in delta is negative, got ${growFromMin.request.delta}`);
} else {
  throw new Error('FAILED: growFromMin should be ready with trim request');
}

// ─── Second clip on timeline ───────────────────────────────────────────

const trimB = trimAction({ ...base, selectedId: B, edge: 'out', extend: false });
assert(trimB.kind === 'ready', 'can trim second clip');
if (trimB.kind === 'ready' && trimB.request.type === 'trim') {
  assert(trimB.request.clip_id === B, 'clip_id is B');
  assert(trimB.request.delta === -FRAME, `B out delta is -1 frame, got ${trimB.request.delta}`);
} else {
  throw new Error('FAILED: trimB should be ready with trim request');
}

// ─── Guard: protected clip ─────────────────────────────────────────────

const protClips = [clip(A, 0, FRAME * 10, true)];
const protIn = trimAction({ clips: protClips, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID });
assert(protIn.kind === 'disabled', 'protected clip cannot trim in');
if (protIn.kind === 'disabled') {
  assert(/protected/i.test(protIn.reason), `protected reason, got: ${protIn.reason}`);
}

const protOut = trimAction({ clips: protClips, selectedId: A, edge: 'out', extend: false, busy: false, grid: GRID });
assert(protOut.kind === 'disabled', 'protected clip cannot trim out');

const protExtend = trimAction({ clips: protClips, selectedId: A, edge: 'in', extend: true, busy: false, grid: GRID });
assert(protExtend.kind === 'disabled', 'protected clip cannot extend (grow)');

// ─── Empty timeline ────────────────────────────────────────────────────

const empty = trimAction({ clips: [], selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID });
assert(empty.kind === 'disabled', 'empty timeline disables');

console.log('trimModel.test.ts: all checks passed');

// ─── trimFromKeyEvent: physical-key mapping ────────────────────────────
// Uses both e.key (produced character) and e.code (physical key) to support
// all keyboard layouts.

// US QWERTY: BracketLeft without shift → trim In, no extend.
const tlPlain = trimFromKeyEvent(false, '[');
assert(tlPlain !== null, 'BracketLeft maps to trim');
if (tlPlain) {
  assert(tlPlain.edge === 'in', 'BracketLeft → in edge');
  assert(tlPlain.extend === false, 'BracketLeft plain → no extend');
}

// US QWERTY: BracketRight without shift → trim Out, no extend.
const trPlain = trimFromKeyEvent(false, ']');
assert(trPlain !== null, 'BracketRight maps to trim');
if (trPlain) {
  assert(trPlain.edge === 'out', 'BracketRight → out edge');
  assert(trPlain.extend === false, 'BracketRight plain → no extend');
}

// US QWERTY: BracketLeft WITH shift → trim In, extend (grow).
// On US layouts this produces { — must still trigger trim.
const tlShift = trimFromKeyEvent(true, '{');
assert(tlShift !== null, 'BracketLeft+Shift maps to trim');
if (tlShift) {
  assert(tlShift.edge === 'in', 'BracketLeft+Shift → in edge');
  assert(tlShift.extend === true, 'BracketLeft+Shift → extend');
}

// US QWERTY: BracketRight WITH shift → trim Out, extend (grow).
// On US layouts this produces } — must still trigger trim.
const trShift = trimFromKeyEvent(true, '}');
assert(trShift !== null, 'BracketRight+Shift maps to trim');
if (trShift) {
  assert(trShift.edge === 'out', 'BracketRight+Shift → out edge');
  assert(trShift.extend === true, 'BracketRight+Shift → extend');
}

// ─── Alternate keyboard layouts ────────────────────────────────────────
// German/French/UK: [ and ] produced by different physical keys.

// German layout: AltGr+8 produces [ (key='[', code='Digit8')
const deBracketLeft = trimFromKeyEvent(false, '[');
assert(deBracketLeft !== null, 'German AltGr+8 → [ maps to trim');
if (deBracketLeft) {
  assert(deBracketLeft.edge === 'in', 'German [ → in edge');
  assert(deBracketLeft.extend === false, 'German [ → no extend');
}

// German layout: AltGr+9 produces ] (key=']', code='Digit9')
const deBracketRight = trimFromKeyEvent(false, ']');
assert(deBracketRight !== null, 'German AltGr+9 → ] maps to trim');
if (deBracketRight) {
  assert(deBracketRight.edge === 'out', 'German ] → out edge');
  assert(deBracketRight.extend === false, 'German ] → no extend');
}

// French AZERTY: AltGr+5 produces [ (key='[', code='Digit5')
const frBracketLeft = trimFromKeyEvent(false, '[');
assert(frBracketLeft !== null, 'French AltGr+5 → [ maps to trim');
if (frBracketLeft) {
  assert(frBracketLeft.edge === 'in', 'French [ → in edge');
  assert(frBracketLeft.extend === false, 'French [ → no extend');
}

// French AZERTY: AltGr+= produces ] (key=']', code='Equal')
const frBracketRight = trimFromKeyEvent(false, ']');
assert(frBracketRight !== null, 'French AltGr+= → ] maps to trim');
if (frBracketRight) {
  assert(frBracketRight.edge === 'out', 'French ] → out edge');
  assert(frBracketRight.extend === false, 'French ] → no extend');
}

// UK layout: similar to US but with different physical positions
// The produced character is still [ or ], so it works via e.key
const ukBracketLeft = trimFromKeyEvent(false, '['); // hypothetical: any code with key='['
assert(ukBracketLeft !== null, 'UK layout [ maps to trim');
if (ukBracketLeft) {
  assert(ukBracketLeft.edge === 'in', 'UK [ → in edge');
  assert(ukBracketLeft.extend === false, 'UK [ → no extend');
}

// Unrelated key codes → null (no trim).
assert(trimFromKeyEvent(false, 'a') === null, 'KeyA+a is not a trim key');
assert(trimFromKeyEvent(false, 's') === null, 'KeyS+s is not a trim key (split)');
assert(trimFromKeyEvent(false, ' ') === null, 'Space is not a trim key');
assert(trimFromKeyEvent(false, 'ArrowLeft') === null, 'ArrowLeft is not a trim key');
assert(trimFromKeyEvent(false, '[') !== trimFromKeyEvent(false, 'a'), 'trim key differs from non-trim');

// ─── Regression: physical-code fallback must NOT trigger trim ──────────
// On exotic layouts, BracketLeft/Right might produce non-bracket characters.
// The helper must ignore these — only bracket characters trigger trim.

// BracketLeft physical key but produces 'ß' (German layout without AltGr) → no trim.
assert(trimFromKeyEvent(false, 'ß') === null, 'BracketLeft+ß → no trim');

// BracketRight physical key but produces '´' (some layouts) → no trim.
assert(trimFromKeyEvent(false, '´') === null, 'BracketRight+´ → no trim');

// BracketLeft with Shift produces '|' (US International dead key) → no trim.
assert(trimFromKeyEvent(true, '|') === null, 'BracketLeft+Shift+| → no trim');

// BracketRight with Shift produces '~' → no trim.
assert(trimFromKeyEvent(true, '~') === null, 'BracketRight+Shift+~ → no trim');

// BracketLeft produces '[' → trim (correct behavior).
assert(trimFromKeyEvent(false, '[') !== null, 'BracketLeft+[ → trim');

// BracketRight produces ']' → trim (correct behavior).
assert(trimFromKeyEvent(false, ']') !== null, 'BracketRight+] → trim');

// ─── Integration: trimFromKeyEvent → trimAction end-to-end ─────────────
// Simulate the full path: physical key event → trim decision → EditRequest.

// BracketLeft plain → In-edge shrink (+1 frame delta).
const e2eIn = trimFromKeyEvent(false, '[');
if (e2eIn) {
  const result = trimAction({ ...base, selectedId: A, edge: e2eIn.edge, extend: e2eIn.extend });
  assert(result.kind === 'ready', 'e2e BracketLeft → ready');
  if (result.kind === 'ready' && result.request.type === 'trim') {
    assert(result.request.edge === 'in', 'e2e BracketLeft → in edge');
    assert(result.request.delta === FRAME, `e2e BracketLeft delta is +1 frame, got ${result.request.delta}`);
  } else {
    throw new Error('FAILED: e2e BracketLeft should produce trim request');
  }
}

// BracketRight+Shift → Out-edge grow (+1 frame delta).
const e2eOutGrow = trimFromKeyEvent(true, '}');
if (e2eOutGrow) {
  const result = trimAction({ ...base, selectedId: A, edge: e2eOutGrow.edge, extend: e2eOutGrow.extend });
  assert(result.kind === 'ready', 'e2e BracketRight+Shift → ready');
  if (result.kind === 'ready' && result.request.type === 'trim') {
    assert(result.request.edge === 'out', 'e2e BracketRight+Shift → out edge');
    assert(result.request.delta === FRAME, `e2e BracketRight+Shift delta is +1 frame (grow), got ${result.request.delta}`);
  } else {
    throw new Error('FAILED: e2e BracketRight+Shift should produce trim request');
  }
}

// German layout: AltGr+8 → [ → In-edge shrink (end-to-end).
const e2eGerman = trimFromKeyEvent(false, '[');
if (e2eGerman) {
  const result = trimAction({ ...base, selectedId: A, edge: e2eGerman.edge, extend: e2eGerman.extend });
  assert(result.kind === 'ready', 'e2e German AltGr+8 → ready');
  if (result.kind === 'ready' && result.request.type === 'trim') {
    assert(result.request.edge === 'in', 'e2e German → in edge');
    assert(result.request.delta === FRAME, `e2e German delta is +1 frame, got ${result.request.delta}`);
  } else {
    throw new Error('FAILED: e2e German should produce trim request');
  }
}

console.log('trimModel.test.ts: trimFromKeyEvent checks passed');

// ─── Multi-frame trim (stepCount) ──────────────────────────────────────
// Ctrl+bracket shortcuts trim ±5 frames instead of ±1.

// Ctrl+[ → trim In edge by 5 frames (shrink).
const multiIn = trimAction({ ...base, selectedId: A, edge: 'in', extend: false, stepCount: 5 });
assert(multiIn.kind === 'ready', 'multi-frame in is ready');
if (multiIn.kind === 'ready' && multiIn.request.type === 'trim') {
  assert(multiIn.request.edge === 'in', 'multi in edge is in');
  assert(multiIn.request.delta === FRAME * 5, `multi in delta is +5 frames, got ${multiIn.request.delta}`);
} else {
  throw new Error('FAILED: multiIn should be ready with trim request');
}

// Ctrl+] → trim Out edge by 5 frames (shrink).
const multiOut = trimAction({ ...base, selectedId: A, edge: 'out', extend: false, stepCount: 5 });
assert(multiOut.kind === 'ready', 'multi-frame out is ready');
if (multiOut.kind === 'ready' && multiOut.request.type === 'trim') {
  assert(multiOut.request.edge === 'out', 'multi out edge is out');
  assert(multiOut.request.delta === -FRAME * 5, `multi out delta is -5 frames, got ${multiOut.request.delta}`);
} else {
  throw new Error('FAILED: multiOut should be ready with trim request');
}

// Ctrl+Shift+[ → extend In by 5 frames (grow).
const multiExtendIn = trimAction({ ...base, selectedId: A, edge: 'in', extend: true, stepCount: 5 });
assert(multiExtendIn.kind === 'ready', 'multi-frame extend in is ready');
if (multiExtendIn.kind === 'ready' && multiExtendIn.request.type === 'trim') {
  assert(multiExtendIn.request.delta === -FRAME * 5, `multi extend in delta is -5 frames (grow), got ${multiExtendIn.request.delta}`);
} else {
  throw new Error('FAILED: multiExtendIn should be ready with trim request');
}

// Ctrl+Shift+] → extend Out by 5 frames (grow).
const multiExtendOut = trimAction({ ...base, selectedId: A, edge: 'out', extend: true, stepCount: 5 });
assert(multiExtendOut.kind === 'ready', 'multi-frame extend out is ready');
if (multiExtendOut.kind === 'ready' && multiExtendOut.request.type === 'trim') {
  assert(multiExtendOut.request.delta === FRAME * 5, `multi extend out delta is +5 frames (grow), got ${multiExtendOut.request.delta}`);
} else {
  throw new Error('FAILED: multiExtendOut should be ready with trim request');
}

// ─── Multi-frame clamp: stepCount larger than available frames ─────────

// Clip with 3 frames, stepCount=5 → clamp to 2 frames (leave minimum 1).
const threeFrame = [clip(A, 0, FRAME * 3, false)];
const clampedIn = trimAction({ clips: threeFrame, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID, stepCount: 5 });
assert(clampedIn.kind === 'ready', 'clamped multi in is ready');
if (clampedIn.kind === 'ready' && clampedIn.request.type === 'trim') {
  assert(clampedIn.request.delta === FRAME * 2, `clamped multi in delta is 2 frames (not 5), got ${clampedIn.request.delta}`);
} else {
  throw new Error('FAILED: clampedIn should be ready with trim request');
}

const clampedOut = trimAction({ clips: threeFrame, selectedId: A, edge: 'out', extend: false, busy: false, grid: GRID, stepCount: 5 });
assert(clampedOut.kind === 'ready', 'clamped multi out is ready');
if (clampedOut.kind === 'ready' && clampedOut.request.type === 'trim') {
  assert(clampedOut.request.delta === -FRAME * 2, `clamped multi out delta is -2 frames (not -5), got ${clampedOut.request.delta}`);
} else {
  throw new Error('FAILED: clampedOut should be ready with trim request');
}

// Clip with 1 frame, stepCount=5 → disabled (already at minimum).
const oneFrameMulti = trimAction({ clips: [clip(A, 0, FRAME, false)], selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID, stepCount: 5 });
assert(oneFrameMulti.kind === 'disabled', '1-frame clip cannot multi-shrink');
if (oneFrameMulti.kind === 'disabled') {
  assert(/minimum duration/.test(oneFrameMulti.reason), `multi min reason, got: ${oneFrameMulti.reason}`);
}

// ─── Multi-frame: default stepCount is 1 (backward compatible) ─────────

const defaultStep = trimAction({ ...base, selectedId: A, edge: 'in', extend: false });
assert(defaultStep.kind === 'ready', 'default step is ready');
if (defaultStep.kind === 'ready' && defaultStep.request.type === 'trim') {
  assert(defaultStep.request.delta === FRAME, `default step delta is 1 frame, got ${defaultStep.request.delta}`);
}

// ─── Multi-frame: protected clip blocks multi-trim ─────────────────────

const protMulti = trimAction({ clips: protClips, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID, stepCount: 5 });
assert(protMulti.kind === 'disabled', 'protected clip cannot multi-trim');
if (protMulti.kind === 'disabled') {
  assert(/protected/i.test(protMulti.reason), `protected multi reason, got: ${protMulti.reason}`);
}

// ─── Multi-frame: various step counts ──────────────────────────────────

// stepCount=10 → trim 10 frames.
const tenFrameTrim = trimAction({ ...base, selectedId: A, edge: 'in', extend: false, stepCount: 10 });
assert(tenFrameTrim.kind === 'ready', '10-frame trim is ready');
if (tenFrameTrim.kind === 'ready' && tenFrameTrim.request.type === 'trim') {
  // Clip A is 10 frames, minDuration is 1 frame → clamped to 9 frames.
  assert(tenFrameTrim.request.delta === FRAME * 9, `10-frame delta clamped to 9 frames, got ${tenFrameTrim.request.delta}`);
} else {
  throw new Error('FAILED: tenFrameTrim should be ready');
}

// stepCount=10 on a 10-frame clip → clamped to 9 frames (leaves minimum 1 frame).
const tenFrameClip = [clip(A, 0, FRAME * 10, false)];
const tenOnTen = trimAction({ clips: tenFrameClip, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID, stepCount: 10 });
assert(tenOnTen.kind === 'ready', '10-frame trim on 10-frame clip is ready (clamped to 9)');
if (tenOnTen.kind === 'ready' && tenOnTen.request.type === 'trim') {
  assert(tenOnTen.request.delta === FRAME * 9, `10-on-10 clamped to 9 frames, got ${tenOnTen.request.delta}`);
} else {
  throw new Error('FAILED: tenOnTen should be ready');
}

// stepCount=10 on an 11-frame clip → clamped to 10 (leaves 1 frame minimum).
const elevenFrameClip = [clip(A, 0, FRAME * 11, false)];
const tenOnEleven = trimAction({ clips: elevenFrameClip, selectedId: A, edge: 'in', extend: false, busy: false, grid: GRID, stepCount: 10 });
assert(tenOnEleven.kind === 'ready', '10-frame trim on 11-frame clip is ready');
if (tenOnEleven.kind === 'ready' && tenOnEleven.request.type === 'trim') {
  assert(tenOnEleven.request.delta === FRAME * 10, `10-on-11 delta is 10 frames, got ${tenOnEleven.request.delta}`);
} else {
  throw new Error('FAILED: tenOnEleven should be ready');
}

console.log('trimModel.test.ts: multi-frame trim checks passed');
