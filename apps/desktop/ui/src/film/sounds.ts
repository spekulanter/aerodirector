// The music in the course of the film and the sounds of what happens in it.
// Where things are heard is worked out here the same way as in the engine
// (`aero-render/src/soundtrack.rs`), so that the timeline can show it at once.
// Times are whole milliseconds, levels tenths of a decibel.

import { edgesOf, filmFrames, milliseconds, musicSpan, placed, progress, sourceFrame } from './model.ts';
import type { Accent } from '../bindings.ts';
import type { Clip, Film, FilmMusic, FilmSound, MusicPart, MusicShape, Origin, Ramp, SoundPlace, Span, Title, Track, Video, VolumePoint } from './model.ts';

type Videos = (id: number) => Video | undefined;

export const PLAIN: MusicShape = { parts: [], volume: [], muffled: [], fadeIn: null, fadeOut: null };
export const isPlain = (s: MusicShape) =>
  s.parts.length === 0 && s.volume.length === 0 && s.muffled.length === 0 && s.fadeIn === null && s.fadeOut === null;

/** Whether the keys of a title are heard: what is drawn arrives in a way of its own. */
export const isHeard = (title: Title) => title.keys && title.animation === 'typing' && title.decor === 'none';

/** Whether one plain track is not all there is to hear. */
export const needsMix = (film: Film) =>
  film.sounds.length > 0 || film.titles.some(isHeard) || (film.music !== null && !isPlain(film.music.shape));

/** Milliseconds of the film with music under them. */
export function musicTimes(film: Film, video: Videos): { from: number; to: number } {
  const { intro, outro } = edgesOf(film, video);
  const long = (clips: Clip[]) => clips.reduce((sum, c) => sum + c.frames, 0);
  const at = (frames: number) => Math.round(milliseconds(frames, film.rate));
  return { from: at(long(intro)), to: at(filmFrames(film) - long(outro)) };
}

// ---- The level of the music

export function levelAt(shape: MusicShape, ms: number): number {
  const next = shape.volume.findIndex((p) => p.at > ms);
  const [a, b] = [shape.volume[(next < 0 ? shape.volume.length : next) - 1], shape.volume[next]];
  if (!a || !b) return (a ?? b)?.tenths ?? 0;
  return Math.trunc(a.tenths + ((b.tenths - a.tenths) * (ms - a.at)) / Math.max(1, b.at - a.at));
}

/** The level of one stretch, where its ramps are over. */
export const levelOf = (shape: MusicShape, { from, to }: { from: number; to: number }) => levelAt(shape, Math.round((from + to) / 2));

/** From `from` to `to`, or to the end, the music has this level. */
export function setLevel(shape: MusicShape, from: number, to: number | null, tenths: number, wanted = 500): MusicShape {
  const end = to !== null && to > from + 40 ? to : null;
  const blend = Math.min(end === null ? 30_000 : Math.floor((end - from) / 3), Math.max(10, wanted));
  const points: VolumePoint[] = shape.volume.filter((p) => p.at < from);
  if (from === 0) points.push({ at: 0, tenths });
  else points.push({ at: from, tenths: levelAt(shape, from) }, { at: from + blend, tenths });
  if (end !== null) {
    points.push({ at: end - blend, tenths }, { at: end, tenths: levelAt(shape, end) });
    points.push(...shape.volume.filter((p) => p.at > end));
  }
  return { ...shape, volume: tidy(points) };
}

/** Points in order and one at a time; a flat line at zero is no curve. */
function tidy(points: VolumePoint[]): VolumePoint[] {
  const sorted = [...points].sort((a, b) => a.at - b.at).filter((p, i, all) => i === 0 || p.at > all[i - 1]!.at);
  return sorted.every((p) => p.tenths === 0) ? [] : sorted;
}

export const LOUDEST = 60;
export const QUIETEST = -400;
const level = (tenths: number) => Math.max(QUIETEST, Math.min(LOUDEST, Math.round(tenths)));

export function movePoint(shape: MusicShape, index: number, at: number, tenths: number): MusicShape {
  const before = shape.volume[index - 1];
  const after = shape.volume[index + 1];
  const place = Math.round(Math.min((after?.at ?? Infinity) - 10, Math.max(before ? before.at + 10 : 0, at)));
  return { ...shape, volume: shape.volume.map((p, i) => (i === index ? { at: place, tenths: level(tenths) } : p)) };
}

