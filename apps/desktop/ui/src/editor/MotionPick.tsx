// How the picture of a clip moves, and the way to a place of its own.

import { Crosshair } from 'lucide-react';
import { change } from '../film/edit.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { motionName, ways } from '../i18n/sk.ts';
import { arrivalOf } from '../player/CloserHandle.tsx';
import { closerOf, LEAST_ZOOM, MOST_ZOOM, MOTIONS, WAYS } from '../player/effects.ts';
import type { Closer, Motion } from '../player/effects.ts';
import { Button, Pick, Segment, Slider } from '../ui/parts.tsx';

/** Where the camera goes until somebody says otherwise. */
export const USUAL_PLACE: Closer = { spot: { x: 5000, y: 5000 }, zoom: 160, way: 'in', quick: false };

const READY = MOTIONS.map((motion) => ({ value: motion as string, text: motionName(motion) }));

/** `clip` is there when one clip is chosen: only then a place can be marked. */
export function MotionPick({ value, clip, onChange }: { value: Motion; clip?: string; onChange: (motion: Motion) => void }) {
  const { film, clock, aim, setAim, apply } = useFilm();
  const to = closerOf(value);
  const open = clip !== undefined && aim === clip;
  const show = (place: Closer) => {
    if (clip === undefined) return;
    // The picture in which the camera is there.
    const at = arrivalOf(film, clip, place);
    clock.pause();
    if (at !== null) clock.seek(at);
    setAim(clip);
  };
  const set = (values: Partial<Closer>) =>
    apply('Pohyb obrazu', (f) => change(f, clip!, { motion: { to: { ...to!, ...values } } }), { join: true });
  return (
    <>
      <Pick
        label="Pohyb obrazu"
        value={to ? 'to' : (value as string)}
        options={clip !== undefined || to ? [...READY, { value: 'to', text: motionName({ to: USUAL_PLACE }) }] : READY}
        onChange={(motion) => {
          onChange(motion === 'to' ? { to: USUAL_PLACE } : (motion as Motion));
          if (motion === 'to') show(USUAL_PLACE);
          else setAim(null);
        }}
      />
      {to && clip !== undefined && (
        <div className="closer-panel">
          <Button tone={open ? 'main' : 'plain'} onClick={() => (open ? setAim(null) : show(to))}>
            <Crosshair /> {open ? 'Hotovo' : 'Vybrať miesto v obraze'}
          </Button>
          {open && <p className="hint">Potiahni rámček na miesto, za roh zmeníš jeho veľkosť. Vidíš chvíľu, keď je tam kamera.</p>}
          <Segment
            label="Ako sa tam dostane"
            value={to.way}
            options={WAYS.map((way) => ({ value: way, text: ways[way] }))}
            onChange={(way) => {
              set({ way });
              if (open) show({ ...to, way });
            }}
          />
          <Slider label="Veľkosť miesta" min={LEAST_ZOOM} max={MOST_ZOOM} step={5} neutral={160} unit=" %" value={to.zoom} onChange={(zoom) => set({ zoom })} />
          {to.zoom > 200 && <p className="hint">Nad 200 % môže byť obraz v 4K filme menej ostrý.</p>}
          {to.way !== 'stay' && (
            <label className="field check">
              <input type="checkbox" checked={to.quick} onChange={(e) => set({ quick: e.target.checked })} />
              Prudko, za necelú sekundu
            </label>
          )}
        </div>
      )}
    </>
  );
}
