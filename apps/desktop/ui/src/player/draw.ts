// What each moving graphic looks like at one moment. The export draws the same
// shapes (`crates/aero-render/src/graphics/draw.rs`); a test compares the two,
// so a change here belongs there too.
//
// Lengths are pixels of a canvas whose short side is 1080, times are seconds.

import type { GraphicKind, TitleStyle } from '../film/model.ts';
import { FONTS } from '../film/titles.ts';
import table from './widths.json' with { type: 'json' };

export type Point = readonly [number, number];
export type Ring = Point[];
export type Rgb = readonly [number, number, number];
export type Align = 'left' | 'middle' | 'right';

export const WHITE: Rgb = [252, 250, 246];
export const DARK: Rgb = [18, 20, 24];
export const BLACK: Rgb = [0, 0, 0];
const RED: Rgb = [255, 59, 48];

/** The soft shadow under shapes. */
export const SHADOW = 0.5;
export const SHADOW_BLUR = 7;
/** The dark glow around letters. */
export const GLOW = 0.55;

export interface Shape {
  /** Closed outlines that belong together. Those running the other way round
   * are holes. */
  rings: Ring[];
  color: Rgb;
  opacity: number;
  /** How soft the edge is. */
  blur: number;
  /** Whether a soft shadow lies under it. */
  shadow: boolean;
}

export interface Words {
  text: string;
  font: string;
  /** Size of the em square. */
  size: number;
  spacing: number;
  /** Left end, middle or right end of the foot of the letters. */
  at: Point;
  align: Align;
  color: Rgb;
  opacity: number;
  /** How strong the dark glow is that keeps it readable. Letters may be clear
   * and only their glow be seen. */
  glow: number;
  /** Only what is inside is seen: left, top, right, bottom. */
  window: readonly [number, number, number, number] | null;
  /** Leaning to the right around `at`, in degrees. */
  turn: number;
}

export type Mark = Shape | Words;
export const isWords = (mark: Mark): mark is Words => 'text' in mark;

/** One way of writing. */
export interface Face {
  font: string;
  capitals: boolean;
  /** Fonts look differently big at the same size. */
  scale: number;
  /** Space between letters, in ems. */
  spacing: number;
}

const FACES = table.faces as Record<string, { em: number; rise: number; widths: number[] }>;
const LETTERS = new Map([...table.letters].map((c, i) => [c, i]));

/** Small texts and second lines. */
export const PLAIN: Face = { font: 'Barlow Medium', capitals: false, scale: 1, spacing: 0.01 };

export function faceOf(style: TitleStyle, font: string): Face {
  if (font) {
    const scale = FONTS[font]?.scale ?? 100;
    return { font, capitals: false, scale: ((scale / 100) * (FACES[font]?.em ?? 0.78)) / 0.78, spacing: 0.01 };
  }
  if (style === 'cinematic') return { font: 'Marcellus', capitals: true, scale: 0.84, spacing: 0.12 };
  if (style === 'elegant') return { font: 'Gilda Display', capitals: false, scale: 1.02, spacing: 0.01 };
  if (style === 'bold') return { font: 'Bebas Neue', capitals: true, scale: 1.28, spacing: 0.025 };
  return PLAIN;
}

export const written = (face: Face, text: string) => (face.capitals ? text.toUpperCase() : text);

/** Width of a written text at this size of the em square. */
export function widthOf(face: Face, text: string, size: number): number {
  const widths = FACES[face.font]?.widths;
  let sum = 0;
  for (const c of text) {
    const at = LETTERS.get(c);
    const wide = at === undefined ? undefined : widths?.[at];
    sum += (wide === undefined ? 0.56 : wide / 1000) + face.spacing;
  }
  return sum * size;
}

/** How tall a subtitle file calls letters of this size: the glow follows it. */
export const tallOf = (font: string, size: number) => size / (FACES[font]?.em ?? 0.78);

/** A graphic at one moment. */
export interface Scene {
  kind: GraphicKind;
  text: string;
  subtitle: string;
  face: Face;
  /** 1 for the usual size. */
  size: number;
  color: Rgb;
  /** Half the width of a circle, corners or a light. */
  reach: number;
  places: Point[];
  canvas: Point;
  /** Since it came and until it goes. */
  at: number;
  length: number;
}

const TAU = Math.PI * 2;
export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const part = (value: number) => clamp(value, 0, 1);
/** Fast first, then slower. */
export const settle = (p: number) => 1 - (1 - part(p)) ** 3;
/** Slow at both ends. */
export const glide = (value: number) => {
  const p = part(value);
  return p * p * (3 - 2 * p);
};
/** Goes a little too far and comes back. */
const spring = (value: number) => {
  const p = part(value) - 1;
  return 1 + 2.70158 * p * p * p + 1.70158 * p * p;
};
/** Falls and jumps up again, lower each time. */
function bounce(value: number): number {
  const p = part(value);
  const [n, d] = [7.5625, 2.75];
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p - 1.5 / d) ** 2 + 0.75;
  if (p < 2.5 / d) return n * (p - 2.25 / d) ** 2 + 0.9375;
  return n * (p - 2.625 / d) ** 2 + 0.984375;
}
export const mix = (a: number, b: number, p: number) => a + (b - a) * p;
const between = (a: Point, b: Point, p: number): Point => [mix(a[0], b[0], p), mix(a[1], b[1], p)];
const far = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The same numbers from 0 to 1 every time, for things that look random. */
function chance(x: number, y: number): number {
  let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae3d);
  h ^= h >>> 13;
  return (h >>> 8) / 16777216;
}

export function areaOf(ring: Ring): number {
  let sum = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  });
  return sum / 2;
}
/** The outline running so that it is filled. */
const solid = (ring: Ring): Ring => (areaOf(ring) < 0 ? [...ring].reverse() : ring);
const hole = (ring: Ring): Ring => [...solid(ring)].reverse();

