// What a person does with moving graphics: put them into the film, onto a
// place of the picture, and elsewhere.

import { SPOTS } from '../player/draw.ts';
import type { Point } from '../player/draw.ts';
import { atFrame, Lens, placingAt, shownAt, spansOf } from '../player/graphics.ts';
import type { Span } from '../player/graphics.ts';
import { filmFrames, milliseconds, musicSpan, sourceFrame, toFrames } from './model.ts';
import type { Clip, Film, Rate, Graphic, GraphicKind, GraphicPlace, Spot, Video } from './model.ts';

type FindVideo = (id: number) => Video | undefined;

export const WHOLE = 10_000;
export const LEAST_REACH = 100;
export const MOST_REACH = 6000;

/** Whether a kind marks something in the picture, or stands on the screen. */
export const marksPlace = (kind: GraphicKind) => SPOTS[kind][0] > 0;
/** Whether it can get more places, like a path. */
export const growsPlaces = (kind: GraphicKind) => SPOTS[kind][1] > 2;
/** Whether its size around a place can be chosen. */
export const hasReach = (kind: GraphicKind) => kind === 'circle' || kind === 'target' || kind === 'spotlight';
export const hasText = (kind: GraphicKind) => kind !== 'progress';

/** Where the places are on the screen when it is put into the film, in
 * hundredths of its width and height. */
const FIRST_PLACES: Partial<Record<GraphicKind, Point[]>> = {
  box: [
    [36, 34],
    [64, 66],
  ],
  route: [
    [24, 74],
    [42, 56],
    [58, 60],
    [76, 38],
  ],
  area: [
    [32, 36],
    [66, 32],
    [74, 64],
    [28, 70],
  ],
  distance: [
    [28, 56],
    [72, 56],
  ],
  height: [
    [50, 80],
    [50, 26],
  ],
};
const MIDDLE: Point[] = [[50, 52]];

export interface FirstLook {
  text: string;
  subtitle?: string;
  style?: Graphic['style'];
  color?: Graphic['color'];
  seconds: number;
}

/** How each looks when nobody changed it yet. */
export const FIRST_LOOK: Record<GraphicKind, FirstLook> = {
  label: { text: 'Náš dom', color: 'gold', seconds: 4 },
  pin: { text: 'Sme tu', color: 'red', seconds: 4 },
  beacon: { text: '', color: 'sky', seconds: 4 },
  bubble: { text: 'Ahoj!', seconds: 3.5 },
  arrow: { text: 'Pozri sem', color: 'gold', seconds: 4 },
  circle: { text: '', color: 'red', seconds: 4 },
  target: { text: 'Cieľ', style: 'bold', color: 'mint', seconds: 4 },
  box: { text: 'Nová strecha', color: 'gold', seconds: 4 },
  spotlight: { text: '', seconds: 4 },
  route: { text: 'Cieľ', color: 'coral', seconds: 6 },
  area: { text: 'Pozemok', subtitle: '850 m²', color: 'sky', seconds: 5 },
  distance: { text: '350 m', seconds: 4 },
  height: { text: '120 m', subtitle: 'nad zemou', style: 'bold', color: 'gold', seconds: 4 },
  bar: { text: 'Názov miesta', subtitle: 'obec, rok', color: 'gold', seconds: 5 },
  counter: { text: '1 250 m', subtitle: 'nad morom', style: 'bold', seconds: 4 },
  viewfinder: { text: 'Dron', subtitle: '4K', seconds: 5 },
  frame: { text: 'Leto 2026', style: 'cinematic', seconds: 6 },
  confetti: { text: '', style: 'bold', seconds: 5 },
  progress: { text: '', color: 'gold', seconds: 3600 },
};

const spotOf = ([x, y]: Point): Spot => {
  const share = (v: number) => Math.round(Math.min(9, Math.max(-9, v)) * WHOLE);
  return { x: share(x), y: share(y) };
};
const onCanvas = ([x, y]: Point): Point => [x * 1920, y * 1080];

const nextGraphicId = (film: Film) => `g${Math.max(0, ...film.graphics.map((g) => Number(g.id.slice(1)))) + 1}`;

/** The frame of the video that ends what plays up to a frame of the clip, so
 * that the frame before is still seen and this one is not. */
function endAt(clip: Clip, local: number, rate: Rate, of: Rate): number {
  const end = sourceFrame(clip, local, rate, of);
  const whole = Math.floor(end + 0.01);
  return whole > sourceFrame(clip, local - 1, rate, of) ? whole : Math.ceil(end);
}

