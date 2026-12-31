import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Clip, Film, Graphic, GraphicKey, GraphicKind, Spot, TitleDecor, TitleRow, TitleStyle, Video } from '../film/model.ts';
import { GRAPHICS } from '../film/model.ts';
import { drawCard, firstWord, lastWord } from './cards.ts';
import { SPOTS, counted, draw, faceOf, isWords } from './draw.ts';
import type { Mark, Point } from './draw.ts';
import { Lens, placingAt, spansOf } from './graphics.ts';

// Written by the export: `AERODIRECTOR_GENERATE_VECTORS=1 cargo test -p
// aero-render --lib graphics`.
const kept = JSON.parse(readFileSync(new URL('./draw.vectors.json', import.meta.url), 'utf8')) as {
  drawings: {
    kind: GraphicKind;
    text: string;
    subtitle: string;
    style: TitleStyle;
    font: string;
    size: number;
    places: Point[];
    at: number;
    marks: unknown[][];
  }[];
  cards: {
    decor: TitleDecor;
    text: string;
    subtitle: string;
    note: string;
    rows: TitleRow[];
    style: TitleStyle;
    font: string;
    size: number;
    spot: Point;
    bar: number;
    at: number;
    marks: unknown[][];
  }[];
  clips: Pick<Clip, 'video' | 'from' | 'frames' | 'ramp' | 'motion' | 'effect' | 'transitionFrames'>[];
  placings: { graphic: Kept; runs: { first: number; count: number; seen: [Point[], number][] }[] }[];
};
interface Kept {
  kind: GraphicKind;
  reach: number;
  spots?: Spot[];
  place: { kind: 'shot'; media_id: number; from: number; to: number; keys?: Partial<GraphicKey>[] } | { kind: 'film'; at_ms: number; length_ms: number };
}

function digest(mark: Mark): unknown[] {
  if (isWords(mark)) {
    const { text, font, size, spacing, at, align, color, opacity, glow, window, turn } = mark;
    return [text, font, size, spacing, at[0], at[1], align, color, opacity, glow, window, turn];
  }
  const corners = mark.rings.flat();
  const sum = (f: (p: Point, i: number) => number) => corners.reduce((s, p, i) => s + f(p, i), 0) / corners.length;
  return [
    mark.rings.length,
    corners.length,
    sum((p) => p[0]),
    sum((p) => p[1]),
    sum((p, i) => (i % 7) * p[0] - (i % 5) * p[1]),
    mark.color,
    mark.opacity,
    mark.blur,
    mark.shadow,
  ];
}

function near(a: unknown, b: unknown, where: string): void {
  if (typeof a === 'number' && typeof b === 'number') assert.ok(Math.abs(a - b) < 0.01, `${where}: ${a} is not ${b}`);
  else if (Array.isArray(a) && Array.isArray(b)) {
    assert.equal(a.length, b.length, where);
    a.forEach((one, i) => near(one, b[i], `${where}.${i}`));
  } else assert.equal(a, b, where);
}

test('graphics look the same in the preview and in the export', () => {
  assert.ok(kept.drawings.length > 80);
  for (const { marks, style, font, ...scene } of kept.drawings) {
    const drawn = draw({ ...scene, face: faceOf(style, font), color: [242, 201, 107], reach: 130, canvas: [1920, 1080], length: 4 });
    near(drawn.map(digest), marks, `${scene.kind} ${scene.at}`);
  }
  assert.deepEqual([...new Set(kept.drawings.map((d) => d.kind))].sort(), [...GRAPHICS].sort());
  assert.deepEqual(Object.keys(SPOTS).sort(), [...GRAPHICS].sort());
});

test('decorated titles look the same in the preview and in the export', () => {
  assert.ok(kept.cards.length > 100);
  for (const { marks, style, font, ...card } of kept.cards) {
    const drawn = drawCard({ ...card, face: faceOf(style, font), color: [242, 201, 107], canvas: [1920, 1080], length: 4 });
    near(drawn.map(digest), marks, `${card.decor} ${card.text} ${card.at}`);
  }
});

test('a day comes apart into its number and the rest', () => {
  assert.deepEqual(firstWord(' 5. jún 2020'), ['5.', 'jún 2020']);
  assert.deepEqual(lastWord('5. jún 2020 '), ['5. jún', '2020']);
  assert.deepEqual([firstWord('leto'), lastWord('leto')], [['leto', ''], ['', 'leto']]);
});

function film(): { film: Film; video: (id: number) => Video } {
  const clips = kept.clips.map((clip, i) => ({ ...clip, id: `c${i}`, percent: 100 }) as Clip);
  const graphics = kept.placings.map(({ graphic: g }, i) => {
    const place =
      g.place.kind === 'film'
        ? { kind: 'film', at: g.place.at_ms, length: g.place.length_ms }
        : { ...g.place, video: g.place.media_id, keys: (g.place.keys ?? []).map((k) => ({ zoom: 1000, ...k })) };
    return { id: String(i), kind: g.kind, spots: g.spots ?? [], reach: g.reach, place } as Graphic;
  });
  const rate = { num: 30, den: 1 };
  const video = (id: number) => ({ id, rate, role: 'footage', width: 64, height: 36, frames: 300 }) as Video;
  return { film: { rate, clips, graphics } as unknown as Film, video };
}

test('graphics are where the export puts them', () => {
  const { film: made, video } = film();
  const spans = spansOf(made, video);
  kept.placings.forEach(({ runs }, nr) => {
    const own = spans.filter((s) => s.graphic.id === String(nr));
    assert.deepEqual(own.map((s) => [s.first, s.count]), runs.map((r) => [r.first, r.count]));
    own.forEach((span, i) =>
      runs[i]!.seen.forEach(([places, reach], step) => {
        const placing = placingAt(span, made, video, [], span.first + step * 6);
        near(placing.places, places, `${nr} ${i} ${step}`);
        near(placing.reach, reach, `${nr} ${i} ${step} reach`);
      }),
    );
  });
});

test('a point of the screen is found again in the picture', () => {
  const { film: made, video } = film();
  for (const frame of [3, 25, 60, 90, 140]) {
    const lens = new Lens(made, video, frame, []);
    near(lens.back(lens.see([0.3, 0.8])), [0.3, 0.8], String(frame));
  }
});

test('numbers count up and keep their form', () => {
  assert.equal(counted('1 250 m n. m.', 0.5), '625 m n. m.');
  assert.equal(counted('1 250 m', 1), '1 250 m');
  assert.equal(counted('od 3,5 km', 0.5), 'od 1,8 km');
  assert.equal(counted('Kostol', 0.2), 'Kostol');
});
