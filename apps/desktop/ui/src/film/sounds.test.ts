// The numbers are the ones of `aero-render/src/soundtrack_tests.rs`: both sides
// have to agree on where a sound is heard.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_ADJUST } from '../player/grade.ts';
import { remove } from './edit.ts';
import type { Clip, Film, FilmMusic, FilmSound, SoundPlace, Track, Video } from './model.ts';
import type { AccentItem } from './sounds.ts';
import {
  addedTo, changePart,
  addAccent, addBreath, addPoint, beatFrames, cutMusic, cutMusicAt, dropPoint, followCuts, heard, isMuffled, isPlain, joinPart, levelAt, moveCut, movePoint, moveSound,
  PLAIN, placeAt, played, playIn, playingAt, putPart, setLevel, setMuffled, stretches, stretchSound,
} from './sounds.ts';

const rate = { num: 30, den: 1 };
const videos: Video[] = [1, 2].map((id) => ({
  id, name: `${id}.mp4`, role: id === 2 ? 'intro' : 'footage', rate, frames: 900, width: 1920, height: 1080, url: null, filmed: null,
}));
const video = (id: number) => videos.find((v) => v.id === id);
const clip = (id: string, values: Partial<Clip> = {}): Clip => ({
  id, video: 1, shot: null, from: 100, frames: 30, percent: 100, ramp: 'none', motion: 'none', effect: 'none', effectPart: null,
  transition: 'none', transitionFrames: 0, look: 'none', adjust: NO_ADJUST, protected: false, ...values,
});
/** Three seconds; every clip shows frames 100 to 130 of the video. */
const film = (sounds: FilmSound[] = [], clips = [clip('c1'), clip('c2'), clip('c3')]): Film => ({
  name: 'Skúška', rate, clips, titles: [], graphics: [], music: null, sounds,
  style: { look: 'none', strength: 100, adjust: NO_ADJUST, grain: 0, vignette: 0, bars: 'none', fadeIn: 0, fadeOut: 0 },
});
const sound = (place: SoundPlace, length: number, cue = 0): FilmSound => ({
  id: 's7', name: 'auto', file: 'auto.wav', whole: 10_000, start: 1000, length, cue, place,
  tenths: -30, side: 0, fadeIn: 0, fadeOut: 0, duck: 0, protected: false,
});
const moment = (frame: number): SoundPlace => ({ kind: 'moment', video: 1, frame });
const places = (f: Film) => heard(f, video).map((h) => [h.at, h.length]);
const music = (shape = PLAIN): FilmMusic => ({ file: 'a.mp3', start: 4000, volume: 0, shape });

test('a moment is heard wherever the film shows it', () => {
  assert.deepEqual(places(film([sound(moment(115), 500, 200)])), [[300, 500], [1300, 500], [2300, 500]]);
  assert.deepEqual(places(film([sound(moment(131), 500, 200)])), []);
  // A sound ends with its shot, with a little over the cut.
  assert.deepEqual(places(film([sound(moment(115), 4000, 2000)])), [[0, 1400], [750, 1650], [1750, 1250]]);
});

test('a place is filled and a time of the film stays', () => {
  const shot = (from: number, to: number): SoundPlace => ({ kind: 'shot', video: 1, from, to });
  assert.deepEqual(places(film([sound(shot(120, 125), 9000)])), [[0, 3000]]);
  assert.deepEqual(places(film([sound(shot(130, 140), 9000)])), []);
  assert.deepEqual(places(film([sound({ kind: 'film', at: 500, length: 9000 }, 9000)])), [[500, 2500]]);
  // Counted from the end of a ready-made opening, like the music.
  const opened = film([sound({ kind: 'film', at: 500, length: 1000 }, 9000)], [clip('c9', { video: 2 }), clip('c1'), clip('c2')]);
  assert.deepEqual(places(opened), [[1500, 1000]]);
});

