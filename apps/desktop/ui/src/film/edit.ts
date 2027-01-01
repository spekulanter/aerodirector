// Changes of the film, each from one whole film to the next. The film has no
// gaps: what comes after a clip follows it.

import { halves, hasPart } from '../player/effects.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { filmFrames, placed } from './model.ts';
import { joinPart } from './sounds.ts';
import type { Clip, Film, FilmSound, Graphic, Shot, Title, TitleAnimation, TitlePlace, TitleStyle, Track, Video } from './model.ts';

/** Shortest clip that can still be grabbed and seen. */
export const SHORTEST = 6;
export const SHORTEST_TITLE = 15;
/** Shortest part of a clip in which an effect can be seen. */
export const SHORTEST_EFFECT = 8;

function withClip(film: Film, id: string, change: (clip: Clip) => Clip): Film {
  return { ...film, clips: film.clips.map((c) => (c.id === id ? tidy(change(c)) : c)) };
}

/** A transition cannot be longer than its clip, and an effect lies inside it. */
function tidy(clip: Clip): Clip {
  const most = Math.floor(clip.frames / 2);
  const kept = clip.transitionFrames > most ? { ...clip, transitionFrames: most } : clip;
  const part = kept.effectPart;
  if (!part) return kept;
  if (!hasPart(kept.effect)) return { ...kept, effectPart: null };
  const from = Math.max(0, part.from);
  const to = Math.min(kept.frames, part.from + part.frames);
  if (from === 0 && to === kept.frames) return { ...kept, effectPart: null };
  if (to - from < SHORTEST_EFFECT) return { ...kept, effect: 'none', effectPart: null };
  return from === part.from && to - from === part.frames ? kept : { ...kept, effectPart: { from, frames: to - from } };
}

/** The effect stays on its pictures when a clip gets another start or end: what
 * was in frame `moved` is the first picture now. A part that reaches the start
 * or the end goes on reaching it. */
function keepEffect(old: Clip, now: Clip, moved: number): Clip {
  const part = old.effectPart;
  if (!part) return now;
  const end = part.from + part.frames;
  const from = part.from === 0 ? 0 : part.from - moved;
  const to = end === old.frames ? now.frames : end - moved;
  return tidy({ ...now, effectPart: { from, frames: to - from } });
}

/** The frames of a clip in which its effect is seen. */
export const effectSpan = ({ effectPart: part, frames }: Clip): [number, number] => (part ? [part.from, part.from + part.frames] : [0, frames]);

/** Show the effect of a clip only from one of its frames to another. */
export function stretchEffect(film: Film, id: string, from: number, to: number): Film {
  return withClip(film, id, (clip) => {
    const start = Math.min(clip.frames - SHORTEST_EFFECT, Math.max(0, Math.round(from)));
    const end = Math.max(start + SHORTEST_EFFECT, Math.min(clip.frames, Math.round(to)));
    return clip.frames < 2 * SHORTEST_EFFECT ? clip : { ...clip, effectPart: { from: start, frames: end - start } };
  });
}

/** Frames of the video that `frames` of the film use at this speed. */
export function usedFrames(film: Film, video: Video, frames: number, percent: number): number {
  return Math.ceil(
    (frames * percent * video.rate.num * film.rate.den) / (100 * film.rate.num * video.rate.den),
  );
}

/** Longest the clip can be when it starts where it starts now. */
export function longest(film: Film, clip: Clip, video: Video): number {
  return Math.floor(
    ((video.frames - clip.from) * 100 * film.rate.num * video.rate.den) /
      (clip.percent * video.rate.num * film.rate.den),
  );
}

export function nextId(film: Film): string {
  const numbers = [...film.clips, ...film.titles].map((c) => Number(c.id.slice(1)));
  return `c${Math.max(0, ...numbers) + 1}`;
}

