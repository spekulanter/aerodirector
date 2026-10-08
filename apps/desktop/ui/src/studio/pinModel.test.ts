// Focused checks for pin range validation, request encoding and exact matching.
// Self-asserting script, same convention as ./protectionModel.test.ts.
// Run: node --experimental-strip-types src/studio/pinModel.test.ts
import {
  clipPinAction, describePin, frameRangeToFlicks, overlappingPins, partialPinClips,
  pinBlockedReason, rangePinAction, setPinnedRangeRequest, unpinAction,
} from './pinModel.ts';
import type { PinnedRange, TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const G = 23543520n; // 30 fps frame in flicks
const GN = Number(G);
const exact = { num: '0', den: '1' };
function clip(id: string, startFrame: number, frames: number): TimelineClip {
  return { clip_id: id, media_id: 'med_0000000000000001', sequence_start: startFrame * GN, duration: frames * GN, source_in: exact, source_out: exact, protected: false };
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

// Typed frame ranges (the keep-first-20s example: frames 0..600 at 30 fps).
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
assert(!frameRangeToFlicks('0', '5', 12345n, end).ok, 'off-grid grid rejected');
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

console.log('pinModel ok');