test('ramps move the moment and it is found again where it is shown', () => {
  for (const [ramp, wanted] of [['none', 0.25], ['speed_up', 0.366], ['slow_down', 0.177], ['freeze', 0.175]] as const) {
    assert.ok(Math.abs(played(ramp, 0.25) - wanted) < 0.001, `${ramp} ${played(ramp, 0.25)}`);
  }
  for (const ramp of ['none', 'dip', 'speed_up', 'surge'] as const) {
    const f = film([], [clip('c1'), clip('c2', { from: 200, percent: 300, ramp }), clip('c3')]);
    for (const at of [1000, 1300, 1720, 1999]) {
      const place = placeAt(f, video, 'moment', at)!;
      const [one] = heard({ ...f, sounds: [sound(place, 60)] }, video);
      assert.ok(one && Math.abs((one.cue ?? 0) - at) <= 40, `${ramp} ${at} ${one?.cue}`);
    }
    assert.deepEqual(placeAt(f, video, 'shot', 1500), { kind: 'shot', video: 1, from: 200, to: 290 });
    assert.equal(placeAt(f, video, 'moment', 3000), null);
  }
});

test('a sound is moved to another moment and made longer', () => {
  const f = film([sound(moment(115), 500, 200)], [clip('c1'), clip('c2', { from: 300 })]);
  const [here] = heard(f, video);
  const moved = moveSound(f, video, here!, 1100)!;
  assert.deepEqual(moved.sounds[0]!.place, moment(318));
  assert.ok(moved.sounds[0]!.protected);
  assert.equal(stretchSound(f, here!, 300).sounds[0]!.length, 800);
  assert.equal(stretchSound(f, here!, -9000).sounds[0]!.length, 200);
  assert.equal(moveSound(f, video, here!, 90_000), null);
  assert.equal(remove(f, ['s7']).sounds.length, 0);
});

test('the level goes down and comes back', () => {
  const shape = setLevel(PLAIN, 2000, 5000, -80, 500);
  assert.deepEqual([0, 2000, 2250, 2500, 4500, 5000, 9000].map((at) => levelAt(shape, at)), [0, 0, -40, -80, -80, 0, 0]);
  // The same slider moved again changes only its own part.
  assert.deepEqual(setLevel(shape, 2000, 5000, -20, 500).volume.map((p) => p.tenths), [0, -20, -20, 0]);
  assert.ok(isPlain(setLevel(shape, 2000, 5000, 0, 500)));
  const from = setLevel(PLAIN, 20_000, null, -60, 1000);
  assert.deepEqual([19_000, 20_500, 60_000].map((at) => levelAt(from, at)), [0, -30, -60]);
});

test('points of the curve stay in order and within what can be heard', () => {
  const one = addPoint(PLAIN, 8000, -60);
  assert.deepEqual(one.volume, [{ at: 7000, tenths: 0 }, { at: 8000, tenths: -60 }]);
  assert.deepEqual(movePoint(one, 1, 100, -9999).volume[1], { at: 7010, tenths: -400 });
  assert.deepEqual(movePoint(one, 0, 99_000, 500).volume[0], { at: 7990, tenths: 60 });
  assert.deepEqual(dropPoint(one, 1).volume, []);
});

test('music is cut, replaced and joined without moving the rest', () => {
  const cut = cutMusic(music(), 1000)!;
  assert.deepEqual(playingAt(cut, 1500), { file: 'a.mp3', start: 5500 });
  assert.equal(cutMusic(cut, 1050), null);
  const other = playIn(cut, 1, 'b.mp3', 7000);
  assert.deepEqual(stretches(other, 3000).map((s) => [s.file, s.start, s.from, s.to, s.blend]), [
    ['a.mp3', 4000, 0, 1000, 0], ['b.mp3', 7000, 1000, 3000, 300],
  ]);
  // What is heard on both sides of a moved cut stays where it was.
  assert.deepEqual(playingAt(moveCut(other, 1, 1500), 2000), playingAt(other, 2000));
  assert.deepEqual(joinPart(other, 1), music());
  assert.equal(joinPart(other, 0).file, 'b.mp3');
  const put = putPart(music(), 1000, 2000, 3000, 'c.mp3', 0);
  assert.deepEqual(playingAt(put, 1500), { file: 'c.mp3', start: 500 });
  assert.deepEqual(playingAt(put, 2500), { file: 'a.mp3', start: 6500 });
  assert.deepEqual(playingAt(playIn(music(), 0, null), 500), { file: null, start: 499 });
});

