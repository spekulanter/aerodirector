import test from 'node:test';
import assert from 'node:assert/strict';
import * as edit from './edit.ts';
import { clipAt, filmFrames, placed, sourceFrame, speedAt } from './model.ts';
import type { Film, Shot, Video } from './model.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { framesOf } from './fromEngine.ts';

const rate = { num: 30_000, den: 1001 };
const video: Video = { id: 1, name: 'a.mp4', rate, frames: 600, width: 1280, height: 720, url: null };
const shot = (id: string, from: number, frames: number): Shot => ({
  id,
  video: 1,
  from,
  frames,
  move: 'still',
  quality: 90,
  problems: [],
  rating: 0,
  role: null,
  subject: '',
  pictures: [],
});

function film(): Film {
  const empty: Film = {
    name: 'x',
    rate,
    template: null,
    clips: [],
    titles: [],
    music: null,
    style: {
      look: 'none',
      strength: 100,
      adjust: NO_ADJUST,
      grain: 0,
      vignette: 0,
      bars: 'none',
      fadeIn: 0,
      fadeOut: 0,
    },
  };
  let made = empty;
  for (const from of [0, 200, 400]) {
    made = edit.insert(made, edit.clipOf(made, shot(`S1-${from}`, from, 180), video, 90), 99);
  }
  return edit.change(made, 'c2', { transition: 'fade', transitionFrames: 20 });
}

test('clips follow each other without gaps', () => {
  const f = film();
  assert.deepEqual(
    placed(f).map((p) => [p.clip.id, p.at]),
    [
      ['c1', 0],
      ['c2', 90],
      ['c3', 180],
    ],
  );
  assert.equal(filmFrames(f), 270);
  assert.equal(clipAt(f, 179)?.clip.id, 'c2');
  assert.equal(f.clips[0]!.from, 45, 'the middle of the shot');
});

test('trimming stays inside the video and moves the start with its picture', () => {
  const f = film();
  const later = edit.trim(f, 'c1', 'start', 30, video);
  assert.equal(later.clips[0]!.from, 75);
  assert.equal(later.clips[0]!.frames, 60);
  assert.equal(edit.trim(f, 'c1', 'start', -500, video).clips[0]!.from, 0);
  assert.equal(edit.trim(f, 'c1', 'start', 500, video).clips[0]!.frames, edit.SHORTEST);
  assert.equal(edit.trim(f, 'c3', 'end', 9000, video).clips[2]!.frames, 600 - 445);
  // A transition gives way when its clip gets short.
  assert.equal(edit.trim(f, 'c2', 'end', -70, video).clips[1]!.transitionFrames, 10);
});

test('a cut shows the same pictures as before', () => {
  const f = film();
  const cut = edit.split(f, 120, () => video)!;
  assert.deepEqual(
    cut.clips.map((c) => [c.id, c.from, c.frames]),
    [
      ['c1', 45, 90],
      ['c2', 245, 30],
      ['c4', 275, 60],
      ['c3', 445, 90],
    ],
  );
  assert.equal(edit.split(f, 92, () => video), null, 'too near the edge');
});

test('the first clip never starts with a transition', () => {
  const f = film();
  assert.equal(edit.move(f, 'c2', 0).clips[0]!.transitionFrames, 0);
  assert.equal(edit.remove(f, ['c1']).clips[0]!.transitionFrames, 0);
});

test('speed changes the length and not the part of the video', () => {
  const fast = edit.setSpeed(film(), 'c1', 200, video);
  assert.equal(fast.clips[0]!.frames, 45);
  assert.equal(Math.round(sourceFrame(fast.clips[0]!, 45, rate, rate)), 135);
  assert.equal(edit.slowest(film(), video), 100);
  assert.equal(edit.slowest(film(), { ...video, rate: { num: 60_000, den: 1001 } }), 50);
});

test('a ramp keeps the ends and the average', () => {
  const clip = { ...film().clips[0]!, ramp: 'speed_up' as const };
  assert.equal(sourceFrame(clip, 0, rate, rate), 45);
  assert.equal(sourceFrame(clip, 90, rate, rate), 135);
  assert.ok(sourceFrame(clip, 45, rate, rate) < 90);
  assert.equal(speedAt(clip, 0), 0.5);
  assert.equal(speedAt(clip, 90), 1.5);
});

test('replacing keeps the length when the new shot has enough', () => {
  const f = edit.replace(film(), 'c1', shot('S1-9', 100, 300), video);
  assert.equal(f.clips[0]!.frames, 90);
  assert.equal(f.clips[0]!.shot, 'S1-9');
  assert.equal(edit.replace(film(), 'c1', shot('S1-9', 100, 40), video).clips[0]!.frames, 40);
});

test('engine lengths become whole frames', () => {
  assert.equal(framesOf(4_520_355_840, rate), 192);
  assert.equal(framesOf(0, rate), 0);
});