function oval(centre: Point, rx: number, ry: number): Ring {
  const steps = clamp(Math.trunc(Math.sqrt(Math.max(rx, ry, 1)) * 5), 16, 120);
  return Array.from({ length: steps }, (_, i): Point => {
    const turn = (TAU * i) / steps;
    return [centre[0] + rx * Math.cos(turn), centre[1] + ry * Math.sin(turn)];
  });
}
export const disc = (centre: Point, r: number) => solid(oval(centre, r, r));
export function band(centre: Point, r: number, wide: number): Ring[] {
  const rings = [disc(centre, r + wide / 2)];
  if (r > wide / 2) rings.push(hole(disc(centre, r - wide / 2)));
  return rings;
}
export const block = (left: number, top: number, right: number, bottom: number): Ring =>
  solid([
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ]);
function rounded(left: number, top: number, right: number, bottom: number, wanted: number): Ring {
  const r = Math.min(wanted, Math.abs(right - left) / 2, Math.abs(bottom - top) / 2);
  const corners: Point[] = [
    [right - r, bottom - r],
    [left + r, bottom - r],
    [left + r, top + r],
    [right - r, top + r],
  ];
  return solid(
    corners.flatMap(([x, y], i) =>
      Array.from({ length: 7 }, (_, step): Point => {
        const turn = (Math.PI / 2) * (i + step / 6);
        return [x + r * Math.cos(turn), y + r * Math.sin(turn)];
      }),
    ),
  );
}

/** A line through `points` as wide as said at each, with round ends. */
export function line(points: Point[], wide: (t: number) => number): Ring[] {
  const path: Point[] = [];
  for (const p of points) if (path.length === 0 || far(path.at(-1)!, p) > 0.05) path.push(p);
  const last = path.length - 1;
  if (last < 0) return [];
  if (last === 0) return [disc(path[0]!, wide(0) / 2)];
  const way = (a: Point, b: Point): Point => {
    const d = far(a, b);
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  };
  const one: Ring = [];
  const other: Ring = [];
  path.forEach((p, i) => {
    const before = way(path[Math.min(Math.max(0, i - 1), last - 1)]!, path[clamp(i, 1, last)]!);
    const after = way(path[Math.min(i, last - 1)]!, path[Math.min(i + 1, last)]!);
    let [x, y] = [before[0] + after[0], before[1] + after[1]];
    const size = Math.hypot(x, y);
    [x, y] = size < 0.2 ? after : [x / size, y / size];
    // Wider at a bend, so that the line keeps its width there.
    const bend = clamp(x * after[0] + y * after[1], 0.55, 1);
    const half = wide(i / last) / 2 / bend;
    one.push([p[0] - y * half, p[1] + x * half]);
    other.push([p[0] + y * half, p[1] - x * half]);
  });
  return [solid([...one, ...other.reverse()]), disc(path[0]!, wide(0) / 2), disc(path[last]!, wide(1) / 2)];
}
export const straight = (a: Point, b: Point, wide: number) => line([a, b], () => wide);

const lengthOf = (path: Point[]) => path.slice(1).reduce((sum, p, i) => sum + far(path[i]!, p), 0);

/** The first part of a path, `p` of its length. */
export function begun(path: Point[], p: number): Point[] {
  let left = lengthOf(path) * part(p);
  const out = [path[0]!];
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const long = far(a, b);
    if (left < long) {
      out.push(between(a, b, left / Math.max(long, 1e-9)));
      return out;
    }
    out.push(b);
    left -= long;
  }
  return out;
}

/** A soft curve through all points. */
function curved(points: Point[]): Point[] {
  const count = points.length;
  if (count < 3) return points;
  const at = (i: number) => points[clamp(i, 0, count - 1)]!;
  const out = [points[0]!];
  for (let i = 0; i < count - 1; i += 1) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let step = 1; step <= 12; step += 1) {
      const t = step / 12;
      const one = (n: 0 | 1) =>
        b[n] + 0.5 * t * (c[n] - a[n] + t * (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n] + t * (3 * (b[n] - c[n]) + d[n] - a[n])));
      out.push([one(0), one(1)]);
    }
  }
  return out;
}

/** A text whose first number has only got this far. `120 m` at a half is
 * `60 m`. */
export function counted(text: string, p: number): string {
  const letters = [...text];
  const digit = (i: number) => /^[0-9]$/.test(letters[i] ?? '');
  const start = letters.findIndex((_, i) => digit(i));
  if (start < 0) return text;
  const isGap = (i: number) => letters[i] === ' ' || letters[i] === '\u00a0';
  let end = start;
  let whole = 0;
  let spaced = false;
  while (digit(end) || (isGap(end) && digit(end + 1) && digit(end + 2) && digit(end + 3) && !digit(end + 4))) {
    if (digit(end)) whole = whole * 10 + Number(letters[end]);
    else spaced = true;
    end += 1;
  }
  let decimals = 0;
  let sign = ',';
  if ((letters[end] === ',' || letters[end] === '.') && digit(end + 1)) {
    sign = letters[end]!;
    end += 1;
    while (digit(end)) {
      whole = whole * 10 + Number(letters[end]);
      decimals += 1;
      end += 1;
    }
  }
  const now = Math.floor(whole * part(p) + 0.5);
  const tens = 10 ** decimals;
  const head = Math.floor(now / tens).toFixed(0);
  let number = spaced ? head.replace(/\B(?=(\d{3})+$)/g, ' ') : head;
  if (decimals > 0) number += sign + (now % tens).toFixed(0).padStart(decimals, '0');
  return letters.slice(0, start).join('') + number + letters.slice(end).join('');
}

export type Window = Words['window'];

export class Pen {
  readonly marks: Mark[] = [];
  /** Short graphics hurry. */
  readonly pace: number;
  /** How much of everything is left while it goes away. */
  left: number;
  /** Pixels of one unit of the design. */
  readonly unit: number;

