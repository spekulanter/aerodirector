// Where the moving graphics of the film are in every frame. The export finds
// the same (`crates/aero-render/src/graphics/mod.rs`); a test compares them.

import { filmFrames, musicSpan, seconds, sourceFrame, toFrames } from '../film/model.ts';
import type { Film, Graphic, GraphicKey, Spot, Video } from '../film/model.ts';
import type { Point } from './draw.ts';
import { hits, view } from './effects.ts';
import type { View } from './effects.ts';

/** Size of the canvas everything is measured on. */
export const CANVAS: Point = [1920, 1080];
const ASPECT = CANVAS[0] / CANVAS[1];
const WHOLE = 10_000;

/** Frames of the film in a row in which a graphic is seen. */
export interface Span {
  graphic: Graphic;
  first: number;
  count: number;
}

/** A graphic in one frame of the film. */
export interface Placing extends Span {
  places: Point[];
  reach: number;
  /** Seconds since it came. */
  at: number;
  length: number;
}

type FindVideo = (id: number) => Video | undefined;

export interface Shown {
  index: number;
  /** First frame of the clip in the film. */
  start: number;
  /** Frame of the video. */
  frame: number;
}

/** What the film shows at a frame. */
export function shownAt(film: Film, video: FindVideo, frame: number): Shown | null {
  let start = 0;
  for (const [index, clip] of film.clips.entries()) {
    if (frame < start + clip.frames) {
      const rate = video(clip.video)?.rate ?? film.rate;
      return { index, start, frame: sourceFrame(clip, frame - start, film.rate, rate) };
    }
    start += clip.frames;
  }
  return null;
}

/** All stretches of the film in which its graphics are seen. */
export function spansOf(film: Film, video: FindVideo): Span[] {
  const out: Span[] = [];
  const total = filmFrames(film);
  const music = musicSpan(film, video);
  for (const graphic of film.graphics) {
    const { place } = graphic;
    if (place.kind === 'film') {
      const first = music.from + toFrames(place.at / 1000, film.rate);
      const count = Math.min(total - first, Math.max(1, toFrames(place.length / 1000, film.rate)));
      if (count > 0) out.push({ graphic, first, count });
      continue;
    }
    let start = 0;
    let run: Span | null = null;
    let last: { frame: number; step: number } | null = null;
    for (const clip of film.clips) {
      if (clip.video === place.video) {
        const rate = video(clip.video)?.rate ?? film.rate;
        const shown = (local: number) => sourceFrame(clip, local, film.rate, rate);
        let open = false;
        // Under a transition two pictures are seen at once.
        for (let local = Math.min(clip.transitionFrames, clip.frames); local < clip.frames; local += 1) {
          const frame = shown(local);
          if (frame + 0.001 < place.from || frame >= place.to) {
            open = false;
            continue;
          }
          const now = start + local;
          const step = Math.max(1, Math.abs(shown(local + 1) - frame));
          // A clip cut in two plays on; its graphic does too.
          const goesOn =
            open ||
            (local === 0 && run !== null && last !== null && run.first + run.count === now && Math.abs(frame - last.frame - last.step) < 1.5 * last.step);
          if (run && goesOn) run.count += 1;
          else {
            run = { graphic, first: now, count: 1 };
            out.push(run);
          }
          last = { frame, step };
          open = true;
        }
      }
      start += clip.frames;
    }
  }
  return out;
}

const share = ({ x, y }: Spot): Point => [x / WHOLE, y / WHOLE];

/** The places between two keys, and how much bigger things look there. */
export function atFrame(keys: GraphicKey[], frame: number): { places: Point[]; zoom: number } {
  const after = keys.findIndex((k) => k.frame > frame);
  const next = keys[after < 0 ? keys.length - 1 : after]!;
  const near = keys[after < 0 ? keys.length - 1 : Math.max(0, after - 1)]!;
  const long = next.frame - near.frame;
  const p = long > 0 ? Math.min(1, Math.max(0, (frame - near.frame) / long)) : 0;
  const mix = (a: number, b: number) => a + (b - a) * p;
  const places = near.spots.map((spot, i): Point => {
    const [a, b] = [share(spot), share(next.spots[i]!)];
    return [mix(a[0], b[0]), mix(a[1], b[1])];
  });
  return { places, zoom: mix(near.zoom, next.zoom) / 1000 };
}

