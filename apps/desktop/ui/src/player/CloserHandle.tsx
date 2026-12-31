// The frame around the place a clip zooms to. While it is open the whole
// picture stands still, so the place can be found.

import { useEffect, useRef } from 'react';
import type { KeyboardEvent, PointerEvent as Press } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { change } from '../film/edit.ts';
import { filmFrames, placed } from '../film/model.ts';
import type { Clip, Film } from '../film/model.ts';
import { follow } from '../ui/drag.tsx';
import { useFrame, usePlaying } from './clock.ts';
import { closerOf, LEAST_ZOOM, markedPart, MOST_ZOOM } from './effects.ts';
import type { Closer } from './effects.ts';
import { ARROWS, STEP } from './GraphicLayer.tsx';

/** The clip whose place is being chosen in this frame, if any. */
export function aimedClip(film: Film, aim: string | null, frame: number): Clip | null {
  const here = placed(film).find((p) => p.clip.id === aim && p.at <= frame && frame < p.at + p.clip.frames);
  return here && closerOf(here.clip.motion) ? here.clip : null;
}

/** Frame of the film in which the camera has reached the place: the drone flies
 * on, so the place is chosen in that very picture. */
export function arrivalOf(film: Film, id: string, to: Closer): number | null {
  const here = placed(film).find((p) => p.clip.id === id);
  if (!here) return null;
  const last = here.clip.frames - 1;
  const quick = Math.round((0.7 * film.rate.num) / film.rate.den);
  const local = to.way === 'out' ? 0 : to.way === 'in' ? (to.quick ? Math.min(quick, last) : last) : Math.round(last / 2);
  return Math.min(here.at + local, filmFrames(film) - 1);
}

const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;

export function CloserHandle() {
  const { film, clock, aim, apply, setAim } = useFilm();
  const frame = useFrame(clock);
  const playing = usePlaying(clock);
  const layer = useRef<HTMLDivElement>(null);
  const hold = useRef<HTMLButtonElement>(null);
  const clip = playing ? null : aimedClip(film, aim, frame);
  const id = clip?.id;
  useEffect(() => {
    if (id) hold.current?.focus({ preventScroll: true });
  }, [id]);
  const to = clip && closerOf(clip.motion);
  if (!clip || !to) return null;
  const [left, top, wide] = markedPart(to);
  // The middle as the camera uses it: the place cannot leave the picture.
  const middle = [left + wide / 2, top + wide / 2] as const;
  const put = (values: Partial<Closer>) =>
    apply('Miesto zoomu', (f) => change(f, clip.id, { motion: { to: { ...to, ...values } } }), { join: true });
  const place = (x: number, y: number) => {
    const inside = (v: number) => Math.round(Math.min(1 - wide / 2, Math.max(wide / 2, v)) * 10_000);
    put({ spot: { x: inside(x), y: inside(y) } });
  };
  const size = (zoom: number) =>
    put({
      zoom: Math.round(Math.min(MOST_ZOOM, Math.max(LEAST_ZOOM, zoom))),
      spot: { x: Math.round(middle[0] * 10_000), y: Math.round(middle[1] * 10_000) },
    });

  const drag = (e: Press, corner: boolean) => {
    e.stopPropagation();
    e.preventDefault();
    const all = layer.current?.getBoundingClientRect();
    if (e.button !== 0 || !all) return;
    hold.current?.focus();
    const start = [e.clientX, e.clientY] as const;
    follow(
      (m) => {
        if (!corner) return place(middle[0] + (m.clientX - start[0]) / all.width, middle[1] + (m.clientY - start[1]) / all.height);
        const x = Math.abs((m.clientX - all.left) / all.width - middle[0]);
        const y = Math.abs((m.clientY - all.top) / all.height - middle[1]);
        size(50 / Math.max(0.01, x, y));
      },
      () => undefined,
    );
  };
  const key = (e: KeyboardEvent) => {
    const way = ARROWS[e.key];
    const by = e.shiftKey ? STEP * 5 : STEP;
    if (way) place(middle[0] + way[0] * by, middle[1] + way[1] * by);
    else if (e.key === '+' || e.key === '-') size(to.zoom + (e.key === '+' ? 5 : -5));
    else if (e.key === 'Enter' || e.key === 'Escape') setAim(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const percent = (part: number) => `${part * 100}%`;
  return (
    <div className="closer-hold" ref={layer} onClick={(e) => e.stopPropagation()} onWheel={(e) => size(to.zoom - Math.sign(e.deltaY) * 5)}>
      <button
        ref={hold}
        type="button"
        style={{ left: percent(left), top: percent(top), width: percent(wide), height: percent(wide) }}
        aria-label={`Miesto, na ktoré sa záber priblíži, ${to.zoom} %. Posunieš ho myšou alebo šípkami, veľkosť zmeníš plusom a mínusom.`}
        onPointerDown={(e) => drag(e, false)}
        onKeyDown={key}
      >
        {CORNERS.map(([x, y]) => (
          <i key={`${x}${y}`} style={{ left: percent(x), top: percent(y) }} onPointerDown={(e) => drag(e, true)} />
        ))}
      </button>
    </div>
  );
}
