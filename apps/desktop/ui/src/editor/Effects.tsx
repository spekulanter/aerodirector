import { useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { applyRecipe, nearestCut, OFFERED_EFFECTS, RECIPES } from '../film/effects.ts';
import type { Recipe, RecipeId } from '../film/effects.ts';
import { slowest } from '../film/edit.ts';
import { bodyOf, clipAt, RAMPS } from '../film/model.ts';
import type { Clip, ReadyRamp } from '../film/model.ts';
import { arrivalOf } from '../player/CloserHandle.tsx';
import { closerOf, MOTIONS } from '../player/effects.ts';
import type { Look } from '../player/grade.ts';
import { TRANSITION_GROUPS } from '../player/transitions.ts';
import type { Transition } from '../player/transitions.ts';
import { Segment } from '../ui/parts.tsx';
import { Tile, usePictures, useShown } from './EffectTile.tsx';
import type { Pictures } from './EffectTile.tsx';
import { LookGrid } from './Inspector.tsx';
import { USUAL_PLACE } from './MotionPick.tsx';
import { effects, motionName, motions, ramps, recipes, transitionGroups, transitions } from '../i18n/sk.ts';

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

function Group({ title, choice = true, children }: { title: string; choice?: boolean; children: ReactNode }) {
  return (
    <section className="effect-group" aria-label={title} {...(choice ? { role: 'radiogroup' } : {})}>
      {children}
    </section>
  );
}

/** Every way from one shot to the next, the lively ones first. */
export function Transitions({ pictures, disabled, chosen, onUse }: {
  pictures: Pictures;
  disabled: boolean;
  chosen: (transition: Transition) => boolean;
  onUse: (recipe: { transition: Transition }) => void;
}) {
  return TRANSITION_TILES.map(({ id, tiles }) => (
    <div key={id} className="transition-group">
      <h3>{transitionGroups[id]}</h3>
      <Group title={transitionGroups[id]}>
        {tiles.map(({ transition, recipe }) => (
          <Tile
            key={transition}
            name={transitions[transition]}
            recipe={recipe}
            pictures={pictures}
            rest={transition === 'none' ? 1 : 0.42}
            chosen={chosen(transition)}
            disabled={disabled}
            onUse={() => onUse(recipe)}
          />
        ))}
      </Group>
    </div>
  ));
}

/** Everything the film can do, shown on the person's own shots. */
export function EffectsTab() {
  const { film, clock, marked, select, apply, shot, video, setAim } = useFilm();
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
  const show = useShown();
  const use = (label: string, recipe: Recipe) => {
    show(targets[0] ?? null);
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
          <Transitions
            pictures={pictures}
            disabled={none}
            chosen={(transition) => same('transition', transition)}
            onUse={(recipe) => use('Prechod', recipe)}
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
                chosen={same('effect', effect)}
                disabled={none}
                onUse={() => use('Efekt', recipe)}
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
              onUse={() => {
                const [only] = targets;
                if (targets.length !== 1 || !only) return use('Pohyb obrazu', TO_PLACE);
                apply('Pohyb obrazu', (f) => applyRecipe(f, targets, TO_PLACE, video));
                select(only);
                clock.pause();
                clock.seek(arrivalOf(film, only, USUAL_PLACE) ?? clock.frame);
                setAim(only);
              }}
            />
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
            picture={first ? shot(first.shot)?.pictures[1] : undefined}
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
