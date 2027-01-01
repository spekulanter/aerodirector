import { useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { applyRecipe, nearestCut, OFFERED_EFFECTS, RECIPES } from '../film/effects.ts';
import type { Recipe, RecipeId } from '../film/effects.ts';
import { slowest } from '../film/edit.ts';
import { bodyOf, clipAt, musicSpan, placed, RAMPS } from '../film/model.ts';
import { beatFrames } from '../film/sounds.ts';
import type { Clip, Film, ReadyRamp } from '../film/model.ts';
import { arrivalOf } from '../player/CloserHandle.tsx';
import { closerOf, MOTIONS } from '../player/effects.ts';
import type { Look } from '../player/grade.ts';
import { lookAtClip } from '../film/trial.ts';
import type { Landing, Thing } from '../film/trial.ts';
import { TRANSITION_GROUPS } from '../player/transitions.ts';
import type { Transition } from '../player/transitions.ts';
import { Segment } from '../ui/parts.tsx';
import { Tile, usePictures } from './EffectTile.tsx';
import type { Pictures } from './EffectTile.tsx';
import { LookGrid } from './Inspector.tsx';
import { USUAL_PLACE } from './MotionPick.tsx';
import { effects, looks, motionName, motions, ramps, recipes, transitionGroups, transitions } from '../i18n/sk.ts';

const TRANSITION_TILES = TRANSITION_GROUPS.map(({ id, items }) => ({
  id,
  tiles: items.map((transition) => ({ transition, recipe: { transition } })),
}));
const MOTION_TILES = MOTIONS.map((motion) => ({ motion, recipe: { motion } }));
const TO_PLACE = { motion: { to: USUAL_PLACE } };
const SPEED_TILES = [50, 100, 150, 200, 400].map((percent) => ({ percent, recipe: { percent } }));
const EFFECT_TILES = OFFERED_EFFECTS.map((effect) => ({ effect, recipe: { effect } }));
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

function Group({ title, choice = false, children }: { title: string; choice?: boolean; children: ReactNode }) {
  return (
    <section className="effect-group" aria-label={title} {...(choice ? { role: 'radiogroup' } : {})}>
      {children}
    </section>
  );
}

/** Every way from one shot to the next, the lively ones first. */
export function Transitions({ pictures, disabled, chosen, onUse, thing }: {
  pictures: Pictures;
  disabled: boolean;
  chosen: (transition: Transition) => boolean;
  /** For a chosen cut. */
  onUse?: (recipe: { transition: Transition }) => void;
  /** In the library. */
  thing?: (name: string, recipe: { transition: Transition }) => Thing;
}) {
  return TRANSITION_TILES.map(({ id, tiles }) => (
    <div key={id} className="transition-group">
      <h3>{transitionGroups[id]}</h3>
      <Group title={transitionGroups[id]} choice={!thing}>
        {tiles.map(({ transition, recipe }) => (
          <Tile
            key={transition}
            name={transitions[transition]}
            recipe={recipe}
            pictures={pictures}
            rest={transition === 'none' ? 1 : 0.42}
            chosen={chosen(transition)}
            disabled={disabled}
            {...(thing ? { thing: thing(transitions[transition], recipe) } : { onUse: () => onUse?.(recipe) })}
          />
        ))}
      </Group>
    </div>
  ));
}

/** Everything the film can do, shown on the person's own shots. */
export function EffectsTab() {
  const { film, desk, clock, tracks, marked, select, apply, shot, video, setAim } = useFilm();
  const [kind, setKind] = useState<Kind>('ready');
  const [reach, setReach] = useState<'one' | 'all'>('one');
  const playhead = useSyncExternalStore(clock.listen, () => clipAt(film, clock.frame)?.clip.id ?? null);
  const cut = useSyncExternalStore(clock.listen, () => nearestCut(film, clock.frame));

  const cuts = kind === 'cut';
  const body = bodyOf(film, video);
  const able = film.clips.slice(cuts ? 1 : 0).map((c) => c.id);
  const all = body.slice(cuts ? 1 : 0).map((c) => c.id);
  const own = marked.filter((id) => film.clips.some((c) => c.id === id));
  const chosen = own.length > 0 ? own.filter((id) => able.includes(id)) : [cuts ? cut : playhead].filter((id) => id !== null);
  const targets = reach === 'all' ? all : chosen;
  const first = film.clips.find((c) => c.id === targets[0]);
  const at = first ? film.clips.indexOf(first) : -1;

  const pictures = usePictures(first);
  /** What it goes on when it is let go there: a marked clip takes the other
   * marked ones along. */
  const onto = ({ clip, cut: on }: Landing): string[] => {
    if (reach === 'all') return all;
    const one = cuts ? on : clip;
    if (one === null || !able.includes(one)) return [];
    return own.length > 1 && own.includes(one) ? chosen : [one];
  };
  /** Something that changes clips, shown on the chosen ones. */
  const thingOf = (label: string, name: string, change: (f: Film, ids: string[]) => Film, then?: (ids: string[]) => boolean): Thing => ({
    key: `effect:${label}:${name}`,
    name,
    lands: cuts && reach === 'one' ? 'cut' : 'clip',
    onto,
    look: () => (targets.length > 0 ? lookAtClip(change(film, targets), targets[0]!, cuts) : null),
    put: (landing) => {
      const ids = onto(landing);
      if (ids.length === 0) return;
      apply(label, (f) => change(f, ids));
      if (then?.(ids)) return;
      const { clip, at } = placed(desk.film).find((p) => p.clip.id === ids[0]) ?? {};
      if (clip && at !== undefined) clock.seek(at + Math.floor(cuts && clip.transitionFrames > 0 ? clip.transitionFrames / 2 : clip.frames / 3));
    },
  });
  const thing = (label: string, name: string, recipe: Recipe) => thingOf(label, name, (f, ids) => applyRecipe(f, ids, recipe, video, recipe.jumps ? beatFrames(f, tracks, musicSpan(f, video)) : []));
  /** Where to zoom is marked in the picture right after it. */
  const toPlace = thingOf(
    'Pohyb obrazu',
    motionName(TO_PLACE.motion),
    (f, ids) => applyRecipe(f, ids, TO_PLACE, video),
    (ids) => {
      const [only] = ids;
      if (ids.length !== 1 || !only) return false;
      select(only);
      clock.pause();
      clock.seek(arrivalOf(desk.film, only, USUAL_PLACE) ?? clock.frame);
      setAim(only);
      return true;
    },
  );
  const looksOf = (look: Look): Thing =>
    reach === 'all'
      ? {
          ...thingOf('Farby filmu', looks[look], (f) => ({ ...f, style: { ...f.style, look } })),
          look: () => lookAtClip({ ...film, style: { ...film.style, look } }, first?.id ?? null),
        }
      : thingOf('Filter záberu', looks[look], (f, ids) => ({ ...f, clips: f.clips.map((c) => (ids.includes(c.id) ? { ...c, look } : c)) }));

  const same = <K extends keyof Clip>(key: K, value: Clip[K]) =>
    targets.length > 0 && film.clips.filter((c) => targets.includes(c.id)).every((c) => c[key] === value);
  const source = first && video(first.video);
  const least = source ? slowest(film, source) : 100;
  const none = targets.length === 0;
  const place = own.length > 1 ? `Označené (${own.length})` : cuts ? 'Jeden strih' : 'Jeden záber';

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
        {film.clips.length > 0 && !none && (
          <p className="hint">
            Klikni a uvidíš ho na {cuts && at > 0 ? `strihu medzi zábermi ${at} a ${at + 1}` : `zábere ${at + 1}`}. Potiahni ho na{' '}
            {reach === 'all' ? 'časovú os a pôjde na celý film' : cuts ? 'strih, na ktorý má ísť' : 'záber, na ktorý má ísť'}.
          </p>
        )}
        {kind === 'ready' && (
          <Group title="Hotové efekty">
            {RECIPE_IDS.map((id) => (
              <Tile
                key={id}
                name={recipes[id].name}
                note={recipes[id].about}
                recipe={RECIPES[id]}
                pictures={pictures}
                rest={RECIPES[id].transition ? 0.3 : 0.8}
                disabled={none}
                thing={thing(recipes[id].name, recipes[id].name, RECIPES[id])}
              />
            ))}
          </Group>
        )}
        {cuts && (
          <Transitions
            pictures={pictures}
            disabled={none}
            chosen={(transition) => same('transition', transition)}
            thing={(name, recipe) => thing('Prechod', name, recipe)}
          />
        )}
        {kind === 'effect' && (
          <Group title="Efekty na záber">
            {EFFECT_TILES.map(({ effect, recipe }) => (
              <Tile
                key={effect}
                name={effects[effect]}
                recipe={recipe}
                pictures={pictures}
                rest={effect === 'blackout' ? 0.63 : 0.5}
                chosen={same('effect', effect)}
                disabled={none}
                thing={thing('Efekt', effects[effect], recipe)}
              />
            ))}
          </Group>
        )}
        {kind === 'move' && (
          <Group title="Zoom a pohyb obrazu">
            <Tile
              name={motionName(TO_PLACE.motion)}
              note="Miesto označíš v obraze."
              recipe={TO_PLACE}
              pictures={pictures}
              chosen={targets.length > 0 && film.clips.filter((c) => targets.includes(c.id)).every((c) => closerOf(c.motion))}
              disabled={none}
              thing={toPlace}
            />
            {MOTION_TILES.map(({ motion, recipe }) => (
              <Tile
                key={motion}
                name={motions[motion]}
                recipe={recipe}
                pictures={pictures}
                chosen={same('motion', motion)}
                disabled={none}
                thing={thing('Pohyb obrazu', motions[motion], recipe)}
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
                  thing={thing('Rýchlosť', `${percent} %`, recipe)}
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
                  thing={thing('Priebeh rýchlosti', ramps[ramp], recipe)}
                />
              ))}
            </Group>
          </>
        )}
        {kind === 'look' && (
          <LookGrid
            value={reach === 'all' ? film.style.look : (first?.look ?? 'none')}
            picture={first ? shot(first.shot)?.pictures[1] : undefined}
            thing={looksOf}
          />
        )}
      </div>
    </>
  );
}
