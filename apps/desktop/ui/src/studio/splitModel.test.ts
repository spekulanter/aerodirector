// Narrow behavior check for canSplitAtPlayhead enablement logic.
// Run: node --experimental-strip-types apps/desktop/ui/src/studio/splitModel.test.ts
import { canSplitAtPlayhead } from './splitModel.ts';
import type { TimelineClip } from '../bindings';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const exact = { ticks: '0', time_base: { num: 1, den: 24 } } as unknown as TimelineClip['source_in'];
function clip(id: string, start: number, dur: number): TimelineClip {
  return {
    clip_id: id,
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration: dur,
    source_in: exact,
    source_out: exact,
    protected: false,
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
const clips = [clip(A, 100, 50), clip(B, 200, 30)];

// No selection → disabled.
const none = canSplitAtPlayhead(clips, null, 120);
assert(!none.enabled && /Select a clip/.test(none.reason), 'no selection disabled');

// Stale selection → disabled.
const stale = canSplitAtPlayhead(clips, 'clp_00000000000000ff', 120);
assert(!stale.enabled && /Select a clip/.test(stale.reason), 'stale selection disabled');

// Playhead before clip → disabled.
const before = canSplitAtPlayhead(clips, A, 50);
assert(!before.enabled && /outside/.test(before.reason), 'playhead before clip disabled');

// Playhead at clip start (boundary) → disabled.
const atStart = canSplitAtPlayhead(clips, A, 100);
assert(!atStart.enabled && /outside/.test(atStart.reason), 'playhead at start boundary disabled');

// Playhead at clip end (boundary) → disabled.
const atEnd = canSplitAtPlayhead(clips, A, 150);
assert(!atEnd.enabled && /outside/.test(atEnd.reason), 'playhead at end boundary disabled');

// Playhead inside clip → enabled with correct clipId.
const inside = canSplitAtPlayhead(clips, A, 120);
assert(inside.enabled && inside.clipId === A, 'playhead inside clip enabled');

// Playhead inside second clip → enabled for that clip.
const insideB = canSplitAtPlayhead(clips, B, 215);
assert(insideB.enabled && insideB.clipId === B, 'playhead inside second clip enabled');

// Playhead between clips → disabled for selected clip.
const between = canSplitAtPlayhead(clips, A, 175);
assert(!between.enabled && /outside/.test(between.reason), 'playhead between clips disabled');

console.log('splitModel.test.ts: all 8 checks passed');