/** Ties places on the screen to what the film shows there, or to the time of
 * the film when that is a ready-made part. */
function tied(film: Film, video: FindVideo, frame: number, frames: number, places: Point[], marks: boolean): Pick<Graphic, 'spots' | 'place'> {
  const shown = shownAt(film, video, frame);
  const clip = shown && film.clips[shown.index];
  const source = clip && video(clip.video);
  const spots = places.map(spotOf);
  if (!marks || !shown || !clip || source?.role !== 'footage') {
    const music = musicSpan(film, video);
    const at = Math.max(0, Math.round(milliseconds(frame - music.from, film.rate)));
    return { spots, place: { kind: 'film', at, length: Math.max(1, Math.round(milliseconds(frames, film.rate))) } };
  }
  const local = Math.min(clip.frames, frame - shown.start + frames);
  const from = Math.max(0, Math.floor(shown.frame));
  const to = Math.max(from + 1, endAt(clip, local, film.rate, source.rate));
  const lens = new Lens(film, video, frame, []);
  const there = places.map((p) => spotOf(lens.back(onCanvas(p))));
  return { spots: there, place: { kind: 'shot', video: clip.video, from, to, keys: [{ frame: from, spots: there, zoom: 1000 }] } };
}

/** By then a graphic has arrived, in seconds. */
const ARRIVED = 1.5;

/** The frame of its span at which a graphic is there with everything. */
export const shownFrame = (film: Film, { first, count }: Pick<Span, 'first' | 'count'>) =>
  first + Math.min(toFrames(ARRIVED, film.rate), Math.floor(count / 2));

/** A new graphic, not in the film yet. It comes a little earlier, so that it
 * is already there in the frame the person looks at. */
export function newGraphic(film: Film, video: FindVideo, kind: GraphicKind, frame: number): Graphic | null {
  const total = filmFrames(film);
  const here = shownAt(film, video, Math.min(frame, total - 1));
  if (!here) return null;
  const { text, subtitle = '', style = 'caption', color = 'white', seconds } = FIRST_LOOK[kind];
  const marks = marksPlace(kind);
  const places = marks ? (FIRST_PLACES[kind] ?? MIDDLE).map(([x, y]): Point => [x / 100, y / 100]) : [];
  const wanted = toFrames(seconds, film.rate);
  const early = Math.max(0, frame - toFrames(ARRIVED, film.rate));
  const made = {
    id: nextGraphicId(film),
    kind,
    text,
    subtitle,
    style,
    font: '',
    size: 100,
    color,
    reach: 600,
    protected: true,
  };
  if (kind === 'progress') return { ...made, ...tied(film, video, musicSpan(film, video).from, total, places, false) };
  if (!marks) return { ...made, ...tied(film, video, Math.min(early, total - Math.min(wanted, total)), wanted, places, false) };
  // A mark belongs to the shot the person looks at.
  const cut = here.start + film.clips[here.index]!.transitionFrames;
  const graphic = { ...made, ...tied(film, video, Math.max(cut, early), wanted, places, true) };
  return isHeld(graphic) ? placedAt(film, video, graphic, Math.min(frame, total - 1), places) : graphic;
}

export function putGraphic(film: Film, graphic: Graphic): Film {
  const known = film.graphics.some((g) => g.id === graphic.id);
  return { ...film, graphics: known ? film.graphics.map((g) => (g.id === graphic.id ? graphic : g)) : [...film.graphics, graphic] };
}

export function changeGraphic(film: Film, id: string, values: Partial<Omit<Graphic, 'id' | 'kind' | 'place' | 'spots'>>): Film {
  return { ...film, graphics: film.graphics.map((g) => (g.id === id ? { ...g, protected: true, ...values } : g)) };
}

/** An edit was made on `seen`, the film `was` with graphics that still wait for
 * their place. They stay out of the film; `changed` tells what became of them,
 * null when they were taken away. No film when nothing else was edited. */
export function withoutWaiting(was: Film, seen: Film, next: Film, waiting: readonly Graphic[]): { film: Film | null; changed: Map<string, Graphic | null> } {
  const changed = new Map<string, Graphic | null>();
  if (waiting.length === 0) return { film: next, changed };
  for (const graphic of waiting) {
    const now = next.graphics.find((g) => g.id === graphic.id) ?? null;
    if (now !== graphic) changed.set(graphic.id, now);
  }
  const old = (id: string) => was.graphics.find((g) => g.id === id);
  const graphics = next.graphics.flatMap((g) => (waiting.some((w) => w.id === g.id) ? (old(g.id) ?? []) : g));
  const same =
    graphics.length === was.graphics.length &&
    graphics.every((g, i) => g === was.graphics[i]) &&
    (Object.keys(next) as (keyof Film)[]).every((key) => key === 'graphics' || next[key] === seen[key]);
  return { film: same ? null : { ...next, graphics }, changed };
}