  readonly scene: Scene;

  constructor(scene: Scene, pace = clamp(scene.length / 2.4, 0.25, 1), leaving = 0.4) {
    this.scene = scene;
    this.pace = pace;
    this.left = part((scene.length - scene.at) / (leaving * pace));
    this.unit = (scene.size * Math.min(scene.canvas[0], scene.canvas[1])) / 1080;
  }

  /** How far something is that starts at `from` and takes `long`. */
  since(from: number, long: number): number {
    return part((this.scene.at / this.pace - from) / long);
  }

  fill(rings: Ring[], color: Rgb, opacity: number) {
    this.paint(rings, color, opacity, 0, true);
  }

  /** The same in one colour for things far apart. */
  fillPieces(pieces: Ring[][], color: Rgb, opacity: number) {
    for (const piece of pieces) this.paint(piece, BLACK, opacity * SHADOW, SHADOW_BLUR, false);
    for (const piece of pieces) this.paint(piece, color, opacity, 0, false);
  }

  paint(rings: Ring[], color: Rgb, wanted: number, blur: number, shadow: boolean) {
    const opacity = wanted * this.left;
    if (opacity > 0.004 && rings.length > 0) this.marks.push({ rings, color, opacity, blur, shadow });
  }

  write(text: string, face: Face, size: number, at: Point, align: Align, opacity: number, window: Window = null) {
    this.letters(text, face, size, at, align, WHITE, true, opacity, window);
  }

  letters(text: string, face: Face, size: number, at: Point, align: Align, color: Rgb, glow: boolean, wanted: number, window: Window = null) {
    this.words(text, face, size, at, align, color, [wanted, glow ? wanted : 0], 0, window);
  }

  /** Letters as they are needed: how much of them and of their glow is seen,
   * and how much they lean to the right around `at`, in degrees. */
  words(
    text: string,
    face: Face,
    size: number,
    at: Point,
    align: Align,
    color: Rgb,
    shown: readonly [number, number],
    turn: number,
    window: Window,
  ) {
    const [opacity, glow] = [shown[0] * this.left, shown[1] * this.left];
    if (Math.max(opacity, glow) > 0.004 && text !== '' && size > 0.5) {
      const spacing = face.spacing * size;
      this.marks.push({ text: written(face, text), font: face.font, size, spacing, at, align, color, opacity, glow, window, turn });
    }
  }

  /** Size of the main text and its width, small enough for the picture. */
  main(wanted: number): [number, number] {
    const { face, text, canvas } = this.scene;
    const size = wanted * this.unit * face.scale;
    const wide = widthOf(face, written(face, text), size);
    const shrink = Math.min(1, (canvas[0] * 0.8) / Math.max(1, wide));
    return [size * shrink, wide * shrink];
  }

  second(wanted: number): [number, number] {
    const size = wanted * this.unit;
    const wide = widthOf(PLAIN, this.scene.subtitle, size);
    const shrink = Math.min(1, (this.scene.canvas[0] * 0.8) / Math.max(1, wide));
    return [size * shrink, wide * shrink];
  }

  /** Two lines under each other around the middle `x`. `foot` is that of the
   * first one. */
  centred(middle: number, foot: number, size: number, from: number) {
    const { text, subtitle, face } = this.scene;
    const [big, wide] = this.main(size);
    const [small, less] = this.second(size * 0.6);
    const x = this.inside(middle, Math.max(wide, less));
    const p = settle(this.since(from, 0.5));
    this.write(text, face, big, [x, foot + (1 - p) * 18 * this.unit], 'middle', p);
    const q = settle(this.since(from + 0.15, 0.5));
    this.write(subtitle, PLAIN, small, [x, text === '' ? foot : foot + small * 1.35], 'middle', q * 0.9);
  }

  /** A middle such that something this wide stays in the picture, as long as
   * its place does. */
  inside(x: number, wide: number): number {
    const edge = wide / 2 + 30;
    const width = this.scene.canvas[0];
    return x < 0 || x > width || edge * 2 > width ? x : clamp(x, edge, width - edge);
  }

  get hasWords(): boolean {
    return this.scene.text !== '' || this.scene.subtitle !== '';
  }

  get hasBoth(): boolean {
    return this.scene.text !== '' && this.scene.subtitle !== '';
  }
}

/** The usual second place of a graphic that has only the first: towards the
 * middle and up. */
export function usualSecond(kind: GraphicKind, at: Point, canvas: Point, unit: number): Point {
  const [x, y] = kind === 'bubble' ? [90, 190] : kind === 'arrow' ? [230, 170] : [110, 120];
  const right = at[0] < canvas[0] * 0.58 ? 1 : -1;
  const down = at[1] > canvas[1] * 0.3 ? -1 : 1;
  return [at[0] + x * unit * right, at[1] + y * unit * down];
}

/** The fewest and most places a kind needs; none for what stands on the
 * screen. */
export const SPOTS: Record<GraphicKind, readonly [number, number]> = {
  label: [1, 2],
  pin: [1, 1],
  beacon: [1, 1],
  bubble: [1, 2],
  arrow: [1, 2],
  circle: [1, 1],
  target: [1, 1],
  box: [2, 2],
  spotlight: [1, 1],
  route: [2, 12],
  area: [3, 12],
  distance: [2, 2],
  height: [2, 2],
  bar: [0, 0],
  counter: [0, 0],
  viewfinder: [0, 0],
  frame: [0, 0],
  confetti: [0, 0],
  progress: [0, 0],
};

/** Everything there is to paint at this moment. */
export function draw(scene: Scene): Mark[] {
  const pen = new Pen(scene);
  if (scene.places.length >= SPOTS[scene.kind][0]) KINDS[scene.kind](pen);
  return pen.marks;
}