test('beats come from the track that plays', () => {
  const track = (file: string, beats: number[]): Track => ({
    file, url: null, filmed: null, bpm: 60, milliseconds: 60_000, beats, firstBar: 0, peak: 0, wave: [],
  });
  const tracks = [track('a.mp3', [4000, 4500, 5000, 5500, 6000]), track('b.mp3', [7100, 7600, 8100])];
  const f = { ...film(), music: playIn(cutMusic(music(), 1000)!, 1, 'b.mp3', 7000) };
  // The beat on the cut belongs to both tracks and is one place.
  assert.deepEqual(beatFrames(f, tracks, { from: 0, to: 90 }), [0, 15, 30, 33, 48, 63]);
  const cut = cutMusicAt(f, video, 60)!;
  assert.equal(cut.id, 'm2');
  assert.equal(cutMusicAt(f, video, 0), null);
  assert.equal(remove(cut.film, ['m2']).music!.shape.parts.length, 1);
  assert.equal(remove(film(), ['m0']).music, null);
});

const accent = (name: AccentItem['accent'], milliseconds: number, cue: number): AccentItem => ({
  accent: name, name, file: `accent-${name}-1.wav`, url: '', milliseconds, from: 0, to: milliseconds, cue, rise: 0, fall: 0, wave: [],
});

test('an accent stays on its cut', () => {
  const on = (clip: string, offset: number, cue: number) => sound({ kind: 'cut', clip, offset }, 900, cue);
  assert.deepEqual(places(film([on('c2', 0, 600)])), [[400, 900]]);
  assert.deepEqual(places(film([on('c2', -300, 0)])), [[700, 900]]);
  assert.deepEqual(places(film([on('c1', 0, 600)])), [[0, 300]]);
  assert.deepEqual(places(film([on('c3', 400, 0), on('c9', 0, 0)])), [[2400, 600]]);
  // In a transition it is loudest in the middle.
  const faded = [clip('c1'), clip('c2', { transition: 'fade', transitionFrames: 12 }), clip('c3')];
  assert.deepEqual(places(film([on('c2', 0, 600)], faded)), [[600, 900]]);
});

test('accents are put on a cut, moved to another and go with their clip', () => {
  const whoosh = accent('whoosh', 1300, 620);
  const one = addAccent(film(), whoosh, 'c2');
  assert.deepEqual(one.film.sounds[0]!.place, { kind: 'cut', clip: 'c2', offset: 0 });
  // The same one again replaces it.
  assert.equal(addAccent(one.film, whoosh, 'c2').film.sounds.length, 1);
  const [here] = heard(one.film, video);
  assert.equal(here!.cue, 1000);
  assert.deepEqual(moveSound(one.film, video, here!, 950)!.sounds[0]!.place, { kind: 'cut', clip: 'c3', offset: 0 });
  assert.deepEqual(moveSound(one.film, video, here!, 300)!.sounds[0]!.place, { kind: 'cut', clip: 'c2', offset: 300 });
  assert.equal(remove(one.film, ['c2']).sounds.length, 0);
  assert.equal(remove(one.film, ['c3']).sounds.length, 1);
});

test('muffled stretches join and split', () => {
  const pairs = (s: typeof PLAIN) => s.muffled.map((m) => [m.from, m.to]);
  let shape = setMuffled(setMuffled(PLAIN, 4000, 6000, true), 5000, 8000, true);
  shape = setMuffled(shape, 10_000, 11_000, true);
  assert.deepEqual(pairs(shape), [[4000, 8000], [10_000, 11_000]]);
  assert.ok(!isPlain(shape) && isMuffled(shape, { from: 4000, to: 7000 }) && !isMuffled(shape, { from: 7000, to: 12_000 }));
  shape = setMuffled(shape, 5000, 6000, false);
  assert.deepEqual(pairs(shape), [[4000, 5000], [6000, 8000], [10_000, 11_000]]);
  assert.ok(isPlain(setMuffled(shape, 0, 20_000, false)));
});

