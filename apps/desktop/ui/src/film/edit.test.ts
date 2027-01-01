import test from 'node:test';
import assert from 'node:assert/strict';
import * as edit from './edit.ts';
import { bodyOf, clipAt, edgesOf, filmFrames, musicSpan, placed, sourceFrame, speedAt } from './model.ts';
import type { Film, Shot, Track, Video } from './model.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { framesOf } from './fromEngine.ts';

const rate = { num: 30_000, den: 1001 };
const video: Video = { id: 1, name: 'a.mp4', role: 'footage', rate, frames: 600, width: 1280, height: 720, url: null, filmed: null };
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
    clips: [],
    titles: [],
    music: null,
    sounds: [], graphics: [],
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

test('a shot jumps ahead in its own video and stays as long as it was', () => {
  const clips = (f: Film) => f.clips.map((c) => [c.id, c.from, c.frames]);
  const jumped = edit.jumpCut(film(), 'c1', video);
  // Three seconds: in the middle and at three quarters, each time 75 pictures on.
  assert.deepEqual(clips(jumped).slice(0, 4), [['c1', 45, 45], ['c4', 165, 23], ['c5', 263, 22], ['c2', 245, 90]]);
  assert.equal(filmFrames(jumped), filmFrames(film()));
  // On the beats of the music when there are any near.
  const beats = [0, 15, 30, 42, 57, 71];
  assert.deepEqual(clips(edit.jumpCut(film(), 'c1', video, beats)).slice(0, 3).map((c) => c[2]), [42, 29, 19]);
  // The last clip has too little video behind it, so it starts sooner.
  const last = edit.jumpCut(film(), 'c3', video);
  const end = last.clips.at(-1)!;
  assert.ok(end.from + end.frames <= video.frames && last.clips[2]!.from < 445);
  // Nothing to jump over.
  const short = { ...video, frames: 100 };
  const whole = { ...film(), clips: film().clips.slice(0, 1).map((c) => ({ ...c, from: 0 })) };
  assert.deepEqual(edit.jumpCut(whole, 'c1', short), whole);
});

test('an effect lasts for a part of a clip and stays on its pictures', () => {
  const dreamy = edit.change(film(), 'c1', { effect: 'dream' });
  const at = (f: Film, id = 'c1') => f.clips.find((c) => c.id === id)!;
  const part = edit.stretchEffect(dreamy, 'c1', 30, 60);
  assert.deepEqual(at(part).effectPart, { from: 30, frames: 30 });
  assert.equal(at(edit.stretchEffect(part, 'c1', 0, 90)).effectPart, null, 'all of the clip');
  assert.deepEqual(at(edit.stretchEffect(part, 'c1', 85, 86)).effectPart, { from: 82, frames: 8 }, 'long enough to be seen');
  // Another start of the clip: the same pictures have it.
  assert.deepEqual(at(edit.trim(part, 'c1', 'start', 10, video)).effectPart, { from: 20, frames: 30 });
  assert.deepEqual(at(edit.trim(part, 'c1', 'end', -45, video)).effectPart, { from: 30, frames: 15 });
  const gone = at(edit.trim(part, 'c1', 'end', -62, video));
  assert.deepEqual([gone.effect, gone.effectPart], ['none', null]);
  // One that reaches the end goes on reaching it.
  const last = edit.stretchEffect(dreamy, 'c1', 50, 90);
  assert.deepEqual(at(edit.trim(last, 'c1', 'end', 20, video)).effectPart, { from: 50, frames: 60 });
  // Twice as fast, half as long.
  assert.deepEqual(at(edit.setSpeed(part, 'c1', 200, video)).effectPart, { from: 15, frames: 15 });
  // Both halves of a divided clip have their share.
  const halves = edit.split(part, 45, () => video)!;
  assert.deepEqual(at(halves).effectPart, { from: 30, frames: 15 });
  assert.deepEqual(halves.clips[1]!.effectPart, { from: 0, frames: 15 });
  const apart = edit.split(part, 70, () => video)!;
  assert.deepEqual([at(apart).effect, apart.clips[1]!.effect], ['dream', 'none']);
  assert.equal(at(edit.change(part, 'c1', { effect: 'none' })).effectPart, null);
});

test('the first clip never starts with a transition', () => {
  const f = film();
  assert.equal(edit.move(f, ['c2'], 0).clips[0]!.transitionFrames, 0);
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

test('music made for a film begins with it, other music where its high point fits', () => {
  const every = (gap: number, n: number) => Array.from({ length: n }, (_, i) => i * gap);
  const made = { milliseconds: 33_000, peak: 20_500, beats: every(750, 44), firstBar: 0 } as unknown as Track;
  assert.equal(edit.startIn(made, 31_000, 20_487), 0);
  // Its high point was heard somewhere else, which is no reason to cut off its beginning.
  assert.equal(edit.startIn({ ...made, peak: 10_600 }, 31_000, 20_487), 0);
  // A song has more to choose from, and begins with a bar.
  const song = { ...made, milliseconds: 200_000, peak: 90_000, beats: every(500, 400) };
  const start = edit.startIn(song, 31_000, 20_000);
  assert.equal(start, 70_000);
  assert.equal(start % 2000, 0);
});

test('music lies between a ready-made opening and closing', () => {
  const f = film();
  const videos: Video[] = [video, { ...video, id: 2, name: 'svetlo', role: 'intro' }, { ...video, id: 3, name: 'odlet', role: 'outro' }];
  const find = (id: number) => videos.find((v) => v.id === id);
  assert.deepEqual(musicSpan(f, find), { from: 0, to: 270 });
  const [clip] = f.clips;
  const around: Film = {
    ...f,
    clips: [{ ...clip!, id: 'c8', video: 2, frames: 50 }, ...f.clips, { ...clip!, id: 'c9', video: 3, frames: 40 }],
  };
  assert.deepEqual(musicSpan(around, find), { from: 50, to: 320 });
  // A change of the whole film leaves both alone.
  assert.deepEqual(bodyOf(around, find), f.clips);
  // In the middle of the film it is a clip like any other.
  assert.deepEqual(edgesOf(edit.move(around, ['c8'], 3), find).intro, []);
  const only = { ...f, clips: around.clips.slice(0, 1) };
  assert.deepEqual(musicSpan(only, find), { from: 50, to: 50 });
});

test('a title the person moves is theirs, one that is pushed along is not', () => {
  const made = edit.addTitle(film(), 10, 'bold')!;
  assert.equal(made.film.titles[0]!.protected, true);
  const generated: Film = { ...made.film, titles: [{ ...made.film.titles[0]!, protected: false }] };
  assert.equal(edit.changeTitle(generated, made.id, { at: 40 }).titles[0]!.protected, true);
});

test('a track starts on a bar that brings its high point into the film', () => {
  const beats = Array.from({ length: 100 }, (_, i) => 100 + i * 500);
  const track: Track = { file: 'a.mp3', url: null, filmed: null, bpm: 120, milliseconds: 50_000, beats, firstBar: 0, peak: 27_000, wave: [] };
  const start = edit.startIn(track, 12_000);
  assert.equal((start - 100) % 2000, 0);
  assert.ok(start < 27_000 && start + 12_000 > 27_000, String(start));
  // The track is only a little longer than the film.
  assert.ok(edit.startIn(track, 48_500) <= 1500);
  assert.equal(edit.startIn({ ...track, beats: [], peak: 0 }, 60_000), 0);
  // A track may come before there is a film.
  assert.equal(edit.startIn(track, 0), 0);
});