const firstOf = (pen: Pen) => pen.scene.places[0]!;
const secondOf = (pen: Pen): Point =>
  pen.scene.places[1] ?? usualSecond(pen.scene.kind, firstOf(pen), pen.scene.canvas, pen.unit);

function label(pen: Pen) {
  const { unit: u, scene } = pen;
  const { color } = scene;
  const at = firstOf(pen);
  const elbow = secondOf(pen);
  const right = elbow[0] >= at[0];
  const way = right ? 1 : -1;
  const [big, wide] = pen.main(48);
  const [small, less] = pen.second(29);
  const long = Math.max(wide, less, 60 * u) + 10 * u;

  const pop = spring(pen.since(0, 0.4));
  pen.fill([disc(at, 7.5 * u * pop)], color, 1);
  pen.fill(band(at, 18 * u * pop, 4 * u), color, 1);
  const away = Math.max(1, far(at, elbow));
  const start = between(at, elbow, Math.min(1, (18 * u) / away));
  if (settle(pen.since(0.15, 0.4)) > 0) {
    const path = begun([start, elbow, [elbow[0] + way * long, elbow[1]]], settle(pen.since(0.15, 0.7)));
    pen.fill(line(path, () => 4 * u), color, 1);
  }
  const align = right ? 'left' : 'right';
  const x = elbow[0] + way * 5 * u;
  const [left, end] = right ? [x - 20, x + long + 40] : [x - long - 40, x + 20];
  const q = settle(pen.since(0.5, 0.5));
  let foot = elbow[1] - 14 * u;
  pen.write(scene.text, scene.face, big, [x, foot + (1 - q) * big * 1.3], align, q > 0 ? 1 : 0, [left, foot - big * 1.6, end, elbow[1] - 2 * u]);
  const r = settle(pen.since(0.65, 0.5));
  foot = elbow[1] + 12 * u + small * 0.78;
  pen.write(scene.subtitle, PLAIN, small, [x, foot - (1 - r) * small * 1.2], align, r > 0 ? 0.92 : 0, [left, elbow[1] + 2 * u, end, foot + small]);
}

function pin(pen: Pen) {
  const { unit: u } = pen;
  const { color } = pen.scene;
  const at = firstOf(pen);
  const fall = bounce(pen.since(0, 0.85));
  // A ring runs over the ground where it lands.
  const hit = pen.since(0.3, 0.9);
  if (hit > 0 && hit < 1) {
    const r = mix(8, 78, settle(hit)) * u;
    const wide = 5 * u * (1 - hit) + 1;
    pen.paint([solid(oval(at, r + wide, (r + wide) * 0.4)), hole(oval(at, r, r * 0.4))], color, (1 - hit) * 0.9, 0, false);
  }
  const near = 1 - (1 - fall) * 0.7;
  pen.paint([solid(oval(at, 26 * u * near, 9 * u * near))], BLACK, 0.45 * near, 5 * u, false);
  const tip: Point = [at[0], at[1] - (1 - fall) * 320 * u];
  const head: Point = [tip[0], tip[1] - 86 * u];
  const r = 38 * u;
  // From the head's sides in soft curves down to the tip.
  const ring: Ring = Array.from({ length: 25 }, (_, i): Point => {
    const turn = Math.PI * (0.85 + (1.3 * i) / 24);
    return [head[0] + r * Math.cos(turn), head[1] + r * Math.sin(turn)];
  });
  const [right, left] = [ring[24]!, ring[0]!];
  for (let i = 1; i < 8; i += 1) {
    const bend: Point = [tip[0] + 9 * u, tip[1] - 26 * u];
    ring.push(between(between(right, bend, i / 8), between(bend, tip, i / 8), i / 8));
  }
  ring.push(tip);
  for (let i = 1; i < 8; i += 1) {
    const bend: Point = [tip[0] - 9 * u, tip[1] - 26 * u];
    ring.push(between(between(tip, bend, i / 8), between(bend, left, i / 8), i / 8));
  }
  const shown = pen.since(0, 0.12);
  pen.fill([solid(ring), hole(disc(head, 15 * u))], color, shown);
  pen.paint([disc(head, 15 * u)], DARK, 0.75 * shown, 0, false);
  pen.centred(at[0], at[1] - 146 * u - (pen.hasBoth ? 36 * u : 0), 46, 0.55);
}

function beacon(pen: Pen) {
  const { unit: u } = pen;
  const { color, at: now } = pen.scene;
  const at = firstOf(pen);
  for (let i = 0; i < 3; i += 1) {
    let age = now / 2.1 - i / 3;
    if (age < 0) continue;
    age %= 1;
    const r = mix(12, 105, settle(age * 0.9)) * u;
    pen.paint(band(at, r, mix(8, 2, age) * u), color, (1 - age) ** 1.4 * 0.95, 0, true);
  }
  const beat = 1 + 0.12 * Math.sin((now * TAU) / 2.1);
  const pop = spring(pen.since(0, 0.4)) * beat;
  pen.paint([disc(at, 24 * u * pop)], color, 0.35, 8 * u, false);
  pen.fill([disc(at, 12 * u * pop)], color, 1);
  if (pen.hasWords) pen.centred(at[0], at[1] + 92 * u, 44, 0.35);
}