test('the music holds its breath for one bar before a drop', () => {
  const beats = Array.from({ length: 40 }, (_, i) => i * 500);
  const tracks: Track[] = [{ file: 'a.mp3', url: null, filmed: null, bpm: 120, milliseconds: 60_000, beats, firstBar: 0, peak: 0, wave: [] }];
  const items = [accent('riser', 4030, 4000), accent('impact', 2400, 10), accent('drop', 2600, 30)];
  const long = { ...film([], [clip('c1', { frames: 120 }), clip('c2')]), music: { ...music(), start: 0 } };
  const made = addBreath(long, video, tracks, items, 'c2')!;
  assert.deepEqual(made.music!.shape.muffled, [{ from: 2000, to: 4000 }]);
  const rows = heard(made, video).map((h) => [h.sound.name, h.at, h.cue]);
  assert.deepEqual(rows, [['riser', 2000, 4000], ['impact', 3990, 4000], ['drop', 1970, 2000]]);
  // Again it is the same, not twice.
  assert.equal(addBreath(made, video, tracks, items, 'c2')!.sounds.length, 3);
  // It goes with its cut: a second shorter film, a clip that is gone.
  const shorter = { ...made, clips: [clip('c1', { frames: 90 }), made.clips[1]!] };
  assert.deepEqual(followCuts(made, shorter, video).music!.shape.muffled, [{ from: 1000, to: 3000 }]);
  assert.deepEqual(followCuts(made, remove(made, ['c2']), video).music!.shape.muffled, []);
  const silent = remove(made, made.sounds.map((s) => s.id));
  assert.deepEqual(followCuts(made, silent, video).music!.shape.muffled, []);
  assert.equal(followCuts(made, { ...made, name: 'Iný' }, video).music, made.music);
  // Nothing to hold before the first cut comes too soon.
  assert.equal(addBreath({ ...long, clips: [clip('c1', { frames: 12 }), clip('c2')] }, video, tracks, items, 'c2'), null);
});

test('joins of the app belong to the stretch they are in', () => {
  const join = (at: number, start: number) => ({ at, file: 'a.mp3', start, blend: 70, joined: true });
  // The track goes back by four seconds and later leaves out one.
  const fitted: FilmMusic = { ...music(), shape: { ...PLAIN, parts: [join(6000, 6000), join(9000, 10_000)] } };
  const [one, ...none] = stretches(fitted, 12_000);
  assert.deepEqual([none.length, one!.from, one!.to, one!.pieces.map((p) => p.start)], [0, 0, 12_000, [4000, 6000, 10_000]]);
  assert.equal(addedTo(one!), 4000 - 1000);
  // A cut of the person parts it; what is heard stays.
  const cut = cutMusic(fitted, 7000)!;
  assert.deepEqual(stretches(cut, 12_000).map((s) => [s.index, s.pieces.length]), [[0, 2], [1, 2]]);
  assert.deepEqual(playingAt(cut, 10_000), playingAt(fitted, 10_000));
  // Cutting where the app has cut makes that cut the person's.
  assert.deepEqual(stretches(cutMusic(fitted, 6040)!, 12_000).map((s) => s.from), [0, 6000]);
  // Something else in the second stretch leaves the first one alone.
  const other = playIn(cut, 1, 'b.mp3');
  assert.deepEqual(stretches(other, 12_000).map((s) => [s.file, s.pieces.length]), [['a.mp3', 2], ['b.mp3', 1]]);
  assert.deepEqual(changePart(fitted, 0, { start: 0 }).shape.parts, []);
  // A moved cut may pass joins; on both sides the same is heard.
  const moved = moveCut(cut, 1, 9500);
  assert.deepEqual(playingAt(moved, 10_000), playingAt(cut, 10_000));
  assert.deepEqual(stretches(moved, 12_000).map((s) => [s.from, s.pieces.length]), [[0, 2], [9500, 1]]);
  assert.equal(stretches(joinPart(cut, 1), 12_000).length, 1);
  assert.equal(remove({ ...film(), music: fitted }, ['m0']).music, null);
});