export const addPoint = (shape: MusicShape, at: number, tenths: number): MusicShape => {
  // The first point alone would lift the whole curve; what is there stays.
  const anchors = shape.volume.length === 0 && at > 1000 ? [{ at: Math.round(at) - 1000, tenths: 0 }] : [];
  return { ...shape, volume: [...shape.volume, ...anchors, { at: Math.round(at), tenths: level(tenths) }].sort((a, b) => a.at - b.at) };
};

export const dropPoint = (shape: MusicShape, index: number): MusicShape => ({
  ...shape,
  volume: tidy(shape.volume.filter((_, i) => i !== index)),
});

// ---- Behind a wall

/** Muffle the music from `from` to `to`, or clear what is muffled there. */
export function setMuffled(shape: MusicShape, from: number, to: number, muffled: boolean): MusicShape {
  let whole: Span = { from: Math.round(from), to: Math.round(Math.max(from, to)) };
  const left: Span[] = [];
  for (const old of shape.muffled) {
    if (old.to < whole.from || old.from > whole.to) left.push(old);
    else if (muffled) whole = { from: Math.min(whole.from, old.from), to: Math.max(whole.to, old.to) };
    else left.push({ from: old.from, to: whole.from }, { from: whole.to, to: old.to });
  }
  if (muffled) left.push(whole);
  return { ...shape, muffled: left.filter((m) => m.to >= m.from + 100).sort((a, b) => a.from - b.from) };
}

/** Music that was muffled up to an accent on a cut goes with that cut when an
 * edit moves it, and is clear again when the clip or its accents are gone. */
export function followCuts(before: Film, after: Film, video: Videos): Film {
  const old = before.music?.shape.muffled ?? [];
  if (old.length === 0 || !after.music || after.music.shape.muffled !== old) return after;
  const accented = (film: Film) => new Set(film.sounds.flatMap((s) => (s.place.kind === 'cut' ? [s.place.clip] : [])));
  const [held, still] = [accented(before), accented(after)];
  const [was, now] = [begins(before), begins(after)];
  const [began, begin] = [musicTimes(before, video).from, musicTimes(after, video).from];
  let shape: MusicShape = { ...after.music.shape, muffled: [] };
  for (const m of old) {
    const cut = was.find((c) => held.has(c.clip) && Math.abs(c.ms - began - m.to) <= 50);
    const next = cut && now.find((c) => c.clip === cut.clip && still.has(c.clip));
    if (cut && !next) continue;
    const by = cut && next ? next.ms - begin - (cut.ms - began) : 0;
    shape = setMuffled(shape, Math.max(0, m.from + by), Math.max(0, m.to + by), true);
  }
  const same = shape.muffled.length === old.length && shape.muffled.every((m, i) => m.from === old[i]!.from && m.to === old[i]!.to);
  return same ? after : { ...after, music: { ...after.music, shape } };
}

/** Whether most of a stretch is muffled. */
export function isMuffled(shape: MusicShape, { from, to }: Span): boolean {
  const under = shape.muffled.reduce((sum, m) => sum + Math.max(0, Math.min(to, m.to) - Math.max(from, m.from)), 0);
  return under * 2 > to - from;
}

// ---- Parts of the music

/** A place of a track that plays on without a break. */
export interface Piece {
  /** Counted from where the music begins. */
  from: number;
  to: number;
  start: number;
}

/** One stretch of the music: a file, or silence. */
export interface Stretch {
  /** 0 is the first track. Joins of the app do not count. */
  index: number;
  file: string | null;
  start: number;
  /** Counted from where the music begins. */
  from: number;
  to: number;
  blend: number;
  /** More than one where the app joined the track to fit the film. */
  pieces: Piece[];
}

export function stretches(music: FilmMusic, long: number): Stretch[] {
  const parts: MusicPart[] = [{ at: 0, file: music.file, start: music.start, blend: 0 }, ...music.shape.parts];
  const all: Stretch[] = [];
  parts.forEach((p, index) => {
    if (p.at >= long) return;
    const piece = { from: p.at, to: Math.min(long, parts[index + 1]?.at ?? long), start: p.start };
    const last = all.at(-1);
    if (p.joined && last) {
      last.pieces.push(piece);
      last.to = piece.to;
    } else all.push({ index: all.length, file: p.file, blend: p.blend, ...piece, pieces: [piece] });
  });
  return all;
}