function bubble(pen: Pen) {
  const { unit: u, scene } = pen;
  const at = firstOf(pen);
  const [big, wide] = pen.main(42);
  const [small, less] = pen.second(27);
  const hasText = scene.text !== '';
  const inner = (hasText ? big * 0.74 : 0) + (scene.subtitle !== '' ? small * 0.74 : 0) + (pen.hasBoth ? 17 * u : 0);
  const half: Point = [Math.max(wide, less, 30 * u) / 2 + 30 * u, Math.max(inner, 20 * u) / 2 + 25 * u];
  const wanted = secondOf(pen);
  const centre: Point = [pen.inside(wanted[0], half[0] * 2), wanted[1]];
  const grow = spring(pen.since(0, 0.45));
  const sway = 3 * u * Math.sin(scene.at * 1.7);
  // It grows out of its place.
  const put = (p: Point): Point => [at[0] + (p[0] - at[0]) * grow, at[1] + (p[1] + sway - at[1]) * grow];
  const { color } = scene;
  const plate = rounded(centre[0] - half[0], centre[1] - half[1], centre[0] + half[0], centre[1] + half[1], 22 * u);
  const low = centre[0] - half[0] + 44 * u;
  const foot: Point = [
    clamp(at[0], low, Math.max(centre[0] + half[0] - 44 * u, low)),
    at[1] > centre[1] ? centre[1] + half[1] - 2 * u : centre[1] - half[1] + 2 * u,
  ];
  const away = Math.max(1, far(foot, at));
  const tip = between(at, foot, Math.min(1, (12 * u) / away));
  pen.fill([plate.map(put), solid([put([foot[0] - 17 * u, foot[1]]), put([foot[0] + 17 * u, foot[1]]), put(tip)])], color, 1);
  let line = centre[1] - inner / 2;
  if (hasText) {
    line += big * 0.74;
    pen.letters(scene.text, scene.face, big * grow, put([centre[0], line]), 'middle', DARK, false, 1);
    line += 17 * u;
  }
  pen.letters(scene.subtitle, PLAIN, small * grow, put([centre[0], line + small * 0.74]), 'middle', DARK, false, 0.75);
}

function arrow(pen: Pen) {
  const { unit: u } = pen;
  const at = firstOf(pen);
  const tail = secondOf(pen);
  const away = Math.max(1, far(at, tail));
  const way: Point = [(at[0] - tail[0]) / away, (at[1] - tail[1]) / away];
  // Bent upwards, like a throw.
  const side = way[0] >= 0 ? 1 : -1;
  const bend: Point = [(at[0] + tail[0]) / 2 + way[1] * side * away * 0.24, (at[1] + tail[1]) / 2 - way[0] * side * away * 0.24];
  const nudge = pen.since(0.9, 0.4) * 8 * u * Math.sin((pen.scene.at * TAU) / 1.3);
  const long = Math.max(1, far(bend, at));
  const into: Point = [(at[0] - bend[0]) / long, (at[1] - bend[1]) / long];
  const tip: Point = [at[0] - into[0] * 20 * u, at[1] - into[1] * 20 * u];
  const path = Array.from({ length: 29 }, (_, i): Point => {
    const t = i / 28;
    const p = between(between(tail, bend, t), between(bend, tip, t), t);
    return [p[0] + into[0] * nudge, p[1] + into[1] * nudge];
  });
  const p = settle(pen.since(0, 0.65));
  const rings = line(begun(path, p), (t) => mix(5, 10, t * p) * u);
  const head = settle(pen.since(0.4, 0.35));
  if (head > 0) {
    const end = path.at(-1)!;
    for (const turn of [0.5, -0.5]) {
      const [sin, cos] = [Math.sin(Math.PI + turn), Math.cos(Math.PI + turn)];
      const to: Point = [
        end[0] + (into[0] * cos - into[1] * sin) * 52 * u * head,
        end[1] + (into[0] * sin + into[1] * cos) * 52 * u * head,
      ];
      rings.push(...line([end, to], (t) => mix(10.5, 7, t) * u));
    }
  }
  pen.fill(rings, pen.scene.color, 1);
  if (pen.hasWords) {
    const foot = tail[1] <= at[1] ? tail[1] - 26 * u - (pen.hasBoth ? 36 * u : 0) : tail[1] + 56 * u;
    pen.centred(tail[0], foot, 48, 0.05);
  }
}

function circle(pen: Pen) {
  const { unit: u } = pen;
  const { reach: r, color } = pen.scene;
  const at = firstOf(pen);
  const p = glide(pen.since(0, 0.8));
  if (p > 0) {
    const path = Array.from({ length: 73 }, (_, i): Point => {
      const t = i / 72;
      const turn = -2.2 + t * TAU * 1.12;
      const off = 1 + 0.035 * Math.sin(2 * turn + 0.6) + 0.07 * t;
      return [at[0] + r * off * Math.cos(turn), at[1] + r * 0.86 * off * Math.sin(turn)];
    });
    pen.fill(line(begun(path, p), (t) => (5 + 4 * Math.sin(Math.PI * part(t * p))) * u), color, 1);
  }
  if (pen.hasWords) under(pen, at, r * 0.95, 48, 0.5);
}

/** A text below something, or above it when there is no room. */
function under(pen: Pen, at: Point, half: number, size: number, from: number) {
  const { unit: u } = pen;
  const low = at[1] + half + (size + 12) * u;
  const room = pen.hasBoth ? size * 0.9 * u : 0;
  const foot = low + room < pen.scene.canvas[1] * 0.96 ? low : at[1] - half - 22 * u - room;
  pen.centred(at[0], foot, size, from);
}

function target(pen: Pen) {
  const { unit: u } = pen;
  const { color, reach } = pen.scene;
  const at = firstOf(pen);
  const p = settle(pen.since(0, 0.55));
  const r = reach * mix(1.9, 1, p);
  const turn = (1 - p) * 0.8;
  // Locked: two short blinks.
  const since = pen.scene.at / pen.pace - 0.55;
  const blink = since >= 0 && since < 0.36 && Math.trunc(since / 0.09) % 2 === 1 ? 0.25 : 1;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const put = (x: number, y: number): Point => [at[0] + cos * x - sin * y, at[1] + sin * x + cos * y];
  const long = r * 0.42;
  const corners = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ] as const;
  pen.fill(
    corners.flatMap(([x, y]) => line([put(x * (r - long), y * r), put(x * r, y * r), put(x * r, y * (r - long))], () => 6 * u)),
    color,
    part(p * 3) * blink,
  );
  const cross = 9 * u;
  pen.fill(
    [
      ...straight([at[0] - cross, at[1]], [at[0] + cross, at[1]], 2.5 * u),
      ...straight([at[0], at[1] - cross], [at[0], at[1] + cross], 2.5 * u),
    ],
    color,
    settle(pen.since(0.4, 0.3)) * 0.9,
  );
  if (pen.hasWords) under(pen, at, reach, 42, 0.7);
}

