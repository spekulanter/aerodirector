import assert from 'node:assert/strict';
import test from 'node:test';
import { wholeFrames } from './fromEngine.ts';

const ntsc = { num: 30000, den: 1001 };
const video = (ticks: number, frame_count: number) => ({
  frame_rate: ntsc,
  frame_count,
  duration: { ticks: String(ticks), time_base: { num: 1, den: 30000 } },
});

test('a video whose written length ends before its last frame gives that frame up', () => {
  assert.equal(wholeFrames(video(407 * 1001, 407)), 407);
  // Seven ticks too short, as one drone writes it.
  assert.equal(wholeFrames(video(407 * 1001 - 7, 407)), 406);
  // A little longer than its frames changes nothing.
  assert.equal(wholeFrames(video(407 * 1001 + 500, 407)), 407);
});