/** Drag one edge by `by` frames of the film. */
export function trim(film: Film, id: string, edge: 'start' | 'end', by: number, video: Video): Film {
  return withClip(film, id, (clip) => {
    if (edge === 'end') {
      const frames = Math.min(longest(film, clip, video), Math.max(SHORTEST, clip.frames + by));
      return keepEffect(clip, { ...clip, frames }, 0);
    }
    // The start moves in the video and the clip gets shorter or longer.
    const step = (film: Film, n: number) => usedFrames(film, video, Math.abs(n), clip.percent) * Math.sign(n);
    const least = -Math.floor(
      (clip.from * 100 * film.rate.num * video.rate.den) / (clip.percent * video.rate.num * film.rate.den),
    );
    const moved = Math.min(clip.frames - SHORTEST, Math.max(least, by));
    return keepEffect(clip, { ...clip, from: Math.max(0, clip.from + step(film, moved)), frames: clip.frames - moved }, moved);
  });
}

/** Show another part of the video without changing the length. */
export function slip(film: Film, id: string, by: number, video: Video): Film {
  return withClip(film, id, (clip) => {
    const used = usedFrames(film, video, clip.frames, clip.percent);
    return { ...clip, from: Math.min(video.frames - used, Math.max(0, clip.from + by)) };
  });
}

/** Put clips, together and in their order, before the clip that is `gap`th now. */
export function move(film: Film, ids: string[], gap: number): Film {
  const stay = (c: Clip) => !ids.includes(c.id);
  const clips = [
    ...film.clips.slice(0, gap).filter(stay),
    ...film.clips.filter((c) => !stay(c)),
    ...film.clips.slice(gap).filter(stay),
  ];
  if (clips.every((c, i) => c === film.clips[i])) return film;
  return { ...film, clips: firstWithoutTransition(clips) };
}

function firstWithoutTransition(clips: Clip[]): Clip[] {
  const [first, ...rest] = clips;
  if (!first || first.transitionFrames === 0) return clips;
  return [{ ...first, transition: 'none', transitionFrames: 0 }, ...rest];
}

/** `m2` is the third stretch of the music. */
const stretchOf = (id: string) => (id.startsWith('m') ? Number(id.slice(1)) : -1);

export function remove(film: Film, ids: string[]): Film {
  const cuts = ids.map(stretchOf).filter((i) => i >= 0).sort((a, b) => b - a);
  return {
    ...film,
    music: cuts.reduce((music, i) => music && (music.shape.parts.every((p) => p.joined) ? null : joinPart(music, i)), film.music),
    // An accent goes with its cut.
    sounds: film.sounds.filter((s) => !ids.includes(s.id) && !(s.place.kind === 'cut' && ids.includes(s.place.clip))),
    clips: firstWithoutTransition(film.clips.filter((c) => !ids.includes(c.id))),
    titles: film.titles.filter((t) => !ids.includes(t.id)),
    graphics: film.graphics.filter((g) => !ids.includes(g.id)),
  };
}

/** Cut the clip under `frame` in two. Null when the cut is too near an edge. */
export function split(film: Film, frame: number, video: (id: number) => Video | undefined): Film | null {
  const here = placed(film).findLast((p) => p.at <= frame);
  if (!here) return null;
  const { clip, at, index } = here;
  const local = frame - at;
  const source = video(clip.video);
  if (!source || local < SHORTEST || clip.frames - local < SHORTEST) return null;
  const [before, after] = halves(clip.motion);
  const first = keepEffect(clip, tidy({ ...clip, effectPart: null, frames: local, motion: before }), 0);
  const second: Clip = keepEffect(clip, {
    ...clip,
    motion: after,
    id: nextId(film),
    from: clip.from + usedFrames(film, source, local, clip.percent),
    frames: clip.frames - local,
    transition: 'none',
    transitionFrames: 0,
  }, local);
  const clips = [...film.clips];
  clips.splice(index, 1, first, second);
  return { ...film, clips };
}

/** Seconds of a piece of a shot that jumps ahead, and of the video it jumps
 * over: less would look like a fault. */
