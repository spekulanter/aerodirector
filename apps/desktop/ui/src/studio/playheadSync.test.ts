// Focused checks for the shared playhead and the sequence/video clock mapping.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/playheadSync.test.ts
import { currentPlayhead, publishPlayhead, sequenceToVideo, subscribePlayhead, videoToSequence } from './playheadSync.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const F = 100; // flicks per frame, small numbers for readability
const clip = (startFrame: number, frames: number, t = 0) => ({
  sequence_start: startFrame * F,
  duration: frames * F,
  transition_in_frames: t,
});

// Identity without transitions.
{
  const clips = [clip(0, 30), clip(30, 30)];
  assert(sequenceToVideo(45 * F, clips, F) === 45 * F, 'seq to video without transitions');
  assert(videoToSequence(45 * F, clips, F) === 45 * F, 'video to seq without transitions');
}

// A transition shortens the video by its length once the second clip has started.
{
  const clips = [clip(0, 30), clip(30, 30, 10)];
  assert(sequenceToVideo(29 * F, clips, F) === 29 * F, 'before the boundary');
  assert(sequenceToVideo(30 * F, clips, F) === 20 * F, 'first frame of clip 2');
  assert(sequenceToVideo(40 * F, clips, F) === 30 * F, 'inside clip 2');
}

// Frames outside a blend round-trip through both clocks; inside a blend the
// playhead stays on the earlier clip.
{
  const clips = [clip(0, 30), clip(30, 30, 10), clip(60, 30), clip(90, 30, 6)];
  assert(videoToSequence(25 * F, clips, F) === 25 * F, 'inside the blend stays on the earlier clip');
  for (const frame of [0, 5, 29, 40, 44, 59, 60, 75, 89, 100, 119]) {
    const v = sequenceToVideo(frame * F, clips, F);
    assert(videoToSequence(v, clips, F) === frame * F, `round trip frame ${frame}`);
  }
}

// A transition is limited to the shorter neighbouring clip.
{
  const clips = [clip(0, 30), clip(30, 5, 20)];
  assert(sequenceToVideo(30 * F, clips, F) === 25 * F, 'transition limited to the short clip');
}

// Publishing tells subscribers who moved the playhead and remembers the value.
{
  const seen: Array<[number, string]> = [];
  const off = subscribePlayhead((f, s) => seen.push([f, s]));
  publishPlayhead(1234, 'timeline');
  assert(seen.length === 1 && seen[0][0] === 1234 && seen[0][1] === 'timeline', 'subscriber called');
  assert(currentPlayhead() === 1234, 'last value remembered');
  off();
  publishPlayhead(5, 'player');
  assert(seen.length === 1, 'unsubscribed');
}

console.log('playheadSync: ok');