/** How much of the track is played again to fill a stretch; less than nothing
 * where some of it is left out. */
export const addedTo = ({ pieces }: Stretch): number =>
  pieces.slice(1).reduce((sum, p, i) => sum + pieces[i]!.start + pieces[i]!.to - pieces[i]!.from - p.start, 0);

export interface Beat {
  /** Counted from where the music begins. */
  ms: number;
  bar: boolean;
}

/** Beats of everything that plays, each from its own track. */
export function beatsUnder(music: FilmMusic | null, tracks: Track[], long: number): Beat[] {
  if (!music) return [];
  return stretches(music, long).flatMap((s) => {
    const track = tracks.find((t) => t.file === s.file);
    if (!track) return [];
    return s.pieces.flatMap((p) =>
      track.beats
        .map((ms, i) => ({ ms: ms - p.start + p.from, bar: (i - track.firstBar) % 4 === 0 }))
        // A beat on a join belongs to both sides of it.
        .filter((b) => b.ms >= p.from && (p.to === s.to ? b.ms <= p.to : b.ms < p.to - 40)),
    );
  });
}

/** Frames of the film on which a beat of its music falls. */
export function beatFrames(film: Film, tracks: Track[], { from, to }: Span): number[] {
  return beatsUnder(film.music, tracks, milliseconds(to - from, film.rate))
    .map(({ ms }) => Math.floor((ms * film.rate.num) / (1000 * film.rate.den) + 0.5) + from)
    .filter((frame) => frame >= from && frame < to);
}

/** What plays at a moment of the music. */
export function playingAt(music: FilmMusic, ms: number): { file: string | null; start: number } {
  const part = music.shape.parts.findLast((p) => p.at <= ms);
  return part ? { file: part.file, start: part.start + ms - part.at } : { file: music.file, start: music.start + ms };
}

/** Whether the music is strong in the two seconds after a moment of the film;
 * a drop into quiet music hits nothing. */
export function isStrongAfter(film: Film, tracks: Track[], ms: number): boolean {
  if (!film.music) return true;
  const { file, start } = playingAt(film.music, Math.max(0, ms));
  if (file === null) return false;
  const track = tracks.find((t) => t.file === file);
  if (!track || track.wave.length === 0) return true;
  const at = (time: number) => Math.floor((time / track.milliseconds) * track.wave.length);
  const after = track.wave.slice(at(start), Math.max(at(start) + 1, at(start + 2000)));
  const mean = after.reduce((sum, v) => sum + v, 0) / Math.max(1, after.length);
  return mean >= 0.4 * Math.max(...track.wave);
}

/** Cut the music without changing what is heard. */
export function cutMusic(music: FilmMusic, at: number): FilmMusic | null {
  const ms = Math.round(at);
  const near = music.shape.parts.find((p) => Math.abs(p.at - ms) < 100);
  if ((near && !near.joined) || ms < 100) return null;
  // Where the app has cut it already, the cut is now the person's.
  const parts = near
    ? music.shape.parts.map((p) => (p === near ? { ...p, joined: false } : p))
    : [...music.shape.parts, { at: ms, blend: 0, ...playingAt(music, ms) }].sort((a, b) => a.at - b.at);
  return { ...music, shape: { ...music.shape, parts } };
}

/** Cut the music at a frame of the film and name what follows the cut. */
export function cutMusicAt(film: Film, video: Videos, frame: number): { film: Film; id: string } | null {
  const { from, to } = musicSpan(film, video);
  if (!film.music || frame <= from || frame >= to) return null;
  const at = Math.round(milliseconds(frame - from, film.rate));
  const music = cutMusic(film.music, at);
  return music && { film: { ...film, music }, id: `m${music.shape.parts.filter((p) => !p.joined && p.at < at + 100).length}` };
}

/** The part with which a stretch begins; the first one has none. */
const partOf = ({ parts }: MusicShape, index: number): MusicPart | undefined =>
  index === 0 ? undefined : parts.filter((p) => !p.joined)[index - 1];

/** Joins of the app that belong to a stretch: the parts right behind it. */
function joinsOf(shape: MusicShape, index: number): MusicPart[] {
  const [from, to] = [partOf(shape, index)?.at ?? 0, partOf(shape, index + 1)?.at ?? Infinity];
  return shape.parts.filter((p) => p.joined && p.at > from && p.at < to);
}

