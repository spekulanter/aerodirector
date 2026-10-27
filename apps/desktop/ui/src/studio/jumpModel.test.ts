// Focused checks for the jump-to-boundary target computation.
// Self-asserting script, same convention as trimModel.test.ts.
// Run: node --experimental-strip-types src/studio/jumpModel.test.ts
import { jumpTarget } from './jumpModel.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const exact = { ticks: '0', time_base: { num: 1, den: 24 } } as unknown as TimelineClip['source_in'];
function clip(start: number, duration: number): TimelineClip {
  return {
    clip_id: 'clp_0000000000000001',
    media_id: 'med_0000000000000001',
    sequence_start: start,
    duration,
    source_in: exact,
    source_out: exact,
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  };
}

// ─── null clip → null target ─────────────────────────────────────────

assert(jumpTarget('in', null) === null, 'I with no clip returns null');
assert(jumpTarget('out', null) === null, 'O with no clip returns null');

// ─── clip at origin ──────────────────────────────────────────────────

const atOrigin = clip(0, 1000);
assert(jumpTarget('in', atOrigin) === 0, 'I at origin → sequence_start (0)');
assert(jumpTarget('out', atOrigin) === 1000, 'O at origin → sequence_start + duration (1000)');

// ─── clip at non-zero start ──────────────────────────────────────────

const offset = clip(5000, 2000);
assert(jumpTarget('in', offset) === 5000, 'I at offset → sequence_start (5000)');
assert(jumpTarget('out', offset) === 7000, 'O at offset → sequence_start + duration (7000)');

// ─── zero-duration clip ──────────────────────────────────────────────

const still = clip(300, 0);
assert(jumpTarget('in', still) === 300, 'I on zero-duration → start');
assert(jumpTarget('out', still) === 300, 'O on zero-duration → start (same as end)');

// ─── large flicks values ─────────────────────────────────────────────

const FRAME = 23_520_000; // 1 frame at 30fps
const long = clip(FRAME * 100, FRAME * 600);
assert(jumpTarget('in', long) === FRAME * 100, 'I large → exact start');
assert(jumpTarget('out', long) === FRAME * 700, 'O large → exact end (start + 600 frames)');
