// Self-asserting script, same convention as ./quickAdjustTransitions.test.ts.
// Run: node --experimental-strip-types src/screens/oneTapTemplates.test.ts
import { ONE_TAP_TEMPLATES } from './oneTapTemplates.ts';
import { transitionRequests } from './quickAdjustTransitions.ts';
import { TRANSITION_KINDS } from '../studio/transitionPresetModel.ts';
import { LOOKS } from '../studio/lookModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const ids = new Set(ONE_TAP_TEMPLATES.map((t) => t.id));
assert(ids.size === ONE_TAP_TEMPLATES.length, 'template ids are unique');
for (const t of ONE_TAP_TEMPLATES) {
  assert(t.seconds >= 1 && t.seconds <= 600, `${t.id}: sensible length`);
  assert(LOOKS.some((l) => l.value === t.look), `${t.id}: look is one the app offers`);
  if (t.transition) {
    assert(TRANSITION_KINDS.includes(t.transition.kind), `${t.id}: transition kind is one the app offers`);
    assert(t.transition.frames > 0 && t.transition.frames <= 120, `${t.id}: sensible transition length`);
  }
}

// A template's transition becomes ordinary set_transition edits on unprotected cuts only.
const clip = (id: string, start: number, prot: boolean) =>
  ({ clip_id: id, sequence_start: start, protected: prot, transition_in_frames: 0, transition_kind: 'fade' }) as never;
const clips = [clip('a', 0, false), clip('b', 10, false), clip('c', 20, true), clip('d', 30, false)];
const reqs = transitionRequests(clips, 'all', { kind: 'zoomin', frames: 12 });
assert(reqs.length === 2, 'the first clip and the protected clip get none');
assert(reqs.every((r) => r.type === 'set_transition' && r.kind === 'zoomin' && r.frames === 12), 'style is applied');

console.log('oneTapTemplates.test.ts: all checks passed');
