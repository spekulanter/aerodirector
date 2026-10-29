// Pure-model checks for the manual timeline's frame grid. Same convention as
// ./pinModel.test.ts.  Run: node --experimental-strip-types src/studio/timelineGrid.test.ts
//
// The defect: the manual grid used to be deriveGridFlicks(clips) ?? 23543520n, the
// gcd of clip boundaries. That gcd is a whole multiple (k) of the true frame, so
// ±1f could step by an entire clip, splits were unreachable and trims rejected.
// The fix sources the grid from the authoritative sequence rate, exactly like the
// pin panel, with a demo-only model fallback and honest gating when the rate is
// unknown. These tests pin the resolved grid and the user-visible step/timecode.
import type { FrameRate, TimelineClip } from '../bindings.ts';
import { deriveGridFlicks, formatSeqTime, snapToFlicks } from '../api/time.ts';
import { resolveManualGrid } from './timelineGrid.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const EXACT = { num: '0', den: '1' };
let idSeq = 0;
function clip(start: number, duration: number): TimelineClip {
  idSeq += 1;
  return {
    clip_id: `clp_${idSeq.toString(16).padStart(16, '0')}`,
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration,
    source_in: EXACT,
    source_out: EXACT,
    protected: false,
    muted: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
    transition_kind: 'fade',
  };
}

const F48 = 14700000n; // 48/1 frame in flicks
const F2997 = 23543520n; // 30000/1001 frame
const F24 = 29400000n; // 24/1 frame

const native = (rate: FrameRate | null, status: 'none' | 'loading' | 'known' | 'failed', error: string | null, clips: TimelineClip[]) =>
  resolveManualGrid({ mode: 'native', sequenceRate: rate, sequenceRateStatus: status, sequenceRateError: error, clips });

// 1. Single long clip at 48/1 — the worst case the old gcd hit: gcd == whole clip.
const oneClip = [clip(0, Number(1001n * F48))]; // 1001 frames = 14 714 700 000 flicks
const coarseSingle = deriveGridFlicks(oneClip)!; // what the OLD code stepped by
assert(coarseSingle === 1001n * F48, 'old gcd for a single clip is the whole clip (the bug)');
const single = native('48/1', 'known', null, oneClip);
assert(single.kind === 'authoritative' && single.grid === F48, 'known 48/1 steps ONE frame, not the clip length');
assert(single.kind !== 'unavailable' && single.grid !== coarseSingle, 'authoritative grid is strictly finer than the coarse gcd');

// 2. Multiple clip lengths whose gcd is >1 frame (48/1 project, 30/1-sourced clips).
const twoClips = [clip(0, Number(120n * F48)), clip(Number(120n * F48), Number(168n * F48))];
assert(deriveGridFlicks(twoClips)! === 24n * F48, 'old gcd of 120 and 168 frames is 24 frames (coarse)');
assert(native('48/1', 'known', null, twoClips).grid === F48, 'two-clip timeline still steps one frame at 48/1');

// 3. Equal-length clips must NOT collapse to the clip length.
const equalClips = [clip(0, Number(300n * F48)), clip(Number(300n * F48), Number(300n * F48))];
assert(deriveGridFlicks(equalClips)! === 300n * F48, 'old gcd of equal clips equals the whole clip (coarse)');
assert(native('48/1', 'known', null, equalClips).grid === F48, 'equal-length clips do not make the frame the clip length');

// 4. Fractional 30000/1001 stays exact and is not the clip length.
const fracClips = [clip(0, Number(300n * F2997))];
const frac = native('30000/1001', 'known', null, fracClips);
assert(frac.kind === 'authoritative' && frac.grid === F2997, 'known 30000/1001 uses the exact fractional frame');
assert(F2997 * 30000n === 705600000n * 1001n, '29.97 frame grid is integral and exact');
assert(deriveGridFlicks(fracClips)! === 300n * F2997, 'gcd for a single 29.97 clip is the whole clip (coarse)');