/** Without the joins of one stretch: the engine makes them anew. */
function unjoined(music: FilmMusic, index: number): FilmMusic {
  const joins = joinsOf(music.shape, index);
  return joins.length === 0 ? music : { ...music, shape: { ...music.shape, parts: music.shape.parts.filter((p) => !joins.includes(p)) } };
}

/** Move the cut before a stretch; what is heard on both sides stays where it is. */
export function moveCut(music: FilmMusic, index: number, at: number): FilmMusic {
  const { parts } = music.shape;
  const old = partOf(music.shape, index);
  if (!old) return music;
  const before = partOf(music.shape, index - 1)?.at ?? 0;
  const after = partOf(music.shape, index + 1)?.at ?? Infinity;
  const to = Math.round(Math.min(after - 100, Math.max(before + 100, at)));
  const start = to >= old.at ? playingAt(music, to).start : Math.max(0, old.start + to - old.at);
  const moved = { ...old, at: to, start: old.file === null ? 0 : start };
  const kept = parts.filter((p) => !p.joined || p.at < Math.min(to, old.at) || p.at > Math.max(to, old.at));
  return { ...music, shape: { ...music.shape, parts: kept.map((p) => (p === old ? moved : p)) } };
}

/** Play something else in a stretch; the others stay as they are. */
export function playIn(whole: FilmMusic, index: number, file: string | null, start = 0): FilmMusic {
  const music = unjoined(whole, index);
  if (index === 0 && file !== null) return { ...music, file, start };
  const { parts } = music.shape;
  if (index === 0) {
    // The first music cannot be silence: silence begins right after it.
    const rest = parts.filter((p) => p.at > 1);
    return { ...music, shape: { ...music.shape, parts: [{ at: 1, file: null, start: 0, blend: 0 }, ...rest] } };
  }
  const old = partOf(music.shape, index);
  const change = parts.map((p) => (p === old ? { ...p, file, start: file === null ? 0 : start, blend: p.blend || 300 } : p));
  return { ...music, shape: { ...music.shape, parts: change } };
}

export function changePart(whole: FilmMusic, index: number, values: { start?: number; blend?: number }): FilmMusic {
  const music = values.start === undefined ? whole : unjoined(whole, index);
  if (index === 0) return values.start === undefined ? music : { ...music, start: values.start };
  const old = partOf(music.shape, index);
  const parts = music.shape.parts.map((p) => (p === old ? { ...p, ...values } : p));
  return { ...music, shape: { ...music.shape, parts } };
}

/** Let the stretch before go on instead of this one. */
export function joinPart(whole: FilmMusic, index: number): FilmMusic {
  const music = unjoined(whole, index);
  if (index > 0) {
    const old = partOf(music.shape, index);
    return { ...music, shape: { ...music.shape, parts: music.shape.parts.filter((p) => p !== old) } };
  }
  // Without the first one the next begins at the start.
  const [next, ...rest] = music.shape.parts;
  if (!next || next.file === null) return music;
  return { ...music, file: next.file, start: next.start, shape: { ...music.shape, parts: rest } };
}

/** A new track from `from` to `to`; what was there goes on after it. */
export function putPart(music: FilmMusic, from: number, to: number, long: number, file: string, start: number): FilmMusic {
  const after = playingAt(music, to);
  const parts = music.shape.parts.filter((p) => p.at < from || p.at > to);
  if (to < long - 100) parts.push({ at: Math.round(to), blend: 300, ...after });
  if (from > 0) parts.push({ at: Math.round(from), file, start, blend: 300 });
  parts.sort((a, b) => a.at - b.at);
  const shape = { ...music.shape, parts };
  return from > 0 ? { ...music, shape } : { ...music, file, start, shape };
}

// ---- Sounds

const BEFORE = 250;
const AFTER = 400;
const SHORTEST = 60;

/** Which part of its length a clip has played when it shows the part `v` of
 * its video. */
export function played(ramp: Ramp, v: number): number {
  let [low, high] = [0, 1];
  // The ramps only rise, so halving finds the place.
  for (let i = 0; i < 24; i += 1) {
    const middle = (low + high) / 2;
    if (progress(ramp, middle) < v) low = middle;
    else high = middle;
  }
  return high;
}

