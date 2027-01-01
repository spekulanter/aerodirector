// Small moving pictures of effects, drawn from the person's own shots with the
// formulas of the film.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Recipe } from '../film/effects.ts';
import type { Thing } from '../film/trial.ts';
import { useThing } from '../ui/drag.tsx';
import { placed, progress, toFrames } from '../film/model.ts';
import type { Clip, Film } from '../film/model.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { Stage } from '../player/stage.ts';
import type { Layer, Motion } from '../player/stage.ts';

const WIDTH = 160;
const HEIGHT = 90;
/** One round of a preview in milliseconds. */
const ROUND = 1900;
/** A move has to be seen on a picture as small as a stamp. */
const STRONG = 4;

/** All previews are drawn by one stage: a browser gives only a few. */
let shared: Stage | null | undefined;
let surface: HTMLCanvasElement;
function stage(): Stage | null {
  if (shared === undefined) {
    surface = document.createElement('canvas');
    surface.width = WIDTH;
    surface.height = HEIGHT;
    surface.addEventListener('webglcontextlost', () => (shared = undefined), { once: true });
    try {
      shared = new Stage(surface);
    } catch {
      shared = null;
    }
  }
  return shared;
}

function usePicture(src: string | undefined): HTMLImageElement | null {
  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    setPicture(null);
    if (!src) return;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => setPicture(image);
    image.src = src;
    return () => {
      image.onload = null;
    };
  }, [src]);
  return picture;
}

export interface Pictures {
  before: HTMLImageElement | null;
  now: HTMLImageElement | null;
  style: Film['style'];
}

/** What a recipe looks like after `t` of its round, 0 to 1. */
function paint(context: CanvasRenderingContext2D, { before, now, style }: Pictures, recipe: Recipe, t: number) {
  const drawer = stage();
  if (!drawer || !now) return;
  const joins = recipe.transition !== undefined && recipe.transition !== 'none';
  const moves = recipe.motion !== undefined || recipe.percent !== undefined || recipe.ramp !== undefined;
  // The transition first, then what the clip does.
  const blend = joins ? Math.min(1, Math.max(0, (t - 0.12) / (moves ? 0.4 : 0.7))) : 1;
  const run = progress(recipe.ramp ?? 'none', t);
  // Speed alone shows as a flight to the side, there and back when it is fast.
  const alone = recipe.motion === undefined || recipe.motion === 'none';
  const far = ((recipe.percent ?? 100) / 200) * run;
  const part = alone && (recipe.percent !== undefined || recipe.ramp !== undefined) ? 1 - Math.abs(1 - (far % 2)) : run;
  const effect = recipe.effect ?? 'none';
  // Black comes at the end, a jump goes nearer in steps.
  const dark = Math.min(1, Math.max(0, (t - 0.5) / 0.2));
  const layer = (picture: HTMLImageElement, motion: Motion, at: number, effect: Layer['effect']): Layer => ({
    picture,
    width: picture.naturalWidth,
    height: picture.naturalHeight,
    grade: { clip: NO_ADJUST, clipLook: 'none', film: style.adjust, filmLook: style.look, strength: style.strength },
    motion,
    effect,
    part: at,
    seconds: (t * ROUND) / 1000,
    ...(effect === 'blackout' ? { effectNow: { part: at, seconds: 0, strength: dark } } : {}),
    length: ROUND / 1000,
    beat: ((t * ROUND) / 1000) % 0.5,
    strong: STRONG,
  });
  const motion = recipe.jumps ? 'push_in' : alone ? (moves && recipe.motion === undefined ? 'drift_right' : 'none') : recipe.motion!;
  drawer.draw({
    now: layer(now, motion, recipe.jumps ? (t < 0.5 ? 0 : Math.ceil((t - 0.5) * 6) / 3) : part, effect),
    before: blend < 1 ? layer(before ?? now, 'none', 0, 'none') : null,
    transition: recipe.transition ?? 'none',
    blend: joins ? blend : 1,
    frames: 15,
    vignette: 0,
    grain: 0,
    light: 1,
    bar: 0,
  });
  context.drawImage(surface, 0, 0);
}

