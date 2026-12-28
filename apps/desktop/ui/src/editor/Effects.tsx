import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { applyRecipe, nearestCut, RECIPES } from '../film/effects.ts';
import type { Recipe, RecipeId } from '../film/effects.ts';
import { slowest } from '../film/edit.ts';
import { clipAt, placed, progress, RAMPS, toFrames } from '../film/model.ts';
import type { Clip, Film, ReadyRamp } from '../film/model.ts';
import { EFFECTS, MOTIONS } from '../player/effects.ts';
import { NO_ADJUST } from '../player/grade.ts';
import type { Look } from '../player/grade.ts';
import { Stage } from '../player/stage.ts';
import type { Layer, Motion } from '../player/stage.ts';
import { TRANSITIONS } from '../player/transitions.ts';
import type { Transition } from '../player/transitions.ts';
import { Segment } from '../ui/parts.tsx';
import { LookGrid } from './Inspector.tsx';
import { effects, motions, ramps, recipes, transitions } from '../i18n/sk.ts';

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

interface Pictures {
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
  const layer = (picture: HTMLImageElement, motion: Motion, at: number, effect: Layer['effect']): Layer => ({
    picture,
    width: picture.naturalWidth,
    height: picture.naturalHeight,
    grade: { clip: NO_ADJUST, clipLook: 'none', film: style.adjust, filmLook: style.look, strength: style.strength },
    motion,
    effect,
    part: at,
    seconds: (t * ROUND) / 1000,
    beat: ((t * ROUND) / 1000) % 0.5,
    strong: STRONG,
  });
  const motion = alone ? (moves && recipe.motion === undefined ? 'drift_right' : 'none') : recipe.motion!;
  drawer.draw({
    now: layer(now, motion, part, effect),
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
      paint(context, pictures, recipe, rest);
      return;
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

/** One effect: it moves under the pointer, a click puts it into the film. */
function Tile({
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
  onUse: () => void;
}) {
  const [moving, setMoving] = useState(false);
  return (
    <button
      type="button"
      className="effect"
      {...(chosen === undefined ? {} : { role: 'radio', 'aria-checked': chosen })}
      disabled={disabled}
      onClick={onUse}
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

const TRANSITION_TILES = TRANSITIONS.map((transition) => ({ transition, recipe: { transition } }));
const MOTION_TILES = MOTIONS.map((motion) => ({ motion, recipe: { motion } }));
const SPEED_TILES = [50, 100, 150, 200, 400].map((percent) => ({ percent, recipe: { percent } }));
const EFFECT_TILES = EFFECTS.map((effect) => ({ effect, recipe: { effect } }));
const RAMP_TILES = RAMPS.map((ramp) => ({ ramp, recipe: { ramp } }));
const RAMP_SIGNS: Record<ReadyRamp, string> = { none: '→', speed_up: '↗', slow_down: '↘', dip: '↘↗', surge: '↗↘', freeze: '❚❚' };
const RECIPE_IDS = Object.keys(RECIPES) as RecipeId[];

const KINDS = [
  { value: 'ready', text: 'Hotové' },
  { value: 'cut', text: 'Prechody' },
  { value: 'effect', text: 'Efekty' },
  { value: 'move', text: 'Zoom' },
  { value: 'speed', text: 'Rýchlosť' },
  { value: 'look', text: 'Farby' },
] as const;
type Kind = (typeof KINDS)[number]['value'];

function Group({ title, choice = true, children }: { title: string; choice?: boolean; children: ReactNode }) {
  return (
    <section className="effect-group" aria-label={title} {...(choice ? { role: 'radiogroup' } : {})}>
      {children}
    </section>
  );
}

/** Everything the film can do, shown on the person's own shots. */
export function EffectsTab() {
  const { film, clock, marked, apply, shot, video } = useFilm();
  const [kind, setKind] = useState<Kind>('ready');
  const [reach, setReach] = useState<'one' | 'all'>('one');
  const playhead = useSyncExternalStore(clock.listen, () => clipAt(film, clock.frame)?.clip.id ?? null);
  const cut = useSyncExternalStore(clock.listen, () => nearestCut(film, clock.frame));

  const cuts = kind === 'cut';
  const all = film.clips.slice(cuts ? 1 : 0).map((c) => c.id);
  const own = marked.filter((id) => film.clips.some((c) => c.id === id));
  const chosen = own.length > 0 ? own.filter((id) => all.includes(id)) : [cuts ? cut : playhead].filter((id) => id !== null);
  const targets = reach === 'all' ? all : chosen;
  const first = film.clips.find((c) => c.id === targets[0]);
  const at = first ? film.clips.indexOf(first) : -1;

  const still = (clip: Clip | undefined, which: number) => (clip ? shot(clip.shot)?.pictures[which] : undefined);
  // A ready-made opening has no pictures of shots; another clip stands in.
  const seen = film.clips.filter((c) => still(c, 1));
  const now = usePicture(still(first ?? film.clips[1], 1) ?? still(seen[1] ?? seen[0], 1));
  const before = usePicture(still(film.clips[Math.max(0, at - 1)], 2) ?? still(seen[0], 2));
  const { style } = film;
  const [pictures, setPictures] = useState<Pictures>({ before, now, style });
  useEffect(() => setPictures({ before, now, style }), [before, now, style]);

  // What was just chosen is played once: a second before it to a second after.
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
  const use = (label: string, recipe: Recipe) => {
    wanted.current = targets[0] ?? null;
    apply(label, (f) => applyRecipe(f, targets, recipe, video));
  };

  const same = <K extends keyof Clip>(key: K, value: Clip[K]) =>
    targets.length > 0 && film.clips.filter((c) => targets.includes(c.id)).every((c) => c[key] === value);
  const source = first && video(first.video);
  const least = source ? slowest(film, source) : 100;
  const none = targets.length === 0;
  const place =
    own.length > 1 ? `Označené (${own.length})` : first && reach === 'one' ? `${cuts ? 'Strih pred záberom' : 'Záber'} ${at + 1}` : cuts ? 'Jeden strih' : 'Jeden záber';

  return (
    <>
      <div className="effect-head">
        <div className="chips" role="radiogroup" aria-label="Druh efektu">
          {KINDS.map((k) => (
            <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} onClick={() => setKind(k.value)}>
              {k.text}
            </button>
          ))}
        </div>
        <Segment
          label="Kam sa použije"
          value={reach}
          onChange={setReach}
          options={[
            { value: 'one', text: place },
            { value: 'all', text: cuts ? 'Všetky strihy' : 'Celý film' },
          ]}
        />
      </div>
      <div className="library-body">
        {film.clips.length === 0 && <p className="hint">Najprv daj do filmu nejaké zábery.</p>}
        {none && film.clips.length > 0 && <p className="hint">Prvý záber nemá pred sebou žiadny iný. Označ ďalší.</p>}
        {kind === 'ready' && (
          <Group title="Hotové efekty" choice={false}>
            {RECIPE_IDS.map((id) => (
              <Tile
                key={id}
                name={recipes[id].name}
                note={recipes[id].about}
                recipe={RECIPES[id]}
                pictures={pictures}
                rest={RECIPES[id].transition ? 0.3 : 0.8}
                disabled={none}
                onUse={() => use(recipes[id].name, RECIPES[id])}
              />
            ))}
          </Group>
        )}
        {cuts && (
          <Group title="Prechody">
            {TRANSITION_TILES.map(({ transition, recipe }) => (
              <Tile
                key={transition}
                name={transitions[transition satisfies Transition]}
                recipe={recipe}
                pictures={pictures}
                rest={transition === 'none' ? 1 : 0.42}
                chosen={same('transition', transition)}
                disabled={none}
                onUse={() => use('Prechod', recipe)}
              />
            ))}
          </Group>
        )}
        {kind === 'effect' && (
          <Group title="Efekty na záber">
            {EFFECT_TILES.map(({ effect, recipe }) => (
              <Tile
                key={effect}
                name={effects[effect]}
                recipe={recipe}
                pictures={pictures}
                chosen={same('effect', effect)}
                disabled={none}
                onUse={() => use('Efekt', recipe)}
              />
            ))}
          </Group>
        )}
        {kind === 'move' && (
          <Group title="Zoom a pohyb obrazu">
            {MOTION_TILES.map(({ motion, recipe }) => (
              <Tile
                key={motion}
                name={motions[motion]}
                recipe={recipe}
                pictures={pictures}
                chosen={same('motion', motion)}
                disabled={none}
                onUse={() => use('Pohyb obrazu', recipe)}
              />
            ))}
          </Group>
        )}
        {kind === 'speed' && (
          <>
            <Group title="Rýchlosť">
              {SPEED_TILES.map(({ percent, recipe }) => (
                <Tile
                  key={percent}
                  name={percent === 100 ? 'Normálne' : percent < 100 ? 'Spomalene' : `${percent / 100}× rýchlejšie`.replace('.', ',')}
                  badge={percent === 50 ? '½×' : `${percent / 100}×`.replace('.', ',')}
                  {...(percent < least ? { note: 'Bude sa trhať, video má málo snímok.', warn: true } : {})}
                  recipe={recipe}
                  pictures={pictures}
                  chosen={same('percent', percent)}
                  disabled={none}
                  onUse={() => use('Rýchlosť', recipe)}
                />
              ))}
            </Group>
            <h3>Priebeh v zábere</h3>
            <Group title="Priebeh rýchlosti">
              {RAMP_TILES.map(({ ramp, recipe }) => (
                <Tile
                  key={ramp}
                  name={ramps[ramp]}
                  badge={RAMP_SIGNS[ramp]}
                  recipe={recipe}
                  pictures={pictures}
                  chosen={same('ramp', ramp)}
                  disabled={none}
                  onUse={() => use('Priebeh rýchlosti', recipe)}
                />
              ))}
            </Group>
          </>
        )}
        {kind === 'look' && (
          <LookGrid
            value={reach === 'all' ? film.style.look : (first?.look ?? 'none')}
            picture={still(first, 1)}
            onChange={(look: Look) =>
              reach === 'all'
                ? apply('Farby filmu', (f) => ({ ...f, style: { ...f.style, look } }))
                : apply('Filter záberu', (f) => ({ ...f, clips: f.clips.map((c) => (targets.includes(c.id) ? { ...c, look } : c)) }))
            }
          />
        )}
      </div>
    </>
  );
}