export interface Heard {
  sound: FilmSound;
  /** Milliseconds of the film. */
  at: number;
  length: number;
  /** Where its moment is, for a sound that has one. */
  cue: number | null;
}

interface Seen {
  clip: Clip;
  from: number;
  to: number;
  first: number;
  end: number;
}

function seen(film: Film, video: Videos): Seen[] {
  return placed(film).flatMap(({ clip, at }) => {
    const source = video(clip.video);
    if (!source) return [];
    const ms = (frames: number) => Math.round(milliseconds(frames, film.rate));
    const used = sourceFrame({ ...clip, ramp: 'none' }, clip.frames, film.rate, source.rate);
    return [{ clip, from: ms(at), to: ms(at + clip.frames), first: clip.from, end: Math.ceil(used) }];
  });
}

export interface CutAt {
  /** The clip that begins there. */
  clip: string;
  /** Milliseconds of the film; the middle of a transition. */
  ms: number;
}

/** Where every clip begins; the first one begins the film. */
const begins = (film: Film): CutAt[] =>
  placed(film).map(({ clip, at }) => ({
    clip: clip.id,
    ms: Math.round(milliseconds(at + Math.floor(clip.transition === 'none' ? 0 : clip.transitionFrames / 2), film.rate)),
  }));

/** Every cut of the film. */
export const cuts = (film: Film): CutAt[] => begins(film).slice(1);

/** The cut nearest to a moment of the film. */
export const nearestCut = (film: Film, ms: number): CutAt | null =>
  cuts(film).reduce<CutAt | null>((best, c) => (best && Math.abs(best.ms - ms) <= Math.abs(c.ms - ms) ? best : c), null);

/** When each sound is heard. A sound whose moment is not in the film is not. */
export function heard(film: Film, video: Videos): Heard[] {
  const clips = seen(film, video);
  const total = clips.at(-1)?.to ?? 0;
  const music = musicTimes(film, video).from;
  const starts = begins(film);
  const all: Heard[] = [];
  for (const sound of film.sounds) {
    const { place } = sound;
    if (place.kind === 'cut') {
      const cut = starts.find((c) => c.clip === place.clip);
      if (!cut) continue;
      const moment = cut.ms + place.offset;
      const skipped = Math.max(0, sound.cue - moment);
      const at = Math.max(0, moment - sound.cue);
      const end = Math.min(total, at + Math.max(0, sound.length - skipped));
      if (skipped < sound.length && end >= at + SHORTEST) all.push({ sound, at, length: end - at, cue: moment });
    } else if (place.kind === 'film') {
      const at = Math.min(total, music + place.at);
      const length = Math.min(total, at + place.length) - at;
      if (length >= SHORTEST) all.push({ sound, at, length, cue: null });
    } else if (place.kind === 'moment') {
      for (const s of clips) {
        if (s.clip.video !== place.video || place.frame < s.first || place.frame >= s.end) continue;
        const v = (place.frame - s.first) / (s.end - s.first);
        const moment = Math.round(s.from + played(s.clip.ramp, v) * (s.to - s.from));
        const low = Math.max(0, s.from - (s.from === 0 ? 0 : BEFORE));
        const high = Math.min(total, s.to + (s.to >= total ? 0 : AFTER));
        const skipped = Math.max(0, low + sound.cue - moment);
        const at = moment + skipped - sound.cue;
        const end = Math.min(high, at + Math.max(0, sound.length - skipped));
        if (skipped < sound.length && end >= at + SHORTEST) all.push({ sound, at, length: end - at, cue: moment });
      }
    } else {
      let run: Seen[] = [];
      const close = () => {
        const [first, last] = [run[0], run.at(-1)];
        run = [];
        if (!first || !last) return;
        const at = Math.max(0, first.from - BEFORE);
        all.push({ sound, at, length: Math.min(total, last.to + BEFORE) - at, cue: null });
      };
      for (const s of clips) {
        if (s.clip.video === place.video && s.first < place.to && s.end > place.from) run.push(s);
        else close();
      }
      close();
    }
  }
  return all;
}

