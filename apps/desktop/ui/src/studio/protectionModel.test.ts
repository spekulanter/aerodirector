// Focused checks for the Protect/Unprotect decision. Self-asserting script,
// same convention as ../screens/oneTapModel.test.ts.
// Run: node --experimental-strip-types src/studio/protectionModel.test.ts
import { protectionToggle, setProtectedRequest } from './protectionModel.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const exact = { ticks: '0', time_base: { num: 1, den: 24 } } as unknown as TimelineClip['source_in'];
function clip(id: string, prot: boolean): TimelineClip {
  return { clip_id: id, media_id: 'med_0000000000000001', sequence_start: 0, duration: 1, source_in: exact, source_out: exact, protected: prot, muted: false, audio_gain_db: 0, audio_fade_in: 0, audio_fade_out: 0, transition_in_frames: 0, transition_kind: 'fade' };
}
const A = 'clp_000000000000000a';
const B = 'clp_000000000000000b';
const clips = [clip(A, false), clip(B, true)];
const base = { clips, mode: 'native' as const, busy: false };

// Exact generated-request encoding, clip id preserved.
const req = setProtectedRequest(clips[0], true);
assert(JSON.stringify(req) === `{"type":"set_protected","clip_id":"${A}","protected":true}`, 'exact set_protected encoding');

// Unprotected selected -> Protect(true); protected selected -> Unprotect(false).
const p = protectionToggle({ ...base, selectedId: A });
assert(p.kind === 'ready' && p.label === 'Protect', 'unprotected clip offers Protect');
assert(p.kind === 'ready' && p.request.type === 'set_protected' && p.request.clip_id === A && p.request.protected === true, 'protect request');
assert(p.kind === 'ready' && /automatic/.test(p.description) && /by hand/.test(p.description), 'describes automatic protection, manual editing allowed');
const u = protectionToggle({ ...base, selectedId: B });
assert(u.kind === 'ready' && u.label === 'Unprotect', 'protected clip offers Unprotect');
assert(u.kind === 'ready' && u.request.type === 'set_protected' && u.request.clip_id === B && u.request.protected === false, 'unprotect request');

// State comes from the API: after a refresh flips the flag, the offer flips.
const after = protectionToggle({ ...base, clips: [clip(A, true), clips[1]], selectedId: A });
assert(after.kind === 'ready' && after.label === 'Unprotect', 'recomputed from reported state (undo/redo safe)');

// Disabled states with explanations.
const none = protectionToggle({ ...base, selectedId: null });
assert(none.kind === 'disabled' && /Select a clip/.test(none.reason), 'no selection');
const stale = protectionToggle({ ...base, selectedId: 'clp_00000000000000ff' });
assert(stale.kind === 'disabled', 'deleted/stale selection disabled');
const demo = protectionToggle({ ...base, mode: 'demo', selectedId: A });
assert(demo.kind === 'disabled' && /native/.test(demo.reason), 'demo rejects with explanation');
const busy = protectionToggle({ ...base, busy: true, selectedId: A });
assert(busy.kind === 'disabled', 'busy disables (pending dedup)');

console.log('protectionModel.test.ts: all checks passed');
