// What a decorated title looks like at one moment. The export draws the same
// (`crates/aero-render/src/graphics/cards.rs`); a test compares the two, so a
// change here belongs there too.
//
// Lengths are pixels of a canvas whose short side is 1080, times are seconds.

import type { TitleDecor, TitleRow } from '../film/model.ts';
import {
  BLACK,
  DARK,
  PLAIN,
  Pen,
  WHITE,
  band,
  begun,
  block,
  clamp,
  disc,
  faceOf,
  glide,
  isWords,
  line,
  mix,
  part,
  settle,
  straight,
  widthOf,
  written,
} from './draw.ts';
import type { Align, Face, Mark, Point, Rgb, Ring, Window } from './draw.ts';

/** Height of capitals, in ems. Good enough for every font here. */
const CAP = 0.7;
const GREY: Rgb = [195, 201, 207];
/** How strong the glow of a name is: large letters need less of it. */
const SOFT = 0.62;

/** A decorated title at one moment. */
export interface Card {
  decor: TitleDecor;
  text: string;
  subtitle: string;
  note: string;
  rows: TitleRow[];
  face: Face;
  /** 1 for the usual size. */
  size: number;
  color: Rgb;
  /** Its anchor on the canvas. */
  spot: Point;
  canvas: Point;
  /** Height of the black bars above and below the picture. */
  bar: number;
  /** Since it came and until it goes. */
  at: number;
  length: number;
}

/** How much of the letters and of their glow is seen. */
type Shown = readonly [number, number];

/** Small letters with wide spaces, as they stand on maps and posters. */
const spaced = (spacing: number): Face => ({ ...PLAIN, capitals: true, spacing });

/** One line of letters, smaller when it would be wider than `most`. */
class Small {
  readonly text: string;
  readonly face: Face;
  size: number;
  readonly wide: number;

  constructor(text: string, face: Face, size: number, most: number) {
    const wide = widthOf(face, written(face, text), size);
    const shrink = Math.min(1, most / Math.max(1, wide));
    this.text = text;
    this.face = face;
    this.size = size * shrink;
    this.wide = wide * shrink;
  }

  /** Around the middle `x`; the space after the last letter does not count. */
  middle(pen: Pen, at: Point, color: Rgb, opacity: number) {
    this.around(pen, at, color, [opacity, opacity]);
  }

  /** The same without a glow, where the ground is dark already. */
  plain(pen: Pen, at: Point, color: Rgb, opacity: number) {
    this.around(pen, at, color, [opacity, 0]);
  }

  private around(pen: Pen, [x, foot]: Point, color: Rgb, shown: Shown) {
    this.put(pen, [x + (this.face.spacing * this.size) / 2, foot], 'middle', color, shown);
  }

  put(pen: Pen, at: Point, align: Align, color: Rgb, shown: Shown, window: Window = null) {
    pen.words(this.text, this.face, this.size, at, align, color, shown, 0, window);
  }

  /** The name of the title. What uncovers it cuts only the letters: a cut glow
   * would be seen as a box. */
  name(pen: Pen, at: Point, align: Align, [letters, glow]: Shown, turn = 0, window: Window = null) {
    const { color } = pen.scene;
    pen.words(this.text, this.face, this.size, at, align, color, [0, glow * SOFT], turn, null);
    pen.words(this.text, this.face, this.size, at, align, color, [letters, 0], turn, window);
  }
}

/** The name in its own letters, `size` for the usual ones. */
const named = (pen: Pen, { text, face }: Card, size: number) => new Small(text, face, size * pen.unit * face.scale, mostOf(pen));

/** Widest line of text in this picture. */
const mostOf = (pen: Pen) => pen.scene.canvas[0] * 0.8;

/** `5. jún 2020` is `5.` and `jún 2020`. */
export function firstWord(wanted: string): [string, string] {
  const text = wanted.trim();
  const at = text.indexOf(' ');
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at).trim()];
}
/** `5. jún 2020` is `5. jún` and `2020`. */
export function lastWord(wanted: string): [string, string] {
  const text = wanted.trim();
  const at = text.lastIndexOf(' ');
  return at < 0 ? ['', text] : [text.slice(0, at).trim(), text.slice(at + 1)];
}