/** What the film shows at `ms`, for a sound of this kind. */
export function placeAt(film: Film, video: Videos, kind: SoundPlace['kind'], ms: number, length = 0): SoundPlace | null {
  if (kind === 'cut') {
    const cut = nearestCut(film, ms);
    const offset = cut ? Math.round(ms - cut.ms) : 0;
    // Near enough means on it.
    return cut && { kind, clip: cut.clip, offset: Math.abs(offset) < 90 ? 0 : Math.max(-9000, Math.min(9000, offset)) };
  }
  const s = seen(film, video).findLast((c) => c.from <= ms && ms < c.to);
  if (!s) return null;
  if (kind === 'shot') return { kind, video: s.clip.video, from: s.first, to: s.end };
  if (kind === 'moment') {
    const v = progress(s.clip.ramp, (ms - s.from) / (s.to - s.from));
    return { kind, video: s.clip.video, frame: Math.min(s.end - 1, s.first + Math.floor(v * (s.end - s.first))) };
  }
  const music = musicTimes(film, video);
  const at = Math.max(ms, music.from);
  return { kind, at: at - music.from, length: Math.max(100, length || music.to - at) };
}

export interface SoundItem {
  file: string;
  url: string;
  milliseconds: number;
  /** Between these it can be heard. */
  from: number;
  to: number;
  cue: number;
  /** Fades that let it come and go when it is something that happens. */
  rise: number;
  fall: number;
  wave: number[];
  origin: Origin;
}

/** A sound of the edit itself, made by the app. */
export interface AccentItem extends SoundItem {
  accent: Accent;
  name: string;
}

/** An accent on a cut; `length` keeps only what comes right before the cut. */
function accentSound(film: Film, item: AccentItem, clip: string, offset = 0, length: number | null = null, tenths = 0): FilmSound {
  const start = length === null ? 0 : Math.max(0, Math.round(item.cue - length));
  return {
    id: nextSound(film),
    name: item.name,
    file: item.file,
    whole: item.milliseconds,
    start,
    length: item.milliseconds - start,
    cue: item.cue - start,
    place: { kind: 'cut', clip, offset },
    tenths,
    side: 0,
    fadeIn: start > 0 ? Math.floor((item.cue - start) / 2) : 0,
    fadeOut: 0,
    duck: 0,
    protected: true,
  };
}

/** Put an accent on the cut into `clip`, instead of the same one there. */
export function addAccent(film: Film, item: AccentItem, clip: string): { film: Film; id: string } {
  const others = film.sounds.filter((s) => !(s.place.kind === 'cut' && s.place.clip === clip && s.file === item.file));
  const made = accentSound(film, item, clip);
  return { film: { ...film, sounds: [...others, made] }, id: made.id };
}

/** The moment before a drop: one bar of muffled music, a rise into the cut and
 * a hit on it. The same as `breath` in the engine. */
export function addBreath(film: Film, video: Videos, tracks: Track[], items: AccentItem[], clip: string): Film | null {
  const cut = cuts(film).find((c) => c.clip === clip);
  if (!cut) return null;
  const under = musicTimes(film, video);
  const beats = beatsUnder(film.music, tracks, under.to - under.from).map((b) => b.ms + under.from);
  const next = beats.filter((b) => b + 120 < cut.ms).length;
  const from = Math.max(under.from, Math.round(beats[next - 4] ?? cut.ms - 2000));
  const long = cut.ms - from;
  if (long < 500) return null;
  const wanted: [Accent, number, number | null, number][] = [
    ['riser', 0, Math.min(4000, Math.max(700, long)), 0],
    ['impact', 0, null, 0],
    ...(long >= 1500 ? [['drop', -long, null, -30] as [Accent, number, null, number]] : []),
  ];
  let made: Film = { ...film, sounds: film.sounds.filter((s) => !(s.place.kind === 'cut' && s.place.clip === clip)) };
  for (const [accent, offset, length, tenths] of wanted) {
    const item = items.find((i) => i.accent === accent);
    if (item) made = { ...made, sounds: [...made.sounds, accentSound(made, item, clip, offset, length, tenths)] };
  }
  if (!film.music) return made;
  const shape = setMuffled(film.music.shape, from - under.from, cut.ms - under.from, true);
  return { ...made, music: { ...film.music, shape } };
}

/** A track an AI made here has its words kept, so there can be another take. */
export const madeHere = (file: string) => /\((GPT|ElevenLabs)\)/.test(file);

export const soundName = (file: string) => file.replace(/\.\w+$/, '').split(' (GPT)')[0] || file;

export function nextSound(film: Film): string {
  return `s${Math.max(0, ...film.sounds.map((s) => Number(s.id.slice(1)))) + 1}`;
}

