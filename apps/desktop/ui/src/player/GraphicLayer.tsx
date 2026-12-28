// The moving graphics over the picture, and the handles with which a person
// puts them where they belong.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as Press } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { hasReach, moveSpot, pullSecond } from '../film/graphics.ts';
import { filmFrames, musicSpan } from '../film/model.ts';
import type { Film, Graphic } from '../film/model.ts';
import { beatFrames } from '../film/sounds.ts';
import { COLORS } from '../film/titles.ts';
import { graphicNames } from '../i18n/sk.ts';
import { follow } from '../ui/drag.tsx';
import { useFrame } from './clock.ts';
import { draw, faceOf, SPOTS, usualSecond } from './draw.ts';
import type { Mark, Point, Rgb, Scene } from './draw.ts';
import { CANVAS, placingAt, spansOf } from './graphics.ts';
import type { Placing } from './graphics.ts';
import { paint } from './paint.ts';

export function rgbOf(color: Graphic['color']): Rgb {
  const css = COLORS.find((c) => c.value === color)?.css ?? '#fcfaf6';
  const part = (at: number) => Number.parseInt(css.slice(at, at + 2), 16);
  return [part(1), part(3), part(5)];
}

const sceneOf = ({ graphic, places, reach, at, length }: Placing): Scene => ({
  kind: graphic.kind,
  text: graphic.text,
  subtitle: graphic.subtitle,
  face: faceOf(graphic.style, graphic.font),
  size: graphic.size / 100,
  color: rgbOf(graphic.color),
  reach,
  places,
  canvas: CANVAS,
  at,
  length,
});

/** How bright the picture is while the film opens and closes. */
export function lightAt({ style, clips }: Film, frame: number, playing: boolean): number {
  const total = clips.reduce((sum, c) => sum + c.frames, 0);
  let light = 1;
  // A resting film shows its first shot, not the black it opens from.
  if (style.fadeIn > 0 && (playing || frame > 0)) light = Math.min(light, frame / style.fadeIn);
  if (style.fadeOut > 0) light = Math.min(light, (total - 1 - frame) / style.fadeOut);
  return Math.max(0, light);
}

/** Everything the layer needs to know where graphics are. */
function usePlacings() {
  const { film, video, tracks } = useFilm();
  const spans = useMemo(() => spansOf(film, video), [film, video]);
  const beats = useMemo(() => beatFrames(film, tracks, musicSpan(film, video)), [film, tracks, video]);
  return (frame: number): Placing[] =>
    spans.filter((s) => frame >= s.first && frame < s.first + s.count).map((s) => placingAt(s, film, video, beats, frame));
}

/** The letters the graphics use have to be there before they are painted. */
function useLetters(film: Film): number {
  const [ready, setReady] = useState(0);
  const fonts = [...new Set(film.graphics.map((g) => faceOf(g.style, g.font).font))].sort().join('|');
  useEffect(() => {
    if (!fonts || !document.fonts?.load) return;
    let gone = false;
    const wanted = ['500 20px Barlow', ...fonts.split('|').filter((f) => f !== 'Barlow Medium').map((f) => `20px "${f}"`)];
    void Promise.allSettled(wanted.map((f) => document.fonts.load(f, 'Ahoj 123 čšž'))).then(() => {
      if (!gone) setReady((n) => n + 1);
    });
    return () => {
      gone = true;
    };
  }, [fonts]);
  return ready;
}

export function GraphicLayer({ bar }: { bar: number }) {
  const { film, clock } = useFilm();
  const frame = useFrame(clock);
  const placings = usePlacings()(frame);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [wide, setWide] = useState(0);
  const letters = useLetters(film);
  const drawn = useRef(false);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const watch = new ResizeObserver(([entry]) => entry && setWide(Math.min(1920, Math.round(entry.contentRect.width * window.devicePixelRatio))));
    watch.observe(surface);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const surface = canvas.current;
    const pen = surface?.getContext('2d');
    if (!surface || !pen || wide === 0) return;
    const high = Math.round((wide * 9) / 16);
    if (surface.width !== wide || surface.height !== high) {
      surface.width = wide;
      surface.height = high;
    } else if (drawn.current) pen.clearRect(0, 0, wide, high);
    const marks: Mark[] = placings.flatMap((p) => draw(sceneOf(p)));
    drawn.current = marks.length > 0;
    if (marks.length > 0) paint(pen, marks, wide / CANVAS[0]);
  }, [placings, wide, letters]);

  const style: CSSProperties = { filter: `brightness(${lightAt(film, frame, clock.playing)})` };
  if (bar > 0) style.clipPath = `inset(${bar * 100}% 0)`;
  return <canvas className="graphics" ref={canvas} style={style} aria-hidden="true" />;
}