/** A path as one drawing, with sharp corners kept. */
const drawn = (path: Point[], wide: number) => path.slice(1).flatMap((to, i) => straight(path[i]!, to, wide));

/** The outline of mountains, 246 wide, with its foot at 58. */
const RIDGE: Point[] = [
  [4, 58],
  [52, 24],
  [72, 38],
  [118, 4],
  [158, 36],
  [178, 22],
  [246, 58],
];
/** Snow under the highest top. */
const SNOW: Point[] = [
  [104, 15],
  [112, 24],
  [119, 18],
  [128, 26],
  [136, 19],
];

/** Mountains over the middle of `foot`, `scale` pixels for one of theirs. */
function mountains(pen: Pen, foot: Point, scale: number, from: number) {
  const parts = [
    [RIDGE, 2.6, from, 1.1],
    [SNOW, 1.8, from + 0.9, 0.4],
  ] as const;
  for (const [path, wide, start, long] of parts) {
    const p = glide(pen.since(start, long));
    if (p <= 0) continue;
    const points = path.map(([x, y]): Point => [foot[0] + (x - 125) * scale, foot[1] + (y - 58) * scale]);
    pen.fill(drawn(begun(points, p), wide * scale), pen.scene.color, 1);
  }
}

/** The corners of what a person sees as the title, once all of it is there:
 * left, top, right, bottom. What belongs to the whole picture is left out. */