const JUMP_PIECE = 0.6;
const LEAST_JUMP = 0.7;
const MOST_JUMP = 2.5;
/** Where a shot jumps, in parts of it. The longest piece comes first, so that
 * the eye knows where it is. */
const JUMPS = [[0.5, 0.667, 0.834], [0.5, 0.75], [0.5]];

/** The shot jumps ahead in its own video a few times, on beats when there are
 * any near. It stays as long as it is. Nothing changes when the video has no
 * footage left to jump over. */
export function jumpCut(film: Film, id: string, source: Video, beats: readonly number[] = []): Film {
  const here = placed(film).find((p) => p.clip.id === id);
  if (!here) return film;
  const { clip, at } = here;
  const frames = (seconds: number) => Math.ceil((seconds * film.rate.num) / film.rate.den);
  const pictures = (seconds: number) => Math.round((seconds * source.rate.num) / source.rate.den);
  const used = usedFrames(film, source, clip.frames, clip.percent);
  const left = source.frames - used;
  const piece = frames(JUMP_PIECE);
  for (const parts of JUMPS) {
    const cuts = parts.reduce<number[]>((all, part) => {
      const usual = Math.round(clip.frames * part);
      const near = beats.map((b) => b - at).sort((a, b) => Math.abs(a - usual) - Math.abs(b - usual))[0];
      const cut = near !== undefined && Math.abs(near - usual) <= frames(0.3) ? near : usual;
      return cut - (all.at(-1) ?? 0) >= piece ? [...all, cut] : all;
    }, []);
    const skip = Math.min(pictures(MOST_JUMP), Math.floor(left / parts.length));
    if (cuts.length < parts.length || clip.frames - cuts.at(-1)! < piece || skip < pictures(LEAST_JUMP)) continue;
    // Without enough footage after it the shot starts a little sooner.
    const missing = Math.max(0, clip.from + used + skip * cuts.length - source.frames);
    let next = missing > 0 ? slip(film, id, -missing, source) : film;
    for (const cut of cuts) {
      const fresh = nextId(next);
      const two = split(next, at + cut, () => source);
      if (!two) return film;
      next = slip(two, fresh, skip, source);
    }
    return next;
  }
  return film;
}

/** The middle of a shot as a clip of at most `most` frames. */
export function clipOf(film: Film, shot: Pick<Shot, 'id' | 'video' | 'from' | 'frames'>, video: Video, most: number): Clip {
  const room = Math.floor((shot.frames * film.rate.num * video.rate.den) / (video.rate.num * film.rate.den));
  const frames = Math.max(SHORTEST, Math.min(most, room));
  const spare = Math.max(0, shot.frames - usedFrames(film, video, frames, 100));
  return {
    id: nextId(film),
    video: shot.video,
    shot: shot.id,
    from: shot.from + Math.floor(spare / 2),
    frames,
    percent: 100,
    ramp: 'none',
    motion: 'none',
    effect: 'none',
    effectPart: null,
    transition: 'none',
    transitionFrames: 0,
    look: 'none',
    adjust: NO_ADJUST,
    protected: true,
  };
}

export function insert(film: Film, clip: Clip, at: number): Film {
  const clips = [...film.clips];
  clips.splice(Math.min(clips.length, Math.max(0, at)), 0, clip);
  return { ...film, clips };
}

/** Put another shot in place of a clip and keep its length where possible. */
export function replace(film: Film, id: string, shot: Shot, video: Video): Film {
  return withClip(film, id, (clip) => {
    const next = clipOf(film, shot, video, clip.frames);
    return {
      ...clip,
      video: next.video,
      shot: next.shot,
      from: next.from,
      frames: next.frames,
      percent: 100,
      ramp: 'none',
    };
  });
}

