// Decorated titles over the picture, and the frame by which a person takes any
// title elsewhere.

import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as Press } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { changeTitle } from '../film/edit.ts';
import { filmFrames, seconds } from '../film/model.ts';
import type { Film, Spot, Title } from '../film/model.ts';
import { fontsOf, rgbOf, usualSpot } from '../film/titles.ts';
import { follow } from '../ui/drag.tsx';
import { boxOf, drawCard } from './cards.ts';
import type { Card } from './cards.ts';
import { useFrame, usePlaying } from './clock.ts';
import { faceOf } from './draw.ts';
import { ARROWS, barHeight, STEP } from './GraphicLayer.tsx';
import { CANVAS } from './graphics.ts';
import { Painted } from './Painted.tsx';

/** `at` is a frame of the film. */
export function cardOf(title: Title, at: number, { rate, style }: Film): Card {
  const { x, y } = title.spot ?? usualSpot(title);
  return {
    decor: title.decor,
    text: title.text.trim(),
    subtitle: title.subtitle.trim(),
    note: title.note.trim(),
    rows: title.rows,
    face: faceOf(title.style, title.font),
    size: title.size / 100,
    color: rgbOf(title.color),
    spot: [(x / 10_000) * CANVAS[0], (y / 10_000) * CANVAS[1]],
    canvas: CANVAS,
    bar: barHeight(style.bars) * CANVAS[1],
    at: seconds(at - title.at, rate),
    length: seconds(title.frames, rate),
  };
}

const here = (frame: number) => (t: Title) => frame >= t.at && frame < t.at + t.frames;

export function CardLayer() {
  const { film, clock } = useFilm();
  const frame = useFrame(clock);
  const cards = film.titles.filter((t) => t.decor !== 'none');
  const marks = cards.filter(here(frame)).flatMap((t) => drawCard(cardOf(t, frame, film)));
  return <Painted marks={marks} fonts={cards.flatMap((t) => fontsOf({ decor: t.decor, face: faceOf(t.style, t.font) }))} />;
}

type Box = [number, number, number, number];

/** A title close to its usual place goes there. */
const NEAR = 130;
const inside = (value: number) => Math.round(Math.min(10_000, Math.max(0, value)));

/** The chosen title with a frame around it, to be dragged in the picture. */
export function TitleHandle() {
  const { film, clock, selected, apply } = useFilm();
  const frame = useFrame(clock);
  const playing = usePlaying(clock);
  const layer = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [held, setHeld] = useState<{ x: boolean; y: boolean } | null>(null);
  const title = film.titles.find((t) => t.id === selected);
  const shown = title !== undefined && here(frame)(title) && !playing && filmFrames(film) > 0;

  // Plain titles are laid out by the browser: ask it where they are.
  useLayoutEffect(() => {
    const place = layer.current?.parentElement;
    if (!shown || !title || !place) return setBox(null);
    if (title.decor !== 'none') {
      const [left, top, right, bottom] = boxOf(cardOf(title, frame, film));
      return setBox([left / CANVAS[0], top / CANVAS[1], right / CANVAS[0], bottom / CANVAS[1]]);
    }
    const all = place.getBoundingClientRect();
    const lines = [...place.querySelectorAll(`[data-title="${title.id}"] > div`)].map((line) => line.getBoundingClientRect());
    if (lines.length === 0 || all.width === 0) return setBox(null);
    setBox([
      (Math.min(...lines.map((l) => l.left)) - all.left) / all.width,
      (Math.min(...lines.map((l) => l.top)) - all.top) / all.height,
      (Math.max(...lines.map((l) => l.right)) - all.left) / all.width,
      (Math.max(...lines.map((l) => l.bottom)) - all.top) / all.height,
    ]);
  }, [shown, title, frame, film]);

  if (!shown || !title) return null;
  const usual = usualSpot(title);
  const from = title.spot ?? usual;
  const put = (spot: Spot) => {
    const back = spot.x === usual.x && spot.y === usual.y;
    apply('Posunúť nápis', (f) => changeTitle(f, title.id, { spot: back ? null : spot }), { join: true });
  };
  const drag = (e: Press) => {
    e.stopPropagation();
    e.preventDefault();
    const size = layer.current?.getBoundingClientRect();
    if (e.button !== 0 || !size) return;
    (e.currentTarget as HTMLElement).focus();
    const start = [e.clientX, e.clientY] as const;
    let moved = false;
    follow(
      (m) => {
        const [dx, dy] = [m.clientX - start[0], m.clientY - start[1]];
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        const to = { x: from.x + (dx / size.width) * 10_000, y: from.y + (dy / size.height) * 10_000 };
        const near = { x: Math.abs(to.x - usual.x) < NEAR, y: Math.abs(to.y - usual.y) < NEAR };
        setHeld(near);
        put({ x: near.x ? usual.x : inside(to.x), y: near.y ? usual.y : inside(to.y) });
      },
      () => setHeld(null),
    );
  };
  const nudge = (e: KeyboardEvent) => {
    const way = ARROWS[e.key];
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    const by = (e.shiftKey ? STEP * 5 : STEP) * 10_000;
    put({ x: inside(from.x + way[0] * by), y: inside(from.y + way[1] * by) });
  };
  const percent = (part: number) => `${part * 100}%`;
  const style: CSSProperties | undefined = box
    ? { left: percent(box[0]), top: percent(box[1]), width: percent(box[2] - box[0]), height: percent(box[3] - box[1]) }
    : undefined;
  return (
    <div className="title-hold" ref={layer}>
      {held?.x && <i className="upright" style={{ left: `${usual.x / 100}%` }} />}
      {held?.y && <i style={{ top: `${usual.y / 100}%` }} />}
      {box && (
        <button
          type="button"
          style={style}
          aria-label={`Nápis ${title.text}, posunieš ho myšou alebo šípkami`}
          onPointerDown={drag}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={nudge}
        />
      )}
    </div>
  );
}
