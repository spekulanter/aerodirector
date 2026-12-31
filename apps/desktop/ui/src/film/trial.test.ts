import test from 'node:test';
import assert from 'node:assert/strict';
import { Clock } from '../player/clock.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { applyRecipe } from './effects.ts';
import { filmFrames } from './model.ts';
import type { Clip, Film, Shot, Video } from './model.ts';
import { canLand, landingAt, landingHere, lookAtClip, lookAtShot, lookAtSound, lookAtVideo } from './trial.ts';

const rate = { num: 30, den: 1 };
const videos: Video[] = (['footage', 'intro', 'outro'] as const).map((role, i) => ({
  id: i + 1, name: role, role, rate: { num: 60, den: 1 }, frames: 1200, width: 3840, height: 2160, url: null, filmed: null,
}));
const video = (id: number) => videos.find((v) => v.id === id);
const clip = (id: string, of: number, frames: number): Clip => ({
  id, video: of, shot: null, from: 0, frames, percent: 100, ramp: 'none', motion: 'none', effect: 'none', effectPart: null, transition: 'none', transitionFrames: 0,
  look: 'none', adjust: NO_ADJUST, protected: false,
});
const film: Film = {
  name: 'x', rate,
  clips: [clip('c1', 2, 60), clip('c2', 1, 90), clip('c3', 1, 90), clip('c4', 3, 60)],
  titles: [], music: null, sounds: [], graphics: [],
  style: { look: 'warm', strength: 100, adjust: NO_ADJUST, grain: 10, vignette: 20, bars: 'none', fadeIn: 15, fadeOut: 30 } as Film['style'],
};
const shot: Shot = { id: 'S001', video: 1, from: 200, frames: 600, move: 'still', quality: 90, problems: [], rating: 0, role: null, subject: '', pictures: [] };

test('a new clip never lies before the opening or after the closing', () => {
  assert.deepEqual([-50, 10, 80, 180, 290, 9000].map((frame) => landingAt(film, video, frame).gap), [1, 1, 1, 2, 3, 3]);
  // Without a mouse it goes behind the clip the player shows.
  assert.equal(landingHere(film, video, 70).gap, 2);
  assert.equal(landingHere(film, video, 0).gap, 1);
  assert.equal(landingHere({ ...film, clips: [] }, video, 0).gap, 0);
});

test('a landing knows the clip and the nearest cut, and stays inside the film', () => {
  assert.deepEqual(landingAt(film, video, 170), { frame: 170, gap: 2, clip: 'c3', cut: 'c3' });
  assert.equal(landingAt(film, video, 5000).frame, filmFrames(film) - 1);
  const empty = { ...film, clips: [] };
  const there = landingAt(empty, video, 40);
  assert.deepEqual(there, { frame: 0, gap: 0, clip: null, cut: null });
  assert.equal(canLand(empty, { lands: 'gap' }, there), true);
  assert.equal(canLand(empty, { lands: 'music' }, there), true);
  assert.equal(canLand(empty, { lands: 'time' }, there), false);
  assert.equal(canLand(film, { lands: 'clip', onto: () => [] }, landingAt(film, video, 10)), false);
});

test('a shot is shown whole and as it was filmed', () => {
  const { film: shown } = lookAtShot(film, shot, videos[0]!);
  assert.equal(shown.clips.length, 1);
  assert.equal(shown.clips[0]!.from, 200);
  // 600 pictures at 60 are ten seconds.
  assert.equal(filmFrames(shown), 300);
  assert.equal(shown.style.look, 'none');
  assert.equal(shown.style.fadeIn, 0);
  assert.equal(film.clips.length, 4);
});

test('an opening is shown without being in the film, a sound lasts as long as its file', () => {
  const look = lookAtVideo(film, 'nalet', 'intro', 'intros/nalet.mp4', 6.5);
  assert.equal(filmFrames(look.film), 195);
  assert.equal(look.film.clips[0]!.video, look.video!.id);
  assert.equal(video(look.video!.id), undefined);
  const heard = lookAtSound(film, { url: 'a.mp3', milliseconds: 90_000, wave: [1, 2] }, 30_000);
  assert.deepEqual([heard.to, heard.start, heard.film.clips.length], [2700, 900, 0]);
  assert.equal(lookAtSound(film, { url: null, milliseconds: 900, wave: [] }, -500).start, 0);
});

test('a changed clip is shown from a moment before its transition', () => {
  const changed = applyRecipe(film, ['c3'], { transition: 'dissolve' }, video);
  const look = lookAtClip(changed, 'c3', true)!;
  assert.equal(look.from, 150 - 24);
  assert.ok(look.to! > 150 + changed.clips[2]!.transitionFrames && look.to! <= 240);
  // Its colours are seen without the clip before.
  assert.equal(lookAtClip(changed, 'c3')!.from, 150 + changed.clips[2]!.transitionFrames);
  assert.equal(lookAtClip(film, 'c2')!.from, 60);
  assert.equal(lookAtClip(film, 'nobody'), null);
});

test('the clock of a part stays in it and begins there again', () => {
  const clock = new Clock(150, 126);
  clock.setFilm(rate, 200);
  clock.seek(0);
  assert.equal(clock.frame, 126);
  clock.seek(500);
  assert.equal(clock.frame, 199);
});