function Preview({ pictures, recipe, moving, rest }: { pictures: Pictures; recipe: Recipe; moving: boolean; rest: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    if (!moving) {
      const draw = () => paint(context, pictures, recipe, rest);
      draw();
      // The card may still be preparing this effect.
      return stage()?.listen(draw);
    }
    let next = 0;
    const started = performance.now();
    const step = (time: number) => {
      // A short stop at the end shows where it leads.
      const t = (((time - started) / ROUND) % 1) * 1.15;
      paint(context, pictures, recipe, Math.min(1, Math.max(0, t)));
      next = requestAnimationFrame(step);
    };
    next = requestAnimationFrame(step);
    return () => cancelAnimationFrame(next);
  }, [pictures, recipe, moving, rest]);
  return <canvas ref={canvas} width={WIDTH} height={HEIGHT} aria-hidden="true" />;
}

/** One effect: it moves under the pointer. For a chosen cut a click uses it;
 * in the library it is a thing to look at and to drag. */
export function Tile({
  name,
  note,
  warn = false,
  badge,
  recipe,
  pictures,
  rest = 0.5,
  chosen,
  disabled,
  onUse,
  thing,
}: {
  name: string;
  note?: string;
  warn?: boolean;
  badge?: string;
  recipe: Recipe;
  pictures: Pictures;
  rest?: number;
  chosen?: boolean;
  disabled: boolean;
  onUse?: () => void;
  thing?: Thing;
}) {
  const [moving, setMoving] = useState(false);
  const handle = useThing();
  return (
    <button
      type="button"
      className="effect"
      {...(thing ? { 'data-now': chosen } : chosen === undefined ? {} : { role: 'radio', 'aria-checked': chosen })}
      disabled={disabled}
      {...(thing ? handle(thing) : { onClick: onUse })}
      onPointerEnter={() => setMoving(true)}
      onPointerLeave={() => setMoving(false)}
      onFocus={() => setMoving(true)}
      onBlur={() => setMoving(false)}
    >
      <span className="effect-picture">
        <Preview pictures={pictures} recipe={recipe} moving={moving} rest={rest} />
        {badge && <b>{badge}</b>}
      </span>
      <span>{name}</span>
      {note && <small className={warn ? 'warn' : ''}>{note}</small>}
    </button>
  );
}

/** The end of the clip before and a picture of this one. */
export function usePictures(clip: Clip | undefined): Pictures {
  const { film, shot } = useFilm();
  const still = (c: Clip | undefined, which: number) => (c ? shot(c.shot)?.pictures[which] : undefined);
  const at = clip ? film.clips.indexOf(clip) : -1;
  // A ready-made opening has no pictures of shots; another clip stands in.
  const seen = film.clips.filter((c) => still(c, 1));
  const now = usePicture(still(clip ?? film.clips[1], 1) ?? still(seen[1] ?? seen[0], 1));
  const before = usePicture(still(film.clips[Math.max(0, at - 1)], 2) ?? still(seen[0], 2));
  const { style } = film;
  const [pictures, setPictures] = useState<Pictures>({ before, now, style });
  useEffect(() => setPictures({ before, now, style }), [before, now, style]);
  return pictures;
}

/** Plays what was just chosen once: a second before the clip to a second after
 * its start. The film has to have the change first, so it is only announced. */
export function useShown(): (id: string | null) => void {
  const { film, clock } = useFilm();
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const show = useCallback(
    (next: Film, id: string) => {
      const here = placed(next).find((p) => p.clip.id === id);
      if (!here) return;
      stop.current?.();
      const lead = toFrames(0.8, next.rate);
      const end = here.at + Math.min(here.clip.frames, Math.max(here.clip.transitionFrames + lead, lead * 3));
      clock.pause();
      clock.seek(here.at - (here.clip.transitionFrames > 0 ? lead : 0));
      clock.play();
      const off = clock.listen(() => {
        if (clock.playing && clock.frame < end) return;
        off();
        clock.pause();
      });
      stop.current = off;
    },
    [clock],
  );
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    if (wanted.current) show(film, wanted.current);
    wanted.current = null;
  }, [film, show]);
  return useCallback((id) => {
    wanted.current = id;
  }, []);
}