/** Whether it goes with the picture. */
export const isHeld = ({ place }: Graphic) => place.kind === 'shot' && place.keys.length > 0;

/** Whether both mark the same spots of the same part of a video. */
export const isSamePlace = (a: Graphic, b: Graphic) =>
  a.place.kind === 'shot' &&
  b.place.kind === 'shot' &&
  a.place.video === b.place.video &&
  a.place.from === b.place.from &&
  a.place.to === b.place.to &&
  a.spots.length === b.spots.length &&
  a.spots.every((s, i) => s.x === b.spots[i]!.x && s.y === b.spots[i]!.y);

/** Whether its places are not known for all of its time. */
export function needsHold({ place }: Graphic, source: Video | undefined): boolean {
  if (place.kind !== 'shot' || place.keys.length === 0) return false;
  const last = Math.min(place.to, source?.frames ?? place.to) - 1;
  // Not every frame of a fast video is looked at.
  return place.from < place.keys[0]!.frame || last > place.keys.at(-1)!.frame + 4;
}

/** Its places on the screen in one frame, in shares. */
function seenAt(film: Film, video: FindVideo, graphic: Graphic, frame: number): Point[] {
  const span = { graphic, first: frame, count: 1 };
  return placingAt(span, film, video, [], frame).places.map(([x, y]): Point => [x / 1920, y / 1080]);
}

/** Put places onto points of the screen, in shares, as seen at a frame of the
 * film. The rest of its time has to be found out again. */
export function placedAt(film: Film, video: FindVideo, graphic: Graphic, frame: number, places: Point[]): Graphic {
  const { place } = graphic;
  const shown = shownAt(film, video, frame);
  if (place.kind !== 'shot' || place.keys.length === 0 || !shown) return { ...graphic, protected: true, spots: places.map(spotOf) };
  const lens = new Lens(film, video, frame, []);
  const spots = places.map((p) => spotOf(lens.back(onCanvas(p))));
  const { zoom } = atFrame(place.keys, shown.frame);
  const key = { frame: Math.max(0, Math.floor(shown.frame + 0.001)), spots, zoom: Math.round(zoom * 1000) };
  return { ...graphic, protected: true, spots, place: { ...place, keys: [key] } };
}

/** Move one place, or all of them when `index` is null and the first goes to
 * the point. */
export function moveSpot(film: Film, video: FindVideo, graphic: Graphic, frame: number, index: number | null, to: Point): Graphic {
  const now = seenAt(film, video, graphic, frame);
  const first = now[0];
  const places =
    index === null && first
      ? now.map(([x, y]): Point => [x + to[0] - first[0], y + to[1] - first[1]])
      : now.map((p, i) => (i === index ? to : p));
  return placedAt(film, video, graphic, frame, places);
}

/** The second place that the drawing chose itself becomes a real one. */
export function pullSecond(film: Film, video: FindVideo, graphic: Graphic, frame: number, to: Point): Graphic {
  return placedAt(film, video, graphic, frame, [...seenAt(film, video, graphic, frame).slice(0, 1), to]);
}

/** One more place at the end of a path or on the longest side of an area. */
export function addSpot(film: Film, video: FindVideo, graphic: Graphic, frame: number): Graphic {
  const now = seenAt(film, video, graphic, frame);
  if (now.length >= SPOTS[graphic.kind][1]) return graphic;
  const far = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const half = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const sides = now.map((a, i) => ({ i, long: far(a, now[(i + 1) % now.length]!) }));
  // A path is not closed.
  if (graphic.kind === 'route') sides.pop();
  const { i } = sides.reduce((a, b) => (b.long > a.long ? b : a));
  return placedAt(film, video, graphic, frame, [...now.slice(0, i + 1), half(now[i]!, now[(i + 1) % now.length]!), ...now.slice(i + 1)]);
}

export function dropSpot(film: Film, video: FindVideo, graphic: Graphic, frame: number): Graphic {
  const now = seenAt(film, video, graphic, frame);
  return now.length <= SPOTS[graphic.kind][0] ? graphic : placedAt(film, video, graphic, frame, now.slice(0, -1));
}

