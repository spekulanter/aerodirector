import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { applyRecipe, joinRange, nearestCut, RECIPES } from './effects.ts';
import { filmFrames, placed } from './model.ts';
import type { Clip, Film, Video } from './model.ts';
import { NO_ADJUST } from '../player/grade.ts';

const rate = { num: 30, den: 1 };
const sampleVideos: Video[] = [1, 2, 3, 4].map((id) => ({ id, name: `${id}.mp4`, rate, frames: 900, width: 3840, height: 2160, url: null, filmed: null }));
const sampleFilm: Film = {
  name: 'Skúška',
  rate,
  clips: sampleVideos.map(({ id }): Clip => ({
    id: `c${id}`, video: id, shot: null, from: 60, frames: 90 + id * 15, percent: 100, ramp: 'none', motion: 'none', effect: 'none', effectPart: null,
    transition: 'none', transitionFrames: 0, look: 'none', adjust: NO_ADJUST, protected: false,
  })),
  titles: [],
  music: null,
  sounds: [], graphics: [],
  style: { look: 'none', strength: 100, adjust: NO_ADJUST, grain: 0, vignette: 0, bars: 'none', fadeIn: 0, fadeOut: 0 },
};

const video = (id: number) => sampleVideos.find((v) => v.id === id);

test('a recipe sets everything it promises and stays inside the clip', () => {
  const second = sampleFilm.clips[1]!;
  const film = applyRecipe(sampleFilm, [second.id], RECIPES.through, video);
  const clip = film.clips[1]!;
  assert.equal(clip.transition, 'zoom_through');
  assert.equal(clip.motion, 'push_in');
  assert.equal(clip.percent, 150);
  assert.equal(clip.ramp, 'speed_up');
  assert.ok(clip.transitionFrames > 0 && clip.transitionFrames <= clip.frames / 2);
  assert.ok(clip.frames < second.frames, 'faster means shorter');
  assert.deepEqual(film.clips[0], sampleFilm.clips[0]);
});

test('using a recipe twice changes nothing more', () => {
  const ids = sampleFilm.clips.map((c) => c.id);
  // A shot that jumps ahead can jump once more.
  for (const recipe of Object.values(RECIPES).filter((r) => !r.jumps)) {
    const once = applyRecipe(sampleFilm, ids, recipe, video);
    assert.deepEqual(applyRecipe(once, ids, recipe, video), once);
  }
});

test('black comes at the end of a clip, right before the next cut', () => {
  const id = sampleFilm.clips[1]!.id;
  const film = applyRecipe(sampleFilm, [id], { effect: 'blackout' }, video);
  const clip = film.clips[1]!;
  const { from, frames } = clip.effectPart!;
  assert.equal(from + frames, clip.frames);
  assert.ok(frames >= 15 && frames <= 40, `${frames}`);
  // Longer parts of it are the person's.
  const all = applyRecipe({ ...film, clips: film.clips.map((c) => ({ ...c, frames: 12, transitionFrames: 0 })) }, [id], { effect: 'blackout' }, video);
  assert.equal(all.clips[1]!.effectPart, null);
});

test('the first clip has nothing to come from', () => {
  const film = applyRecipe(sampleFilm, sampleFilm.clips.map((c) => c.id), RECIPES.flash, video);
  assert.equal(film.clips[0]!.transition, 'none');
  assert.equal(film.clips[0]!.transitionFrames, 0);
  assert.equal(film.clips[0]!.motion, 'push_in');
  assert.ok(film.clips.slice(1).every((c) => c.transition === 'fade_white'));
});

test('a hard cut takes the transition away', () => {
  const ids = sampleFilm.clips.map((c) => c.id);
  const film = applyRecipe(sampleFilm, ids, { transition: 'none' }, video);
  assert.ok(film.clips.every((c) => c.transitionFrames === 0));
});

test('the nearest cut is found from both sides', () => {
  const [, second, third] = placed(sampleFilm);
  assert.equal(nearestCut(sampleFilm, 0), second!.clip.id);
  assert.equal(nearestCut(sampleFilm, third!.at - 1), third!.clip.id);
  assert.equal(nearestCut(sampleFilm, filmFrames(sampleFilm)), sampleFilm.clips.at(-1)!.id);
  assert.equal(nearestCut({ ...sampleFilm, clips: sampleFilm.clips.slice(0, 1) }, 0), null);
});

test('a transition takes at most half of the shorter clip, a flight through the lens keeps its length', () => {
  const [first, second] = sampleFilm.clips as [Clip, Clip];
  assert.equal(joinRange(sampleFilm, first.id, video), null, 'nothing comes before the first clip');
  assert.deepEqual(joinRange(sampleFilm, second.id, video), { min: 4, max: Math.floor(first.frames / 2) });
  const through: Film = { ...sampleFilm, clips: [first, { ...second, transition: 'lens', transitionFrames: 42 }] };
  assert.ok(joinRange(through, second.id, video), 'between two shots it is like any other');
  const opening = (id: number) => (id === first.video ? { ...video(id)!, role: 'intro' as const } : video(id));
  assert.equal(joinRange(through, second.id, opening), null);
});
