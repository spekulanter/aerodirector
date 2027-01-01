import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_ADJUST } from '../player/grade.ts';
import { heroAt, matchCuts, offBeat } from './match.ts';
import { filmFrames, placed } from './model.ts';
import type { Clip, Film, Shot, Track, Video } from './model.ts';
import { PLAIN } from './sounds.ts';

const rate = { num: 30, den: 1 };
const videos: Video[] = [1, 2, 3].map((id) => ({
  id, name: `${id}.mp4`, role: id === 2 ? 'intro' : 'footage', rate, frames: id === 3 ? 90 : 900, width: 1920, height: 1080, url: null, filmed: null,
}));
const video = (id: number) => videos.find((v) => v.id === id);
const clip = (id: string, frames: number, values: Partial<Clip> = {}): Clip => ({
  id, video: 1, shot: null, from: 200, frames, percent: 100, ramp: 'none', motion: 'none', effect: 'none', effectPart: null,
  transition: 'none', transitionFrames: 0, look: 'none', adjust: NO_ADJUST, protected: false, ...values,
});
const film = (clips: Clip[]): Film => ({
  name: 'Skúška', rate, clips, titles: [], graphics: [], sounds: [],
  music: { file: 'a.wav', start: 0, volume: 0, shape: PLAIN },
  style: { look: 'none', strength: 100, adjust: NO_ADJUST, grain: 0, vignette: 0, bars: 'none', fadeIn: 0, fadeOut: 0 },
});
/** A beat every half a second, which is 15 frames. */
const track: Track = {
  file: 'a.wav', url: null, bpm: 120, milliseconds: 60_000, beats: Array.from({ length: 120 }, (_, i) => i * 500), firstBar: 0, peak: 9000, wave: [], origin: 'this_film', came: 0,
};
const cuts = (f: Film) => placed(f).slice(1).map((p) => p.at);

test('cuts move onto the nearest beats and the film stays as long', () => {
  const before = film([clip('c1', 64), clip('c2', 50), clip('c3', 61), clip('c4', 80)]);
  assert.deepEqual(cuts(before), [64, 114, 175]);
  const { film: after, moved, onBeat, cuts: all } = matchCuts(before, [track], video);
  // 64 goes to the bar at 60, 114 to the bar at 120, 175 to the bar at 180.
  assert.deepEqual(cuts(after), [60, 120, 180]);
  assert.deepEqual([moved, onBeat, all], [3, 3, 3]);
  assert.equal(filmFrames(after), filmFrames(before));
  // The same pictures follow the cut, only sooner or later.
  assert.equal(after.clips[1]!.from, 196);
  // Once more there is nothing to do.
  assert.equal(matchCuts(after, [track], video).moved, 0);
});

test('the person\'s own clips are left alone until they say otherwise', () => {
  const own = film([clip('c1', 64), clip('c2', 50, { protected: true }), clip('c3', 61), clip('c4', 80)]);
  const some = matchCuts(own, [track], video);
  assert.deepEqual(cuts(some.film), [64, 114, 180]);
  assert.deepEqual([some.moved, some.own], [1, 2]);
  assert.deepEqual(cuts(matchCuts(own, [track], video, true).film), [60, 120, 180]);
});

test('a shot without more pictures shows others, or its cut stays', () => {
  // The first clip ends with its video and has to start sooner.
  const ends = matchCuts(film([clip('c1', 57, { video: 3, from: 33 }), clip('c2', 90)]), [track], video).film;
  assert.deepEqual([ends.clips[0]!.from, ends.clips[0]!.frames], [30, 60]);
  // The second one starts with its video and ends later.
  const starts = matchCuts(film([clip('c1', 63), clip('c2', 60, { video: 3, from: 0 })]), [track], video).film;
  assert.deepEqual([starts.clips[1]!.from, starts.clips[1]!.frames], [0, 63]);
  // The whole video is in the film already.
  const whole = film([clip('c1', 63), clip('c2', 90, { video: 3, from: 0 })]);
  assert.deepEqual(matchCuts(whole, [track], video).film, whole);
});

test('an opening keeps its end, and without music nothing moves', () => {
  const opened = film([clip('c0', 47, { video: 2, from: 0 }), clip('c1', 64), clip('c2', 50)]);
  const after = matchCuts(opened, [track], video).film;
  assert.deepEqual(cuts(after), [47, 107]);
  assert.equal(matchCuts({ ...opened, music: null }, [track], video).moved, 0);
  const shot = (id: string | null) => (id === 'S2' ? ({ id, role: 'hero' } as Shot) : undefined);
  const withHero = { ...opened, clips: opened.clips.map((c) => (c.id === 'c2' ? { ...c, shot: 'S2' } : c)) };
  assert.equal(Math.round(heroAt(withHero, video, shot)!), 2133);
  assert.equal(heroAt(opened, video, shot), undefined);
});

test('cuts beside the beats are noticed only when the music was fitted', () => {
  const before = film([clip('c1', 60), clip('c2', 60), clip('c3', 60)]);
  const longer = film([clip('c1', 60), clip('c4', 64), clip('c2', 60), clip('c3', 60)]);
  // Without a join nothing was fitted.
  assert.equal(offBeat(before, longer, [track], video), false);
  const join = { at: 4000, file: 'a.wav', start: 2000, blend: 70, joined: true };
  const fitted = { ...longer, music: { ...longer.music!, shape: { ...PLAIN, parts: [join] } } };
  assert.equal(offBeat(before, fitted, [track], video), true);
  // Cuts that never stood on beats do not have to.
  assert.equal(offBeat(film([clip('c1', 52), clip('c2', 67), clip('c3', 60)]), fitted, [track], video), false);
  assert.equal(offBeat(fitted, fitted, [track], video), false);
});