// 5. Authoritative rate governs, not the clip lattice: 24fps-aligned clips at 48/1.
const mixed = [clip(0, Number(24n * F24)), clip(Number(24n * F24), Number(24n * F24))];
assert(deriveGridFlicks(mixed)! === 24n * F24, 'clips authored on a 24fps grid give a coarse gcd');
assert(native('48/1', 'known', null, mixed).grid === F48, '48/1 authoritative frame wins over the 24fps clip gcd');

// 6. Unknown / loading / failed native rate: gate, never guess, never fall back to gcd.
for (const [status, rate] of [['loading', null], ['none', null], ['failed', null]] as const) {
  const g = native(rate, status, status === 'failed' ? 'host said no' : null, oneClip);
  assert(g.kind === 'unavailable' && g.grid === null, `${status} native rate gates frame editing (no guessed grid)`);
  assert(g.kind === 'unavailable' && g.notice !== '', `${status} native rate carries a clear reason`);
}
const failed = native(null, 'failed', 'ipc timeout', oneClip);
assert(failed.kind === 'unavailable' && /ipc timeout/.test(failed.notice), 'failed read surfaces the error and a retry path');

// 7. Demo mode: explicit, coherent model-based fallback only there (no 29.97 literal).
const demoClips = [clip(0, 1000000000)]; // mock append duration is not any frame grid
const demo = resolveManualGrid({ mode: 'demo', sequenceRate: null, sequenceRateStatus: 'none', sequenceRateError: null, clips: demoClips });
assert(demo.kind === 'demo' && demo.grid === 1000000000n, 'demo uses its own model grid, coherent with the mock clip');
assert(demo.grid !== F2997 && demo.grid !== null, 'demo no longer falls back to the old hardcoded 29.97 literal');
const demoEmpty = resolveManualGrid({ mode: 'demo', sequenceRate: null, sequenceRateStatus: 'none', sequenceRateError: null, clips: [] });
assert(demoEmpty.kind === 'unavailable' && demoEmpty.grid === null && /add clips/i.test(demoEmpty.notice), 'empty demo gates with a demo-honest reason, not a native rate notice');

// 8. Reopening a project updates the authoritative grid (the getter path, not stale clips).
const reopened = [clip(0, Number(1000n * F2997))]; // clips carry no 48/1 hint
assert(native(null, 'loading', null, reopened).kind === 'unavailable', 'before the reopen rate read the grid is gated, not guessed');
const afterRead = native('48/1', 'known', null, reopened);
assert(afterRead.grid === F48, 'after the reopen read the grid follows the authoritative 48/1 rate, not the clip gcd');

// 9. Mouse snapping: with the true grid a click inside a clip reaches a mid-clip
// frame (split precondition satisfiable); the old coarse grid could not.
const clipLen = Number(1001n * F48);
const midClickFlicks = 7357350000n; // ~half of the 1001-frame clip
const snappedTrue = snapToFlicks(midClickFlicks, F48);
assert(snappedTrue > 0n && snappedTrue < BigInt(clipLen), 'snapping at 48/1 places the playhead strictly inside the single clip (split reachable)');
const snappedCoarse = snapToFlicks(midClickFlicks, coarseSingle);
assert(snappedCoarse === 0n || snappedCoarse >= BigInt(clipLen), 'old coarse grid could not place the playhead inside the clip (split unreachable)');

// 10. Timecode readout: the coarse grid showed one second for a 20.85s clip.
assert(formatSeqTime(clipLen, 705600000, Number(coarseSingle)) === '00:00:01:00', 'old coarse grid mislabelled the clip end as 00:00:01:00');
assert(formatSeqTime(clipLen, 705600000, Number(F48)) === '00:00:20:41', 'authoritative 48/1 grid labels the clip end as 00:00:20:41 (1001 frames)');

console.log('timelineGrid.test.ts passed');