/** A sound of the library where the player stands. */
export function addSound(
  film: Film,
  video: Videos,
  item: SoundItem,
  kind: SoundPlace['kind'],
  ms: number,
): { film: Film; id: string } | null {
  const place = placeAt(film, video, kind, ms);
  if (!place) return null;
  const moment = kind === 'moment';
  const start = moment ? item.from : 0;
  const length = Math.max(20, (moment ? Math.min(item.to, item.milliseconds) : item.milliseconds) - start);
  const sound: FilmSound = {
    id: nextSound(film),
    name: soundName(item.file).slice(0, 80),
    file: item.file,
    whole: item.milliseconds,
    start,
    length,
    cue: moment ? Math.min(length, Math.max(0, item.cue - start)) : 0,
    place,
    tenths: 0,
    side: 0,
    fadeIn: moment ? item.rise : 600,
    fadeOut: moment ? item.fall : 900,
    duck: moment ? 30 : 0,
    protected: true,
  };
  return { film: { ...film, sounds: [...film.sounds, sound] }, id: sound.id };
}

/** Another recording for the same thing. */
export function swapSound(film: Film, video: Videos, id: string, item: SoundItem): Film {
  const old = film.sounds.find((s) => s.id === id);
  if (old?.place.kind === 'cut' && 'accent' in item) {
    const made = accentSound(film, item as AccentItem, old.place.clip);
    return changeSound(film, id, { ...made, id, place: old.place, tenths: old.tenths, side: old.side });
  }
  const made = old && addSound(film, video, item, old.place.kind, 0)?.film.sounds.at(-1);
  if (!old || !made) return film;
  const { file, whole, start, length, cue, fadeIn, fadeOut } = made;
  return changeSound(film, id, { file, whole, start, length, cue, fadeIn, fadeOut });
}

export function changeSound(film: Film, id: string, values: Partial<FilmSound>): Film {
  return { ...film, sounds: film.sounds.map((s) => (s.id === id ? { ...s, ...values, protected: true } : s)) };
}

/** Tie a sound to something else at the same time of the film. */
export function tieSound(film: Film, video: Videos, id: string, kind: SoundPlace['kind']): Film | null {
  const now = heard(film, video).find((h) => h.sound.id === id);
  if (!now) return null;
  const place = placeAt(film, video, kind, now.cue ?? now.at, kind === 'film' ? now.length : 0);
  return place && changeSound(film, id, { place });
}

/** Copies of sounds for what the film shows at `ms`. */
export function pasteSounds(film: Film, video: Videos, sounds: FilmSound[], ms: number): { film: Film; ids: string[] } {
  let next = film;
  const ids: string[] = [];
  for (const sound of sounds) {
    const place = placeAt(next, video, sound.place.kind, ms, sound.place.kind === 'film' ? sound.place.length : 0);
    if (!place) continue;
    const id = nextSound(next);
    ids.push(id);
    next = { ...next, sounds: [...next.sounds, { ...sound, id, place, protected: true }] };
  }
  return { film: next, ids };
}

/** Let a sound end some milliseconds later. The air of a shot is as long as
 * the shot. */
export function stretchSound(film: Film, { sound, length }: Heard, by: number): Film {
  const wanted = Math.max(200, Math.round(length + by));
  if (sound.place.kind === 'film') return changeSound(film, sound.id, { place: { ...sound.place, length: wanted } });
  if (sound.place.kind === 'shot') return film;
  const most = sound.whole - sound.start;
  const long = Math.min(most, Math.max(200, Math.round(Math.min(sound.length, length) + by)));
  return changeSound(film, sound.id, { length: long, cue: Math.min(sound.cue, long) });
}

/** Move a sound by some milliseconds of the film. */
export function moveSound(film: Film, video: Videos, here: Heard, by: number): Film | null {
  const { sound } = here;
  if (sound.place.kind === 'film') {
    const at = Math.max(0, Math.round(sound.place.at + by));
    return changeSound(film, sound.id, { place: { ...sound.place, at } });
  }
  if (here.sound.place.kind === 'cut' && here.cue !== null) {
    const place = placeAt(film, video, 'cut', here.cue + by);
    return place && changeSound(film, sound.id, { place });
  }
  const from = here.cue ?? here.at + here.length / 2;
  const place = placeAt(film, video, sound.place.kind, from + by);
  return place && changeSound(film, sound.id, { place });
}
