// Focused checks for pin range validation, request encoding and exact matching.
// Self-asserting script, same convention as ./protectionModel.test.ts.
// Run: node --experimental-strip-types src/studio/pinModel.test.ts
import {
  clipPinAction, describePin, frameRangeToFlicks, overlappingPins, partialPinClips,
  gridForRate, pinBlockedReason, pinAllClipsAction, buildPinAllRequests,
  pinEditMessage, rangePinAction, setPinnedRangeRequest, unpinAction,
} from './pinModel.ts';
import type { PinnedRange, TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const G = 23543520n; // 30000/1001 (29.97) frame in flicks
const GN = Number(G);
const exact = { num: '0', den: '1' };
function clip(id: string, startFrame: number, frames: number): TimelineClip {
  return { clip_id: id, media_id: 'med_0000000000000001', sequence_start: startFrame * GN, duration: frames * GN, source_in: exact, source_out: exact, protected: false, muted: false, audio_gain_db: 0, audio_fade_in: 0, audio_fade_out: 0, transition_in_frames: 0, transition_kind: 'fade' };
}
const A = 'clp_000000000000000a';
const B = 'clp_000000000000000b';
const clips = [clip(A, 0, 30), clip(B, 30, 30)];
const V1 = 'trk_0000000000000001';
const pin = (s: number, e: number): PinnedRange => ({ track: V1, seq: { start: s * GN, end: e * GN } });
const gate = { mode: 'native' as const, busy: false, hasProject: true };

// Exact generated-request encoding.
assert(
  JSON.stringify(setPinnedRangeRequest({ start: 0, end: 30 * GN }, true)) ===
    `{"type":"set_pinned_range","track_id":"${V1}","range":{"start":0,"end":${30 * GN}},"pinned":true}`,
  'exact set_pinned_range encoding',
);
// Wire precision: the largest safe integer survives a JSON round trip exactly.
const big = Number.MAX_SAFE_INTEGER;
assert(JSON.parse(JSON.stringify(setPinnedRangeRequest({ start: 0, end: big }, true))).range.end === big, 'safe integer wire exact');

// Whole-clip pin / exact-match unpin.
const pinA = clipPinAction(gate, clips, [], A);
assert(pinA.kind === 'ready' && pinA.label === 'Pin clip range' && pinA.request.type === 'set_pinned_range' && pinA.request.pinned === true && pinA.request.range.end === 30 * GN, 'pin whole clip');
const unA = clipPinAction(gate, clips, [pin(0, 30)], A);
assert(unA.kind === 'ready' && unA.request.type === 'set_pinned_range' && unA.request.pinned === false, 'exact match offers unpin');
const partial = clipPinAction(gate, clips, [pin(0, 20)], A);
assert(partial.kind === 'ready' && partial.request.type === 'set_pinned_range' && partial.request.pinned === true, 'partial pin does not turn clip action into unpin');
const overlapB = clipPinAction(gate, clips, [pin(10, 40)], B);
assert(overlapB.kind === 'ready' && overlapB.label === 'Pin clip range', 'overlapping pin is not an exact match');
assert(clipPinAction(gate, clips, [], null).kind === 'disabled', 'no selection disabled');
assert(clipPinAction(gate, clips, [], 'clp_00000000000000ff').kind === 'disabled', 'stale selection disabled');
assert(clipPinAction({ ...gate, busy: true }, clips, [], A).kind === 'disabled', 'busy disabled');
assert(clipPinAction({ ...gate, mode: 'demo' }, clips, [], A).kind === 'disabled', 'demo disabled');
assert(pinBlockedReason({ ...gate, hasProject: false }) !== null, 'no project disabled');
assert(clipPinAction(gate, [clip(A, 0, 1)].map((c) => ({ ...c, sequence_start: Number.MAX_SAFE_INTEGER })), [], A).kind === 'disabled', 'unsafe clip range rejected, not rounded');

// Typed frame ranges (the keep-first-20s example: frames 0..600).
const end = 60 * GN;
const ok = frameRangeToFlicks('0', '600', G, 600 * GN);
assert(ok.ok && ok.range.start === 0 && ok.range.end === 600 * GN, 'keep first 20s at 30fps');
for (const [s, e, why] of [
  ['', '5', 'blank start'], ['0', '', 'blank end'], ['-1', '5', 'negative'], ['1.5', '5', 'fraction'],
  ['1e2', '5', 'exponent'], ['5', '5', 'empty'], ['6', '5', 'reversed'], ['0', '61', 'past end'],
  ['0', '99999999999999999999', 'out of safe range'], ['abc', '5', 'text'],
] as const) {
  assert(!frameRangeToFlicks(s, e, G, end).ok, `reject ${why}`);
}
assert(!frameRangeToFlicks('0', '5', null, end).ok, 'unknown grid rejected');

// Authoritative grid from the project rate, never from clip boundaries.
assert(gridForRate('30/1') === 23520000n && gridForRate('24/1') === 29400000n && gridForRate('48/1') === 14700000n, 'exact grids');
assert(gridForRate('30000/1001') === G, 'exact 29.97 grid');
assert(gridForRate('30000/1001')! * 30000n === 705600000n * 1001n, '29.97 grid is integral and exact');
for (const bad of [null, '', '48', '7/1', '0/1', '48/0', 'x/y', '48/1 ', '24.0/1']) assert(gridForRate(bad) === null, `unsupported rate ${bad} -> no grid`);
// 48 fps sequence whose clips are all 24 fps aligned: frames use the 48 fps grid.
const g48 = gridForRate('48/1');
const clips24 = [clip(A, 0, 24)].map((c) => ({ ...c, sequence_start: 0, duration: 24 * 29400000 }));
const k48 = frameRangeToFlicks('0', '48', g48, clips24[0].duration);
assert(k48.ok && k48.range.end === 48 * 14700000, '48 fps frames not read as 24 fps');
assert(!frameRangeToFlicks('0', '49', g48, clips24[0].duration).ok, '48 fps range past end rejected');
// Empty timeline with authoritative rate: grid is known, any positive range is out of bounds (not unknown).
const emptyEnd = frameRangeToFlicks('0', '1', G, 0);
assert(!emptyEnd.ok && /past the end/.test(emptyEnd.reason), 'empty timeline: bounds, not unknown grid');
assert(describePin({ track: V1, seq: { start: 0, end: 48 * 14700000 } }, g48!) === 'frames 0–48', 'labels use authoritative grid');
assert(describePin({ track: V1, seq: { start: 1, end: 3 } }, g48) === '1–3 flicks', 'off-grid pin labelled in flicks, not a false frame count');
// Missing settings: frame inputs disabled with the explanation; whole-clip pin still works.
const unk = rangePinAction(gate, '0', '5', gridForRate(null), end);
assert(unk.kind === 'disabled' && /frame rate is not available/.test(unk.reason), 'missing settings disables frame pin');
assert(clipPinAction(gate, clips, [], A).kind === 'ready', 'whole-clip pin independent of frame rate');
// Safe-integer boundary: overflow rejected, boundary value exact.
assert(!frameRangeToFlicks('0', String(Number.MAX_SAFE_INTEGER), G, Number.MAX_SAFE_INTEGER).ok, 'overflow after grid multiply rejected');
assert(!frameRangeToFlicks('9', '3', G, end).ok, 'reversed rejected');
const rp = rangePinAction(gate, '0', '30', G, end);
assert(rp.kind === 'ready' && rp.request.type === 'set_pinned_range' && rp.request.range.end === 30 * GN && rp.request.pinned === true, 'range pin request');
assert(rangePinAction({ ...gate, busy: true }, '0', '30', G, end).kind === 'disabled', 'range busy');

// Unpin removes only the listed range.
const pins = [pin(0, 30), pin(10, 20)];
const un = unpinAction(gate, pins, pins[1]);
assert(un.kind === 'ready' && un.request.type === 'set_pinned_range' && un.request.range.start === 10 * GN && un.request.range.end === 20 * GN && un.request.pinned === false, 'unpin exact listed pin');
assert(unpinAction(gate, [pin(0, 30)], pin(10, 20)).kind === 'disabled', 'stale pin cannot be unpinned');

// Overlap and partial-pin honesty.
assert(overlappingPins(pins).size === 2 && overlappingPins([pin(0, 10), pin(10, 20)]).size === 0, 'overlap detection is half-open');
assert(partialPinClips([pin(0, 20)], clips).join() === A, 'partial pin names touched clip');
assert(partialPinClips([pin(0, 30)], clips).length === 0, 'whole-clip pin is not partial');
assert(describePin(pin(0, 600), G) === 'frames 0–600' && /flicks/.test(describePin(pin(0, 600), null)), 'labels');

// Batch pin: pinAllClipsAction and buildPinAllRequests.
const noPins: PinnedRange[] = [];
const allReady = pinAllClipsAction(gate, clips, noPins);
assert(allReady.kind === 'ready' && allReady.count === 2 && /2 unpinned clips/.test(allReady.description), 'batch pin all unpinned');
const onePinned = pinAllClipsAction(gate, clips, [pin(0, 30)]);
assert(onePinned.kind === 'ready' && onePinned.count === 1 && /1 unpinned clip\b/.test(onePinned.description), 'batch pin one remaining');
const allPinned = pinAllClipsAction(gate, clips, [pin(0, 30), pin(30, 60)]);
assert(allPinned.kind === 'disabled' && /already pinned/.test(allPinned.reason), 'batch pin all already pinned');
const noClips = pinAllClipsAction(gate, [], noPins);
assert(noClips.kind === 'disabled' && /No clips/.test(noClips.reason), 'batch pin no clips');
const batchBusy = pinAllClipsAction({ ...gate, busy: true }, clips, noPins);
assert(batchBusy.kind === 'disabled', 'batch pin busy disabled');
const batchDemo = pinAllClipsAction({ ...gate, mode: 'demo' }, clips, noPins);
assert(batchDemo.kind === 'disabled', 'batch pin demo disabled');
const batchNoProject = pinAllClipsAction({ ...gate, hasProject: false }, clips, noPins);
assert(batchNoProject.kind === 'disabled', 'batch pin no project disabled');

// buildPinAllRequests: one request per unpinned clip, skips already-pinned.
const reqs = buildPinAllRequests(clips, noPins);
assert(reqs.length === 2 && reqs[0].type === 'set_pinned_range' && reqs[0].pinned === true, 'batch requests all clips');
assert(reqs[0].range.start === 0 && reqs[0].range.end === 30 * GN, 'batch request A range');
assert(reqs[1].range.start === 30 * GN && reqs[1].range.end === 60 * GN, 'batch request B range');
const reqsPartial = buildPinAllRequests(clips, [pin(0, 30)]);
assert(reqsPartial.length === 1 && reqsPartial[0].range.start === 30 * GN, 'batch requests skips pinned');
const reqsNone = buildPinAllRequests(clips, [pin(0, 30), pin(30, 60)]);
assert(reqsNone.length === 0, 'batch requests empty when all pinned');

// Pin edit message lifecycle: success clears stale error, failure sets it.
assert(pinEditMessage(true) === null, 'success clears stale error');
assert(pinEditMessage(false) === 'Pin change was not applied; the list shows the current state.', 'failure sets error');
// Regression: fail -> success -> error must be cleared.
const STALE = 'Pin change was not applied; the list shows the current state.';
assert(pinEditMessage(false) === STALE, 'regression setup: failure produces error');
assert(pinEditMessage(true) === null, 'regression: success after failure clears stale error immediately');

console.log('pinModel ok');