/** Another speed keeps the start and the part of the video, so the length changes. */
export function setSpeed(film: Film, id: string, percent: number, video: Video): Film {
  return withClip(film, id, (clip) => {
    const used = usedFrames(film, video, clip.frames, clip.percent);
    const frames = Math.floor(
      (used * 100 * film.rate.num * video.rate.den) / (percent * video.rate.num * film.rate.den),
    );
    const now = { ...clip, percent, frames: Math.max(SHORTEST, frames) };
    const part = clip.effectPart;
    if (!part) return now;
    // The same pictures come sooner or later.
    const at = (frame: number) => Math.round((frame * now.frames) / clip.frames);
    const from = at(part.from);
    return { ...now, effectPart: { from, frames: at(part.from + part.frames) - from } };
  });
}

/** Slowest speed that still has a new picture for every frame of the film. */
export function slowest(film: Film, video: Video): number {
  return Math.min(
    100,
    Math.ceil((100 * film.rate.num * video.rate.den) / (video.rate.num * film.rate.den) / 5) * 5,
  );
}

export function change(film: Film, id: string, values: Partial<Clip>): Film {
  return withClip(film, id, (clip) => ({ ...clip, ...values }));
}

/** Clips with new colours of their own. */
export function recolour(film: Film, colours: { clip: string; adjust: Clip['adjust'] }[]): Film {
  const by = new Map(colours.map((c) => [c.clip, c.adjust]));
  return { ...film, clips: film.clips.map((c) => (by.has(c.id) ? { ...c, adjust: by.get(c.id)! } : c)) };
}

/** The same change of several clips. */
export function changeAll(film: Film, ids: string[], values: Partial<Clip>): Film {
  return firstPlain({ ...film, clips: film.clips.map((c) => (ids.includes(c.id) ? tidy({ ...c, ...values }) : c)) });
}

const firstPlain = (film: Film): Film => ({ ...film, clips: firstWithoutTransition(film.clips) });

const PLACES: TitlePlace[] = ['center', 'lower_center', 'lower_left', 'upper_left'];

/** Two titles may be seen together, but not on the same spot. A title that
 * would lie on another one moves to a free place; null when there is none. */
function placeFor(titles: Title[], title: Title): Title | null {
  const free = (place: TitlePlace) =>
    !titles.some(
      (t) =>
        t.id !== title.id && t.place === place && t.at < title.at + title.frames && title.at < t.at + t.frames,
    );
  const place = [title.place, ...PLACES].find(free);
  return place ? { ...title, place } : null;
}

/** A title that arrives this way: its keys are heard as soon as it is typed,
 * until somebody turns them off. */
export const arriving = (title: Title, animation: TitleAnimation): Pick<Title, 'animation' | 'keys'> => ({
  animation,
  keys: animation === 'typing' && (title.keys || title.animation !== 'typing'),
});

export function changeTitle(film: Film, id: string, values: Partial<Title>): Film {
  const old = film.titles.find((t) => t.id === id);
  if (!old) return film;
  const end = filmFrames(film);
  const next = { ...old, ...values, protected: true };
  const frames = Math.min(end, Math.max(SHORTEST_TITLE, next.frames));
  const placed = placeFor(film.titles, { ...next, frames, at: Math.min(end - frames, Math.max(0, next.at)) });
  return placed ? { ...film, titles: film.titles.map((t) => (t.id === id ? placed : t)) } : film;
}

/** Titles stay inside a film that got shorter; without a film there are none. */
export function keepTitlesInside(film: Film): Film {
  const end = filmFrames(film);
  if (film.titles.every((t) => t.at + t.frames <= end)) return film;
  const titles: Title[] = [];
  for (const t of film.titles) {
    const frames = Math.min(t.frames, end);
    const placed = frames >= SHORTEST_TITLE && placeFor(titles, { ...t, frames, at: Math.min(t.at, end - frames) });
    if (placed) titles.push(placed);
  }
  return { ...film, titles };
}