function box(pen: Pen) {
  const { unit: u, scene } = pen;
  const { color } = scene;
  const [a, b] = [firstOf(pen), scene.places[1]!];
  const [left, right] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [top, bottom] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const p = glide(pen.since(0, 0.7));
  pen.paint([block(left, top, right, bottom)], color, 0.1 * settle(pen.since(0.4, 0.5)), 0, false);
  if (p > 0) {
    const corner: Point = [left, top];
    const end: Point = [right, bottom];
    pen.fill(
      [
        ...line(begun([corner, [right, top], end], p), () => 4.5 * u),
        ...line(begun([corner, [left, bottom], end], p), () => 4.5 * u),
      ],
      color,
      1,
    );
  }
  if (!pen.hasWords) return;
  const [big, wide] = pen.main(36);
  const [small, less] = pen.second(27);
  if (scene.text !== '') {
    const high = 54 * u;
    const [low, up] = top > high + 20 ? [top, top - high] : [top + high, top];
    const long = (wide + 32 * u) * settle(pen.since(0.45, 0.45));
    pen.fill([block(left - 2.2 * u, up, left + long, low)], color, 1);
    pen.letters(scene.text, scene.face, big, [left + 15 * u, (low + up) / 2 + big * 0.36], 'left', DARK, false, 1, [left - 4, up - 10, left + long, low + 10]);
  }
  const x = Math.min(left, scene.canvas[0] - less - 30);
  pen.write(scene.subtitle, PLAIN, small, [x, bottom + small * 1.3], 'left', settle(pen.since(0.65, 0.45)) * 0.92);
}

function spotlight(pen: Pen) {
  const [w, h] = pen.scene.canvas;
  const at = firstOf(pen);
  const { reach } = pen.scene;
  const r = reach * mix(2.6, 1, settle(pen.since(0, 1.1)));
  const out = 300;
  pen.paint([block(-out, -out, w + out, h + out), hole(disc(at, r))], BLACK, 0.66 * glide(pen.since(0, 0.9)), clamp(r * 0.09, 4, 40), false);
  if (pen.hasWords) under(pen, at, reach * 1.08, 46, 0.6);
}

function route(pen: Pen) {
  const { unit: u, scene } = pen;
  const { color } = scene;
  const path = curved(scene.places);
  const long = clamp(scene.length * 0.55, 0.8, 5) / pen.pace;
  const p = glide(pen.since(0.25, long));
  // The whole way as dots first.
  const count = Math.min(160, Math.trunc(lengthOf(path) / (26 * u)));
  const dots: Ring[] = [];
  for (let i = 0; i <= count; i += 1) {
    const there = i / Math.max(1, count);
    if (there > p) dots.push(disc(begun(path, there).at(-1)!, 3.2 * u));
  }
  pen.paint(dots, WHITE, 0.6 * settle(pen.since(0, 0.4)), 0, true);
  pen.fill(band(path[0]!, 11 * u * spring(pen.since(0, 0.4)), 5 * u), color, 1);
  if (p > 0) {
    const done = begun(path, p);
    const head = done.at(-1)!;
    pen.fill(line(done, () => 7 * u), color, 1);
    if (p < 1) {
      pen.paint([disc(head, 24 * u)], color, 0.35, 7 * u, false);
      pen.fill([disc(head, 11 * u)], WHITE, 1);
    }
  }
  const end = path.at(-1)!;
  const there = pen.since(0.25 + long * 0.94, 0.45);
  if (there > 0) {
    const pop = spring(there);
    pen.fill([disc(end, 15 * u * pop)], color, 1);
    pen.fill([disc(end, 6.5 * u * pop)], WHITE, 1);
    pen.paint(band(end, mix(15, 60, settle(there)) * u, 3 * u), color, 1 - there, 0, false);
  }
  if (pen.hasWords) pen.centred(end[0], end[1] - 34 * u - (pen.hasBoth ? 34 * u : 0), 44, 0.25 + long * 0.94);
}

function area(pen: Pen) {
  const { unit: u, scene } = pen;
  const { color, places } = scene;
  const long = 1.1;
  const p = glide(pen.since(0.1, long));
  pen.paint([solid(places)], color, 0.26 * settle(pen.since(long * 0.8, 0.7)), 0, false);
  if (p > 0) pen.fill(line(begun([...places, places[0]!], p), () => 5 * u), color, 1);
  places.forEach((place, i) => {
    const come = pen.since(0.1 + ((long * i) / places.length) * 0.9, 0.35);
    if (come > 0) pen.fill([disc(place, 8 * u * spring(come))], WHITE, 1);
  });
  if (!pen.hasWords) return;
  const size = areaOf(places) * 6;
  let middle = places[0]!;
  if (Math.abs(size) > 60) {
    let [x, y] = [0, 0];
    places.forEach((a, i) => {
      const b = places[(i + 1) % places.length]!;
      const cross = a[0] * b[1] - b[0] * a[1];
      x += (a[0] + b[0]) * cross;
      y += (a[1] + b[1]) * cross;
    });
    middle = [x / size, y / size];
  }
  pen.centred(middle[0], middle[1] + 6 * u, 48, long * 0.8);
}