/** Percent of the picture that an arrow key moves a place. */
const STEP = 0.004;
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The places of the chosen graphic, to be dragged in the picture. */
export function GraphicHandles() {
  const { film, video, clock, selected, draftGraphic, keepGraphic, following, aim, setAim } = useFilm();
  const frame = useFrame(clock);
  const box = useRef<HTMLDivElement>(null);
  const placings = usePlacings()(frame);
  const chosen = placings.find((p) => p.graphic.id === selected);
  const aimed = chosen !== undefined && aim === chosen.graphic.id;
  if (!chosen || clock.playing || filmFrames(film) === 0 || SPOTS[chosen.graphic.kind][0] === 0) return null;
  const { graphic, places, reach } = chosen;
  const label = graphicNames[graphic.kind].name;

  const under = (e: { clientX: number; clientY: number }): Point => {
    const { left, top, width, height } = box.current!.getBoundingClientRect();
    return [(e.clientX - left) / width, (e.clientY - top) / height];
  };
  const keep = (made: Graphic) => void keepGraphic('Posunúť grafiku', made);
  const drag = (e: Press, change: (to: Point) => Graphic) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    setAim(null);
    (e.currentTarget as HTMLElement).focus();
    const from: Point = [e.clientX, e.clientY];
    let made: Graphic | null = null;
    follow(
      (m) => {
        if (!made && Math.hypot(m.clientX - from[0], m.clientY - from[1]) < 3) return;
        made = change(under(m));
        draftGraphic(made);
      },
      () => {
        if (made) keep(made);
      },
    );
  };
  const nudge = (e: KeyboardEvent, at: Point, change: (to: Point) => Graphic) => {
    const way = ARROWS[e.key];
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    const by = e.shiftKey ? STEP * 5 : STEP;
    keep(change([at[0] / CANVAS[0] + way[0] * by, at[1] / CANVAS[1] + way[1] * by]));
  };

  const handles = places.map((at, i) => ({
    at,
    name: places.length > 1 ? `${label}, bod ${i + 1}` : `${label}, miesto v obraze`,
    // The first place takes the text along.
    change: (to: Point) => moveSpot(film, video, graphic, frame, SPOTS[graphic.kind][0] === 1 && i === 0 ? null : i, to),
  }));
  // Where the drawing itself put the text, it can be pulled elsewhere.
  if (places.length === 1 && SPOTS[graphic.kind][1] === 2) {
    const unit = graphic.size / 100;
    handles.push({
      at: usualSecond(graphic.kind, places[0]!, CANVAS, unit),
      name: `${label}, text`,
      change: (to) => pullSecond(film, video, graphic, frame, to),
    });
  }
  const at = ([x, y]: Point): CSSProperties => ({ left: `${(x / CANVAS[0]) * 100}%`, top: `${(y / CANVAS[1]) * 100}%` });
  return (
    <div
      className={`handles ${aimed ? 'aiming' : ''}`}
      ref={box}
      onClick={(e) => {
        if (!aimed) return;
        e.stopPropagation();
        setAim(null);
        keep(moveSpot(film, video, graphic, frame, null, under(e)));
      }}
    >
      {handles.map(({ at: where, name, change }, i) => (
        <button
          key={i}
          type="button"
          className={i === 0 ? 'first' : ''}
          style={at(where)}
          aria-label={`${name}, posunieš ho šípkami`}
          onPointerDown={(e) => drag(e, change)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => nudge(e, where, change)}
        />
      ))}
      {hasReach(graphic.kind) && (
        <button
          type="button"
          className="reach"
          style={at([places[0]![0] + reach, places[0]![1]])}
          aria-label={`${label}, veľkosť`}
          onPointerDown={(e) =>
            drag(e, ([x]) => {
              const wanted = Math.abs(x * CANVAS[0] - places[0]![0]) / Math.max(1, reach);
              return { ...graphic, protected: true, reach: Math.round(Math.min(6000, Math.max(100, graphic.reach * wanted))) };
            })
          }
          onClick={(e) => e.stopPropagation()}
        />
      )}
      {(aimed || following) && <p role="status">{following ? 'Sledujem miesto v zábere…' : 'Klikni v obraze na miesto, ktoré chceš označiť.'}</p>}
    </div>
  );
}