export function boxOf(card: Card): [number, number, number, number] {
  const [w] = card.canvas;
  const wide = card.decor === 'frame' || card.decor === 'credits';
  const seen: Point[] = [];
  // As far on its way as now, but long after it came and before it goes.
  const now = clamp(card.at / Math.max(0.1, card.length), 0.01, 0.99) * 1000;
  for (const mark of drawCard({ ...card, at: now, length: 1000 })) {
    if (isWords(mark)) {
      if (card.decor === 'frame' && mark.text !== written(card.face, card.text)) continue;
      const { size, spacing, at, align, font, text } = mark;
      const long = widthOf({ font, capitals: false, scale: 1, spacing: spacing / size }, text, size);
      const left = align === 'left' ? at[0] : align === 'middle' ? at[0] - long / 2 : at[0] - long;
      seen.push([left, at[1] - size * 0.8], [left + long, at[1] + size * 0.22]);
    } else if (!wide) seen.push(...mark.rings.flat());
  }
  const [xs, ys] = [seen.map((p) => p[0]), seen.map((p) => p[1])];
  if (seen.length === 0) return [card.spot[0] - w * 0.05, card.spot[1] - w * 0.03, card.spot[0] + w * 0.05, card.spot[1] + w * 0.03];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Everything there is to paint at this moment. */
export function drawCard(card: Card): Mark[] {
  const { text, subtitle, face, size, color, spot, canvas, at, length } = card;
  const scene = { kind: 'frame', text, subtitle, face, size, color, reach: 0, places: [spot], canvas, at, length } as const;
  const pen = new Pen({ ...scene, places: [spot] }, clamp(length / 3, 0.3, 1), 0.5);
  if (card.decor !== 'none') CARDS[card.decor](pen, card);
  return pen.marks;
}

function lines(pen: Pen, card: Card) {
  const {
    color,
    spot: [x, y],
  } = card;
  const u = pen.unit;
  const title = named(pen, card, 170);
  const away = title.size * (CAP / 2 + 0.42);
  // The name opens from the middle.
  const q = glide(pen.since(0.3, 0.9));
  const open = (title.wide / 2 + title.size * 0.2) * q;
  const at: Point = [x + (title.face.spacing * title.size) / 2, y + (title.size * CAP) / 2];
  const shown: Shown = [part(pen.since(0.3, 0.4)), glide(pen.since(0.8, 0.6))];
  title.name(pen, at, 'middle', shown, 0, q < 1 ? [x - open, 0, x + open, pen.scene.canvas[1]] : null);
  // Over the glow of the name, not under it.
  const half = (Math.max(title.wide * 0.68, 260 * u) / 2) * glide(pen.since(0, 0.9));
  if (half > 0) {
    const row = (foot: number) => straight([x - half, foot], [x + half, foot], 3.6 * u);
    pen.fillPieces([row(y - away), row(y + away)], color, 1);
  }
  const r = settle(pen.since(0.95, 0.6));
  const rise = (1 - r) * 14 * u;
  new Small(card.note, spaced(0.4), 40 * u, mostOf(pen)).middle(pen, [x, y - away - 36 * u + rise], WHITE, r);
  new Small(card.subtitle, spaced(0.3), 40 * u, mostOf(pen)).middle(pen, [x, y + away + 64 * u - rise], WHITE, r);
}

function frame(pen: Pen, card: Card) {
  const { color } = card;
  const u = pen.unit;
  const [w, h] = pen.scene.canvas;
  const edge = 64;
  // The frame belongs to the picture, not to the black bars.
  const [up, down] = [card.bar + edge, h - card.bar - edge];
  const top = new Small(card.subtitle, spaced(0.3), 39 * u, w * 0.5);
  const low = new Small(card.note, spaced(0.3), 39 * u, w * 0.5);
  const gap = (t: Small) => (t.text === '' ? 0 : t.wide / 2 + 44 * u);
  const p = glide(pen.since(0, 1.4));
  const pieces = [-1, 1].flatMap((side) => {
    const x = w / 2 + side * (w / 2 - edge);
    const way = begun(
      [
        [w / 2 + side * gap(top), up],
        [x, up],
        [x, down],
        [w / 2 + side * gap(low), down],
      ],
      p,
    );
    return way.slice(1).map((to, i) => straight(way[i]!, to, 4));
  });
  if (p > 0) pen.fillPieces(pieces, color, 1);
  const c = settle(pen.since(0.7, 0.7));
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  if (c > 0) {
    pen.fillPieces(
      corners.map(([sx, sy]) => {
        const [x, y] = [w / 2 + sx * (w / 2 - edge - 30), h / 2 + sy * (h / 2 - up - 30)];
        return drawn(
          [
            [x - sx * 88 * c, y],
            [x, y],
            [x, y - sy * 88 * c],
          ],
          7.4,
        );
      }),
      color,
      c,
    );
  }
  const title = named(pen, card, 146);
  const q = settle(pen.since(0.8, 0.8));
  const x = card.spot[0] + (title.face.spacing * title.size) / 2;
  title.name(pen, [x, card.spot[1] + (title.size * CAP) / 2 + (1 - q) * 24 * u], 'middle', [q, q]);
  const r = settle(pen.since(1.1, 0.6));
  top.middle(pen, [w / 2, up + (top.size * CAP) / 2], WHITE, r);
  low.middle(pen, [w / 2, down + (low.size * CAP) / 2], WHITE, r);
}

function ridge(pen: Pen, card: Card) {
  const [x, y] = card.spot;
  const u = pen.unit;
  const title = named(pen, card, 150);
  const half = (title.size * CAP) / 2;
  // The name lands: a little too big at first.
  const t = pen.since(0.75, 0.45);
  title.size *= mix(1.35, 1, settle(t));
  const at: Point = [x + (title.face.spacing * title.size) / 2, y + (title.size * CAP) / 2];
  title.name(pen, at, 'middle', [part(t * 2.5), settle(t)]);
  mountains(pen, [x, y - half - 60 * u], 2.46 * u, 0);
  const under = [
    [card.subtitle, 44],
    [card.note, 36],
  ] as const;
  under
    .filter(([text]) => text !== '')
    .forEach(([text, size], i) => {
      const r = settle(pen.since(1.15 + i * 0.15, 0.6));
      new Small(text, spaced(0.24), size * u, mostOf(pen)).middle(pen, [x, y + half + (92 + 66 * i) * u], WHITE, r);
    });
}

/** Letters along a circle around `centre`, each standing on it: above it from
 * left to right, or under it when `below`. `turn` moves them all, in radians. */
function along(pen: Pen, text: Small, centre: Point, r: number, below: boolean, turn: number) {
  const gap = text.face.spacing * text.size;
  const face = { ...text.face, spacing: 0 };
  let from = (gap - text.wide) / 2;
  for (const letter of written(text.face, text.text)) {
    const wide = widthOf(face, letter, text.size);
    const angle = (from + wide / 2) / r + turn;
    from += wide + gap;
    if (letter === ' ') continue;
    const way = below ? 1 : -1;
    const at: Point = [centre[0] + r * Math.sin(angle), centre[1] + way * r * Math.cos(angle)];
    pen.words(letter, face, text.size, at, 'middle', pen.scene.color, [1, 0], (-way * angle * 180) / Math.PI, null);
  }
}

function stamp(pen: Pen, card: Card) {
  const { color, spot: centre } = card;
  const shown = part(pen.since(0, 0.35));
  if (shown <= 0) return;
  // All of it comes at once, a little too big.
  pen.left *= shown;
  const k = pen.unit * mix(1.22, 1, settle(pen.since(0, 0.6)));
  pen.paint([disc(centre, 359 * k)], BLACK, 0.34, 0, false);
  pen.fill(band(centre, 359 * k, 6 * k), color, 1);
  pen.fill(band(centre, 256 * k, 3.7 * k), color, 1);
  const turn = -1.2 * (1 - settle(pen.since(0.1, 1.5)));
  const [upper, lower] = [290 * k, 327 * k];
  const title = new Small(card.text, spaced(0.18), 54 * k, upper * 2.6);
  along(pen, title, centre, upper, false, turn);
  const more = new Small(card.subtitle, spaced(0.18), 54 * k, lower * 2.6);
  along(pen, more, centre, lower, true, -turn);
  // Dots between the two texts, where there is room for them.
  if (Math.max(title.wide, more.wide) < upper * 2.4) {
    for (const side of [-1, 1]) {
      const angle = (Math.PI / 2) * side + turn;
      pen.fill([disc([centre[0] + 308 * k * Math.sin(angle), centre[1] - 308 * k * Math.cos(angle)], 10 * k)], color, 1);
    }
  }
  const [small, large] = lastWord(card.note);
  if (large === '') {
    mountains(pen, [centre[0], centre[1] + 46 * k], 1.5 * k, 0.3);
    return;
  }
  const year = new Small(large, { ...card.face, capitals: true }, 166 * k * card.face.scale, 420 * k);
  const up = small === '' ? 0 : 22 * k;
  year.plain(pen, [centre[0], centre[1] - up + (year.size * CAP) / 2], color, 1);
  const month = new Small(small, spaced(0.26), 47 * k, 360 * k);
  month.plain(pen, [centre[0], centre[1] + 116 * k + (month.size * CAP) / 2], color, 1);
}

function calendar(pen: Pen, card: Card) {
  const {
    color,
    spot: [x, y],
  } = card;
  const u = pen.unit;
  const [w, h] = pen.scene.canvas;
  const high = 260 * u;
  const [first, rest] = firstWord(card.note);
  const bare = first.replace(/\.+$/, '');
  const number = /^[0-9]$/.test(bare) ? `0${bare}` : bare;
  let from = x;
  if (number !== '') {
    const day = new Small(number, faceOf('bold', ''), 226 * u, w * 0.4);
    const month = new Small(rest, spaced(0.2), 42 * u, w * 0.4);
    const wide = Math.max(day.wide, month.wide);
    // The day rises out of the line under it.
    const p = settle(pen.since(0, 0.7));
    const foot = y - 90 * u;
    const middle = x + wide / 2;
    const at: Point = [middle + (day.face.spacing * day.size) / 2, foot + (1 - p) * 150 * u];
    day.name(pen, at, 'middle', [p, settle(pen.since(0.45, 0.6))], 0, p < 1 ? [0, 0, w, foot + 24 * u] : null);
    month.middle(pen, [middle, y - 4 * u], color, settle(pen.since(0.3, 0.6)));
    from = x + wide + 54 * u;
  }
  const left = from + 54 * u;
  const middle = y - high / 2;
  const room = Math.max(200, w * 0.96 - left);
  const title = new Small(card.text, card.face, 111 * u * card.face.scale, room);
  const more = new Small(card.subtitle, PLAIN, 49 * u, room);
  const foot = card.subtitle === '' ? middle + (title.size * CAP) / 2 : middle + 4 * u;
  // Both lines come out of the upright one.
  const slide = (p: number) => (1 - p) * 90 * u;
  const window = (p: number): Window => (p < 1 ? [from, 0, w, h] : null);
  const q = settle(pen.since(0.5, 0.8));
  title.name(pen, [left - slide(q), foot], 'left', [q, settle(pen.since(0.8, 0.6))], 0, window(q));
  const r = settle(pen.since(0.7, 0.8));
  const at: Point = [left - slide(r), middle + 86 * u];
  more.put(pen, at, 'left', WHITE, [0, settle(pen.since(1, 0.6))]);
  more.put(pen, at, 'left', WHITE, [r * 0.92, 0], window(r));
  const half = (high / 2) * settle(pen.since(0.15, 0.7));
  if (half > 0) pen.fill(straight([from, middle - half], [from, middle + half], 5 * u), color, 1);
}

/** How much a diary leans, in degrees. */
const LEAN = -4;

function diary(pen: Pen, card: Card) {
  const { color, spot: centre } = card;
  const u = pen.unit;
  const [sin, cos] = [Math.sin((LEAN * Math.PI) / 180), Math.cos((LEAN * Math.PI) / 180)];
  const put = (x: number, y: number): Point => [centre[0] + x * cos - y * sin, centre[1] + x * sin + y * cos];
  const title = named(pen, card, 156);
  const { size: big, wide } = title;
  const long = Math.min(2, 0.5 + 0.055 * [...card.text].length);
  const q = pen.since(0.1, long);
  const left = centre[0] - wide / 2 - big * 0.3;
  const foot = big * 0.25;
  if (q > 0) {
    const window: Window = q < 1 ? [left, 0, left + (wide + big * 0.6) * q, pen.scene.canvas[1]] : null;
    title.name(pen, put(0, foot), 'middle', [1, glide(pen.since(long * 0.7, 0.6))], LEAN, window);
  }
  // Two strokes under it, as wide as a pen makes them.
  const f = Math.max(wide * 0.77, 220 * u) / 456;
  const under = foot + 34 * u;
  const strokes = [
    [[6, 20], [120, 2], [300, 4], [462, 14], 12.5, long + 0.15],
    [[70, 30], [190, 18], [300, 18], [390, 25], 7.4, long + 0.45],
  ] as const;
  for (const [a, b, c, d, thick, from] of strokes) {
    const p = glide(pen.since(from, 0.4));
    if (p <= 0) continue;
    const path = Array.from({ length: 25 }, (_, i): Point => {
      const t = i / 24;
      const s = 1 - t;
      const one = (n: 0 | 1) => a[n] * s * s * s + 3 * b[n] * s * s * t + 3 * c[n] * s * t * t + d[n] * t * t * t;
      return put((one(0) - 234) * f, under + one(1) * f);
    });
    pen.fill(
      line(begun(path, p), (t) => thick * u * (0.5 + 0.5 * Math.sin(Math.PI * t))),
      color,
      1,
    );
  }
  const more = new Small(joined(card), PLAIN, 46 * u, mostOf(pen));
  const r = settle(pen.since(long + 0.6, 0.6));
  pen.words(more.text, more.face, more.size, put(0, under + 30 * f + 72 * u), 'middle', WHITE, [r * 0.95, r], LEAN, null);
}

/** The second line and the note in one, where there is room for only one. */
const joined = ({ subtitle, note }: Card) => [subtitle, note].filter((t) => t !== '').join(', ');

function tag(pen: Pen, card: Card) {
  const {
    color,
    spot: [x, bottom],
  } = card;
  const u = pen.unit;
  const title = named(pen, card, 84);
  const { size: big, wide } = title;
  const more = new Small(joined(card), PLAIN, 47 * u, mostOf(pen));
  const high = big * 0.74 + (more.text === '' ? 0 : 26 * u + more.size * 0.76) + 62 * u;
  const top = bottom - high;
  const left = x + 20 * u;
  const p = settle(pen.since(0, 0.4));
  if (p > 0) pen.fill([block(x, bottom - high * p, left, bottom)], color, 1);
  const long = (Math.max(wide, more.wide) + 113 * u) * settle(pen.since(0.2, 0.7));
  if (long > 0) pen.paint([block(left, top, left + long, bottom)], DARK, 0.86, 0, false);
  const window: Window = [left, top, left + long, bottom];
  const slide = (r: number) => (1 - r) * 60 * u;
  const start = left + 49 * u;
  const foot = top + 31 * u + big * 0.74;
  const q = settle(pen.since(0.4, 0.7));
  title.put(pen, [start - slide(q), foot], 'left', WHITE, [q, 0], window);
  const r = settle(pen.since(0.55, 0.7));
  more.put(pen, [start - slide(r), foot + 26 * u + more.size * 0.76], 'left', color, [r, 0], window);
}

function credits(pen: Pen, card: Card) {
  const [w, h] = pen.scene.canvas;
  const dark = settle(pen.since(0, 0.8));
  if (dark > 0) pen.paint([block(0, 0, w, h)], BLACK, 0.62 * dark, 0, false);
  const rows = card.rows.filter((r) => r.value.trim() !== '');
  const widest = (of: 'name' | 'value', size: number) => Math.max(0, ...rows.map((r) => widthOf(PLAIN, r[of], size)));
  // Everything gets smaller together when there is too much of it.
  const more = joined(card);
  const whole = rows.length * 94 + (card.text === '' ? 0 : 190) + (more === '' ? 0 : 80);
  const wide = widest('name', 54) + widest('value', 54) + 64;
  const k = Math.min(pen.unit, (h * 0.8) / Math.max(1, whole), (w * 0.88) / Math.max(1, wide));
  const size = 54 * k;
  const [names, values] = [widest('name', size), widest('value', size)];
  const x = card.spot[0];
  const seam = x - (names + 64 * k + values) / 2 + names;
  // They move up slowly all the time.
  const drift = mix(70, -70, part(card.at / Math.max(0.1, card.length))) * k;
  let foot = card.spot[1] - (whole * k) / 2 + size * CAP + drift;
  rows.forEach((row, i) => {
    const r = settle(pen.since(0.25 + i * 0.12, 0.7));
    pen.words(row.name, PLAIN, size, [seam, foot], 'right', GREY, [r, 0], 0, null);
    pen.words(row.value, PLAIN, size, [seam + 64 * k, foot], 'left', WHITE, [r, 0], 0, null);
    foot += 94 * k;
  });
  const from = 0.25 + rows.length * 0.12;
  if (card.text !== '') {
    const middle = foot - size * CAP + 18 * k;
    const p = glide(pen.since(from, 0.7));
    if (rows.length > 0 && p > 0) {
      const d = 15 * k * p;
      const pieces: Ring[][] = [-1, 1].map((side) =>
        straight([x + side * 42 * k, middle], [x + side * mix(42, 185, p) * k, middle], 3.7 * k),
      );
      pieces.push([
        [
          [x, middle - d],
          [x + d, middle],
          [x, middle + d],
          [x - d, middle],
        ],
      ]);
      pen.fillPieces(pieces, card.color, 1);
    }
    foot = middle + 110 * k;
    const last = new Small(card.text, card.face, 84 * k * card.face.scale, w * 0.8);
    last.plain(pen, [x, foot], card.color, settle(pen.since(from + 0.25, 0.8)));
    foot += 78 * k;
  }
  new Small(more, PLAIN, 44 * k, w * 0.8).plain(pen, [x, foot], WHITE, settle(pen.since(from + 0.4, 0.8)) * 0.92);
}

const CARDS: Record<Exclude<TitleDecor, 'none'>, (pen: Pen, card: Card) => void> = {
  lines,
  frame,
  ridge,
  stamp,
  calendar,
  diary,
  tag,
  credits,
};