/** Whether a mark goes with the picture or stands on the screen. */
export function holdPlace(film: Film, video: FindVideo, span: Span, frame: number, held: boolean): Graphic {
  const { graphic } = span;
  const inside = Math.min(span.first + span.count - 1, Math.max(span.first, frame));
  const places = seenAt(film, video, graphic, inside);
  if (!held) {
    const place: GraphicPlace = graphic.place.kind === 'shot' ? { ...graphic.place, keys: [] } : graphic.place;
    return { ...graphic, protected: true, spots: places.map(spotOf), place };
  }
  if (graphic.place.kind === 'film') return { ...graphic, protected: true, ...tied(film, video, span.first, span.count, places, true) };
  const keyed = { ...graphic, place: { ...graphic.place, keys: [{ frame: graphic.place.from, spots: graphic.spots, zoom: 1000 }] } };
  return placedAt(film, video, keyed, inside, places);
}

/** Let it begin at another frame of the film. In the same shot it stays on its
 * place; elsewhere it stays where it was on the screen. */
export function moveGraphic(film: Film, video: FindVideo, span: Span, first: number): Graphic {
  const { graphic } = span;
  const { place } = graphic;
  const at = Math.max(0, Math.min(first, filmFrames(film) - 1));
  if (place.kind === 'film') {
    const by = milliseconds(at - span.first, film.rate);
    return { ...graphic, protected: true, place: { ...place, at: Math.max(0, Math.round(place.at + by)) } };
  }
  const shown = shownAt(film, video, at);
  const long = place.to - place.from;
  if (shown && film.clips[shown.index]?.video === place.video) {
    const from = Math.max(0, Math.round(shown.frame));
    return { ...graphic, protected: true, place: { ...place, from, to: from + long } };
  }
  const moved = { ...graphic, protected: true, ...tied(film, video, at, span.count, seenAt(film, video, graphic, span.first), true) };
  if (place.keys.length > 0 || moved.place.kind !== 'shot') return moved;
  return { ...moved, spots: graphic.spots, place: { ...moved.place, keys: [] } };
}

/** Shortest time a graphic is seen, in frames of the film. */
export const SHORTEST_GRAPHIC = 15;

/** Pull one of its ends to another frame of the film. */
export function stretchGraphic(film: Film, video: FindVideo, span: Span, side: 'start' | 'end', to: number): Graphic {
  const { graphic, first, count } = span;
  const { place } = graphic;
  const end = first + count;
  const at = side === 'start' ? Math.min(end - SHORTEST_GRAPHIC, Math.max(0, to)) : Math.max(first + SHORTEST_GRAPHIC, to);
  const by = side === 'start' ? at - first : at - end;
  if (place.kind === 'film') {
    const ms = Math.round(milliseconds(by, film.rate));
    const next = side === 'start' ? { ...place, at: Math.max(0, place.at + ms), length: place.length - ms } : { ...place, length: place.length + ms };
    return { ...graphic, protected: true, place: next };
  }
  // Frames of the video that pass there with one frame of the film.
  const here = shownAt(film, video, side === 'start' ? first : end - 1);
  const clip = here && film.clips[here.index];
  const source = video(place.video);
  if (!clip || !source) return graphic;
  const step = (clip.percent * source.rate.num * film.rate.den) / (100 * source.rate.den * film.rate.num);
  const move = Math.round(by * step);
  const next =
    side === 'start'
      ? { ...place, from: Math.max(0, Math.min(place.to - 1, place.from + move)) }
      : { ...place, to: Math.min(source.frames, Math.max(place.from + 1, Math.min(place.to, Math.ceil(here.frame + 1)) + move)) };
  return { ...graphic, protected: true, place: next };
}

/** A copy of it at a frame of the film, on the same part of the screen. */
export function copiedGraphic(film: Film, video: FindVideo, graphic: Graphic, from: Film, frame: number): Graphic {
  const span = spansOf({ ...from, graphics: [graphic] }, video)[0];
  const id = nextGraphicId(film);
  if (!span) return { ...graphic, id, protected: true };
  const places = seenAt(from, video, graphic, span.first);
  const made = { ...graphic, id, protected: true, ...tied(film, video, Math.min(frame, filmFrames(film) - 1), span.count, places, marksPlace(graphic.kind)) };
  if (made.place.kind === 'shot' && !isHeld(graphic)) return { ...made, spots: graphic.spots, place: { ...made.place, keys: [] } };
  return made;
}