/** What the digital camera of the clip on screen sees. */
function cameraAt(film: Film, { index, start }: Shown, frame: number, beats: readonly number[]): View {
  const clip = film.clips[index]!;
  const next = film.clips[index + 1];
  const frames = clip.frames + (next ? Math.min(next.transitionFrames, next.frames) : 0);
  const local = frame - start;
  const beat = hits(beats, start, frames, film.rate).findLast((hit) => hit <= local);
  return view({
    motion: clip.motion,
    effect: clip.effect,
    part: local / Math.max(1, frames - 1),
    seconds: seconds(local, film.rate),
    length: seconds(Math.max(1, frames - 1), film.rate),
    beat: beat === undefined ? null : seconds(local - beat, film.rate),
  });
}

/** How the picture of a video lies on the canvas. */
function fitted(video: Video | undefined): { size: Point; start: Point } {
  const [w, h] = video && video.width > 0 && video.height > 0 ? [video.width, video.height] : CANVAS;
  const scale = Math.min(CANVAS[0] / w, CANVAS[1] / h);
  const size: Point = [w * scale, h * scale];
  return { size, start: [(CANVAS[0] - size[0]) / 2, (CANVAS[1] - size[1]) / 2] };
}

function turned([x, y]: Point, by: number): Point {
  if (by === 0) return [x, y];
  const [sin, cos] = [Math.sin(by), Math.cos(by)];
  return [cos * x - sin * y, sin * x + cos * y];
}

/** From the picture of the video, in shares, to the canvas. */
export class Lens {
  private readonly camera: View;
  private readonly fit: { size: Point; start: Point };

  constructor(film: Film, video: FindVideo, frame: number, beats: readonly number[]) {
    const shown = shownAt(film, video, frame);
    this.camera = shown ? cameraAt(film, shown, frame, beats) : { window: [0, 0, 1, 1], turn: 0 };
    this.fit = fitted(shown ? video(film.clips[shown.index]!.video) : undefined);
  }

  see([x, y]: Point): Point {
    const { size, start } = this.fit;
    const [left, top, width, height] = this.camera.window;
    const [a, b] = turned(
      [
        (((start[0] + x * size[0]) / CANVAS[0] - left - width / 2) / width) * ASPECT,
        ((start[1] + y * size[1]) / CANVAS[1] - top - height / 2) / height,
      ],
      this.camera.turn,
    );
    return [(a / ASPECT + 0.5) * CANVAS[0], (b + 0.5) * CANVAS[1]];
  }

  /** The other way: which place of the picture is under a point of the canvas. */
  back([x, y]: Point): Point {
    const { size, start } = this.fit;
    const [left, top, width, height] = this.camera.window;
    const [a, b] = turned([(x / CANVAS[0] - 0.5) * ASPECT, y / CANVAS[1] - 0.5], -this.camera.turn);
    return [
      (((a / ASPECT) * width + left + width / 2) * CANVAS[0] - start[0]) / size[0],
      ((b * height + top + height / 2) * CANVAS[1] - start[1]) / size[1],
    ];
  }

  /** Length on the canvas of a share of the picture's width. */
  long(value: number): number {
    return (value * this.fit.size[0]) / this.camera.window[2];
  }
}

/** Where a graphic is at a frame inside its span. */
export function placingAt(span: Span, film: Film, video: FindVideo, beats: readonly number[], frame: number): Placing {
  const { graphic } = span;
  const { place } = graphic;
  const still = {
    places: graphic.spots.map((s): Point => [share(s)[0] * CANVAS[0], share(s)[1] * CANVAS[1]]),
    reach: (graphic.reach / WHOLE) * CANVAS[0],
  };
  const time = { at: seconds(frame - span.first, film.rate), length: seconds(span.count, film.rate) };
  if (place.kind === 'film' || place.keys.length === 0) return { ...span, ...still, ...time };
  const shown = shownAt(film, video, frame);
  if (!shown) return { ...span, ...still, ...time };
  const lens = new Lens(film, video, frame, beats);
  const { places, zoom } = atFrame(place.keys, shown.frame);
  return { ...span, places: places.map((p) => lens.see(p)), reach: lens.long((graphic.reach / WHOLE) * zoom), ...time };
}