function distance(pen: Pen) {
  const { unit: u, scene } = pen;
  const [a, b] = [firstOf(pen), scene.places[1]!];
  const long = Math.max(1, far(a, b));
  const way: Point = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
  const p = settle(pen.since(0, 0.7));
  const middle = between(a, b, 0.5);
  const [from, to] = [between(middle, a, p), between(middle, b, p)];
  const half = 17 * u;
  const rings = [
    ...straight(from, to, 4 * u),
    ...[from, to].flatMap((end) =>
      straight([end[0] - way[1] * half, end[1] + way[0] * half], [end[0] + way[1] * half, end[1] - way[0] * half], 4 * u),
    ),
  ];
  pen.fill(rings, scene.color, part(p * 4));
  if (!pen.hasWords) return;
  const [big, wide] = pen.main(46);
  const [small, less] = pen.second(28);
  // Clear of the line, however steep it is.
  const steep = Math.abs(way[1]);
  const more = scene.subtitle === '' ? 0 : small * 1.35;
  const q = settle(pen.since(0.3, 0.4));
  let at: Point;
  let align: Align;
  if (steep < 0.5) {
    at = [pen.inside(middle[0], Math.max(wide, less)), middle[1] - (30 + 60 * steep) * u - more];
    align = 'middle';
  } else if (middle[0] + Math.max(wide, less) + 60 * u < scene.canvas[0]) {
    at = [middle[0] + 32 * u, middle[1] + 10 * u];
    align = 'left';
  } else {
    at = [middle[0] - 32 * u, middle[1] + 10 * u];
    align = 'right';
  }
  pen.write(counted(scene.text, settle(pen.since(0.3, 0.9))), scene.face, big, at, align, q);
  pen.write(scene.subtitle, PLAIN, small, [at[0], at[1] + small * 1.35], align, q * 0.9);
}

function height(pen: Pen) {
  const { unit: u, scene } = pen;
  const [ground, top] = [firstOf(pen), scene.places[1]!];
  const p = glide(pen.since(0.1, 1.2));
  const head = between(ground, top, p);
  const long = Math.max(1, far(ground, top));
  const way: Point = [(top[0] - ground[0]) / long, (top[1] - ground[1]) / long];
  const across = (at: Point, half: number, wide: number) =>
    straight([at[0] - way[1] * half, at[1] + way[0] * half], [at[0] + way[1] * half, at[1] - way[0] * half], wide);
  const base = settle(pen.since(0, 0.3));
  const rings = [
    ...straight(ground, head, 4 * u),
    ...across(ground, 30 * u * base, 4.5 * u),
    ...across(head, 22 * u * base, 4.5 * u),
  ];
  for (let i = 1; i < 8; i += 1) {
    if (i / 8 < p) rings.push(...across(between(ground, top, i / 8), (i === 4 ? 13 : 8) * u, 3 * u));
  }
  pen.fill(rings, scene.color, part(base * 2));
  if (!pen.hasWords) return;
  const [big, wide] = pen.main(54);
  const [small, less] = pen.second(27);
  const right = head[0] + Math.max(wide, less) + 80 * u < scene.canvas[0];
  const x = head[0] + (right ? 42 : -42) * u;
  const align = right ? 'left' : 'right';
  const foot = head[1] + big * 0.36;
  pen.write(counted(scene.text, p), scene.face, big, [x, foot], align, settle(pen.since(0.15, 0.3)));
  pen.write(scene.subtitle, PLAIN, small, [x, foot + small * 1.4], align, settle(pen.since(0.9, 0.4)) * 0.92);
}

function bar(pen: Pen) {
  const { unit: u, scene } = pen;
  const [big, wide] = pen.main(56);
  const [small, less] = pen.second(31);
  const hasText = scene.text !== '';
  const inner = (hasText ? big * 0.74 : 0) + (scene.subtitle !== '' ? small * 0.8 : 0) + (pen.hasBoth ? 22 * u : 0);
  const high = Math.max(inner, 30 * u) + 46 * u;
  const [w, h] = scene.canvas;
  const [left, bottom] = [w * 0.062, h * 0.875];
  const top = bottom - high;
  const p = settle(pen.since(0, 0.4));
  const long = (Math.max(wide, less) + 74 * u) * settle(pen.since(0.2, 0.6));
  pen.paint([block(left, top, left + long, bottom)], DARK, 0.62, 0, false);
  const middle = (top + bottom) / 2;
  pen.fill([block(left - 9 * u, middle - (high / 2) * p, left, middle + (high / 2) * p)], scene.color, 1);
  const window: Window = [left, top, left + long, bottom];
  const slide = (r: number) => (1 - r) * 46 * u;
  let foot = top + (high - inner) / 2;
  if (hasText) {
    foot += big * 0.74;
    const r = settle(pen.since(0.35, 0.6));
    pen.letters(scene.text, scene.face, big, [left + 34 * u - slide(r), foot], 'left', WHITE, false, r, window);
    foot += 22 * u;
  }
  const r = settle(pen.since(0.5, 0.6));
  pen.letters(scene.subtitle, PLAIN, small, [left + 34 * u - slide(r), foot + small * 0.76], 'left', WHITE, false, r * 0.85, window);
}

function counter(pen: Pen) {
  const { unit: u, scene } = pen;
  const [w, h] = scene.canvas;
  const [big] = pen.main(190);
  const [small, less] = pen.second(42);
  const counts = clamp(scene.length * 0.5, 0.4, 2.2) / pen.pace;
  const p = settle(pen.since(0, 0.5));
  const foot = h * 0.5 + big * 0.2;
  pen.letters(counted(scene.text, settle(pen.since(0.1, counts))), scene.face, big * mix(0.86, 1, p), [w / 2, foot], 'middle', scene.color, true, p);
  const q = settle(pen.since(0.35, 0.6));
  const half = Math.max(less / 2, 70 * u) * q;
  const y = foot + 44 * u;
  if (q > 0) pen.fill(straight([w / 2 - half, y], [w / 2 + half, y], 3 * u), scene.color, 1);
  pen.write(scene.subtitle, PLAIN, small, [w / 2, y + small * 1.45], 'middle', settle(pen.since(0.5, 0.6)));
}

