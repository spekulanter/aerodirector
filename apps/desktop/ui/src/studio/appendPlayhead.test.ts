// Focused checks for the append-playhead decision: given the current clips
// and an appended clip ID, compute where the playhead should land.
// Self-asserting script, same convention as trimModel.test.ts.
// Run: node --experimental-strip-types src/studio/appendPlayhead.test.ts
import { computeAppendPlayhead } from './appendPlayhead.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

type Clip = { clip_id: string; sequence_start: number; duration: number };

function clip(id: string, start: number, duration: number): Clip {
  return { clip_id: id, sequence_start: start, duration };
}

const A = 'clp_000000000000000a';
const B = 'clp_000000000000000b';
const C = 'clp_000000000000000c';

// 1. Returns sequence_start of the appended clip when found.
{
  const clips = [clip(A, 0, 1000), clip(B, 1000, 2000)];
  assert(computeAppendPlayhead(clips, B) === 1000, 'appended clip B → playhead 1000');
}

// 2. Returns the start of the first clip when it is the appended one.
{
  const clips = [clip(A, 0, 500)];
  assert(computeAppendPlayhead(clips, A) === 0, 'first clip A → playhead 0');
}

// 3. Returns null when the appended clip ID is not in the timeline.
{
  const clips = [clip(A, 0, 1000)];
  assert(computeAppendPlayhead(clips, C) === null, 'unknown clip C → null');
}

// 4. Returns null for an empty timeline.
{
  assert(computeAppendPlayhead([], A) === null, 'empty clips → null');
}

// 5. Returns the correct start for the last clip in a multi-clip timeline.
{
  const clips = [clip(A, 0, 1000), clip(B, 1000, 2000), clip(C, 3000, 500)];
  assert(computeAppendPlayhead(clips, C) === 3000, 'last clip C → playhead 3000');
}

// 6. Handles large flick values typical of real timelines (705600000 = 1s).
{
  const start = 705600000 * 60;
  const clips = [clip(A, 0, start), clip(B, start, 705600000 * 10)];
  assert(computeAppendPlayhead(clips, B) === start, 'large flick values → correct start');
}

// 7. Returns the start even when the appended clip has zero duration.
{
  const clips = [clip(A, 0, 1000), clip(B, 1000, 0)];
  assert(computeAppendPlayhead(clips, B) === 1000, 'zero-duration clip B → playhead 1000');
}
