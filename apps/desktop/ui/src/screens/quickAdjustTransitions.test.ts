// Self-asserting script, same convention as ../studio/pinModel.test.ts.
// Run: node --experimental-strip-types src/screens/quickAdjustTransitions.test.ts
import type { TimelineClip } from '../bindings.ts';
import { TRANSITION_FRAMES, transitionRequests } from './quickAdjustTransitions.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAILED: ${msg}`);
}

function clip(n: number, over: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: `clp_${n}`,
    media_id: 'med_1',
    sequence_start: n * 100,
    duration: 100,
    source_in: { num: 0, den: 1 },
    source_out: { num: 4, den: 1 },
    protected: false,
    muted: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    transition_kind: 'fade',
    ...over,
  } as TimelineClip;
}
const ids = (r: ReturnType<typeof transitionRequests>) =>
  r.map((x) => (x.type === 'set_transition' ? `${x.clip_id}:${x.frames}` : '?'));

const four = [clip(3), clip(0), clip(2), clip(1)]; // out of order on purpose

assert(
  ids(transitionRequests(four, 'all')).join() ===
    `clp_1:${TRANSITION_FRAMES},clp_2:${TRANSITION_FRAMES},clp_3:${TRANSITION_FRAMES}`,
  'all: every cut except the first clip, in timeline order',
);
assert(
  ids(transitionRequests(four, 'some')).join() ===
    `clp_1:${TRANSITION_FRAMES},clp_3:${TRANSITION_FRAMES}`,
  'some: every second cut',
);
assert(transitionRequests(four, 'none').length === 0, 'none: nothing to remove');

const mixed = [
  clip(0),
  clip(1, { transition_in_frames: 12, transition_kind: 'wipeleft' }),
  clip(2, { protected: true, transition_in_frames: 24 }),
  clip(3, { transition_in_frames: 24 }),
];
assert(ids(transitionRequests(mixed, 'none')).join() === 'clp_1:0,clp_3:0', 'none clears unprotected only');
const all = transitionRequests(mixed, 'all');
assert(ids(all).join() === 'clp_1:24', 'all: skips protected and already-correct clips');
assert(all[0].type === 'set_transition' && all[0].kind === 'fade', 'all sets the fade style');
const cleared = transitionRequests(mixed, 'none')[0];
assert(cleared.type === 'set_transition' && cleared.kind === 'wipeleft', 'clearing keeps the existing style');
assert(transitionRequests([clip(0)], 'all').length === 0, 'single clip has no cuts');

console.log('quickAdjustTransitions.test.ts: all checks passed');