function viewfinder(pen: Pen) {
  const { unit: u, scene } = pen;
  const { color } = scene;
  const [w, h] = scene.canvas;
  const p = settle(pen.since(0, 0.4));
  const edge = 62 * mix(0.6, 1, p);
  const long = 74 * u;
  const corners = [
    [edge, edge, 1, 1],
    [w - edge, edge, -1, 1],
    [w - edge, h - edge, -1, -1],
    [edge, h - edge, 1, -1],
  ] as const;
  pen.fillPieces(
    corners.map(([x, y, dx, dy]) => [block(x, y, x + dx * long, y + dy * 4 * u), block(x, y, x + dx * 4 * u, y + dy * long)]),
    color,
    p * 0.95,
  );
  const [cx, cy] = [w / 2, h / 2];
  const ways = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const;
  pen.fill(
    ways.flatMap(([dx, dy]) => straight([cx + dx * 12 * u, cy + dy * 12 * u], [cx + dx * 34 * u, cy + dy * 34 * u], 2.5 * u)),
    color,
    p * 0.95,
  );
  for (const t of [1 / 3, 2 / 3]) {
    pen.paint([block(w * t - 0.75, edge + 20, w * t + 0.75, h - edge - 20)], WHITE, 0.2 * p, 0, false);
    pen.paint([block(edge + 20, h * t - 0.75, w - edge - 20, h * t + 0.75)], WHITE, 0.2 * p, 0, false);
  }
  const foot = edge + 58 * u;
  const size = 34 * u;
  if (scene.at % 1 < 0.62) pen.fill([disc([edge + 44 * u, foot - 12 * u], 11 * u)], RED, p);
  pen.write('REC', PLAIN, size, [edge + 68 * u, foot], 'left', p);
  const now = Math.max(0, scene.at);
  const two = (value: number) => String(Math.trunc(value)).padStart(2, '0');
  const time = `${two(now / 60)}:${two(Math.trunc(now) % 60)}:${two((now % 1) * 100)}`;
  pen.write(time, PLAIN, size, [w - edge - 28 * u, foot], 'right', p);
  const low = h - edge - 34 * u;
  pen.write(scene.text, scene.face, pen.main(34)[0], [edge + 30 * u, low], 'left', p);
  pen.write(scene.subtitle, PLAIN, pen.second(30)[0], [w - edge - 28 * u, low], 'right', p);
}

function thinFrame(pen: Pen) {
  const { unit: u, scene } = pen;
  const [w, h] = scene.canvas;
  const edge = 48;
  const p = glide(pen.since(0, 1.3));
  if (p <= 0) return;
  const [big, wide] = pen.main(30);
  const gap = scene.text === '' ? 0 : wide / 2 + 28 * u;
  const pieces = [edge, w - edge].flatMap((x) => {
    const end = x < w / 2 ? w / 2 - gap : w / 2 + gap;
    const way = begun(
      [
        [w / 2, edge],
        [x, edge],
        [x, h - edge],
        [end, h - edge],
      ],
      p,
    );
    return way.slice(1).map((to, i) => straight(way[i]!, to, 3 * u));
  });
  pen.fillPieces(pieces, scene.color, 0.95);
  pen.write(scene.text, scene.face, big, [w / 2, h - edge + big * 0.35], 'middle', settle(pen.since(0.9, 0.6)));
}

/** Colours of confetti. */
const PAPERS: Rgb[] = [
  [242, 201, 107],
  [255, 154, 122],
  [159, 212, 245],
  [168, 230, 193],
  [255, 255, 255],
  [255, 105, 97],
];

function confetti(pen: Pen) {
  const { unit: u } = pen;
  const { at: now, length } = pen.scene;
  const [w, h] = pen.scene.canvas;
  const spread = Math.min(2, length * 0.35);
  PAPERS.forEach((color, nr) => {
    for (let i = 0; i < 22; i += 1) {
      const any = (n: number) => chance(nr * 100 + i, n);
      const age = now - any(1) * spread;
      if (age < 0) continue;
      const y = -40 + (age * mix(230, 420, any(2)) * h) / 1080;
      if (y > h + 40) continue;
      const x = any(3) * w + Math.sin(age * mix(1.2, 2.8, any(4)) + any(5) * TAU) * 46;
      const turn = any(6) * TAU + age * mix(-3, 3, any(7));
      const flip = Math.cos(any(8) * TAU + age * mix(4, 9, any(9)));
      const half: Point = [mix(7, 12, any(10)) * u, mix(4, 7, any(11)) * u * (0.15 + 0.85 * Math.abs(flip))];
      const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
      const corner = (a: number, b: number): Point => [
        x + cos * a * half[0] - sin * b * half[1],
        y + sin * a * half[0] + cos * b * half[1],
      ];
      pen.paint([solid([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)])], color, 0.95, 0, false);
    }
  });
  if (pen.hasWords) pen.centred(w / 2, h * 0.52, 96, 0.1);
}

function progress(pen: Pen) {
  const [w, h] = pen.scene.canvas;
  const high = 8 * pen.unit;
  const p = part(pen.scene.at / Math.max(0.01, pen.scene.length));
  pen.paint([block(0, h - high, w, h)], WHITE, 0.22, 0, false);
  pen.paint([block(0, h - high, w * p, h)], pen.scene.color, 1, 0, false);
}

const KINDS: Record<GraphicKind, (pen: Pen) => void> = {
  label,
  pin,
  beacon,
  bubble,
  arrow,
  circle,
  target,
  box,
  spotlight,
  route,
  area,
  distance,
  height,
  bar,
  counter,
  viewfinder,
  frame: thinFrame,
  confetti,
  progress,
};