export function addTitle(
  film: Film,
  at: number,
  style: TitleStyle,
  animation: TitleAnimation = 'own',
  more: Partial<Title> = {},
): { film: Film; id: string } | null {
  const end = filmFrames(film);
  const seconds = more.decor === 'credits' ? 7 : more.decor && more.decor !== 'none' ? 5 : 3.5;
  const frames = Math.min(end, more.frames ?? Math.round((seconds * film.rate.num) / film.rate.den));
  if (frames < SHORTEST_TITLE) return null;
  const title = placeFor(film.titles, {
    id: nextId(film),
    text: 'Nový nápis',
    subtitle: '',
    style,
    place: style === 'caption' ? 'lower_left' : 'center',
    spot: null,
    decor: 'none',
    note: '',
    rows: [],
    animation,
    keys: animation === 'typing',
    font: '',
    size: 100,
    color: 'white',
    ...more,
    at: Math.max(0, Math.min(at, end - frames)),
    frames,
    protected: true,
  });
  return title && { film: { ...film, titles: [...film.titles, title] }, id: title.id };
}

/** Where the high point of the music lies best, as a part of the film. */
const HIGH_POINT = 0.62;

/** Latest millisecond of the track where a film this long may start. */
export const latestStart = (track: Track, length: number) => Math.max(0, Math.round(track.milliseconds - length));

/** A track this much longer than the film was made for it, in milliseconds. */
const MADE_FOR = 4000;

/** The bar from which the track suits a film of `length` milliseconds: its high
 * point falls into the film and it does not end too early. `high` is where the
 * film has its best shot, when that is known. */
export function startIn(track: Track, length: number, high = length * HIGH_POINT): number {
  // Nothing to suit yet: the film comes later.
  if (length <= 0) return 0;
  const latest = latestStart(track, length);
  const aim = track.peak - high;
  // Every part of it has its place in the film, which a later start would
  // only spoil.
  if (latest > 0 && latest < MADE_FOR && (Math.abs(aim) < 600 || aim < 0 || aim > latest + 1000)) return 0;
  const wanted = Math.min(latest, Math.max(0, aim));
  const bars = track.beats.filter((ms, i) => (i - track.firstBar) % 4 === 0 && ms <= latest);
  return Math.round(bars.reduce((best, ms) => (Math.abs(ms - wanted) < Math.abs(best - wanted) ? ms : best), bars[0] ?? wanted));
}

/** What was copied, to be put anywhere in the same film. */
export interface Copied {
  clips: Clip[];
  titles: Title[];
  sounds: FilmSound[];
  graphics: Graphic[];
}

export function copyOf(film: Film, ids: string[]): Copied | null {
  const clips = film.clips.filter((c) => ids.includes(c.id));
  const titles = film.titles.filter((t) => ids.includes(t.id));
  const sounds = film.sounds.filter((s) => ids.includes(s.id));
  const graphics = film.graphics.filter((g) => ids.includes(g.id));
  return clips.length + titles.length + sounds.length + graphics.length > 0 ? { clips, titles, sounds, graphics } : null;
}

/** Clips go before the `gap`th clip, titles begin at `at`. Sounds and graphics
 * need to know what the film shows, see `pasteSounds` and `copiedGraphic`. */
export function paste(film: Film, copied: Copied, gap: number, at: number): { film: Film; ids: string[] } {
  let next = film;
  const ids: string[] = [];
  copied.clips.forEach((clip, i) => {
    const id = nextId(next);
    ids.push(id);
    next = insert(next, { ...clip, id, protected: true }, gap + i);
  });
  const first = Math.min(...copied.titles.map((t) => t.at));
  const end = filmFrames(next);
  for (const title of copied.titles) {
    const frames = Math.min(title.frames, end);
    const wanted = { ...title, id: nextId(next), protected: true, frames, at: Math.max(0, Math.min(at + title.at - first, end - frames)) };
    const placed = frames >= SHORTEST_TITLE && placeFor(next.titles, wanted);
    if (!placed) continue;
    ids.push(placed.id);
    next = { ...next, titles: [...next.titles, placed] };
  }
  return { film: firstPlain(next), ids };
}
