// The places where one shot becomes the next. A button on every cut opens the
// transitions right there, in the quick mode and in the Studio.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as Pointer } from 'react';
import { createPortal } from 'react-dom';
import { Blend, Plus, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { applyRecipe, joinRange } from '../film/effects.ts';
import { change } from '../film/edit.ts';
import { bodyOf, placed } from '../film/model.ts';
import { secondsText } from '../player/clock.ts';
import { transitions } from '../i18n/sk.ts';
import { Button, IconButton, Slider } from '../ui/parts.tsx';
import { Transitions } from './Effects.tsx';
import { usePictures, useShown } from './EffectTile.tsx';

/** Clips narrower than this, in pixels, leave only room for a dot. */
const NARROW = 44;

interface Spot {
  id: string;
  /** Middle of the button in the window. */
  x: number;
  y: number;
}

export function Joins({ wide, left, onDrag }: {
  /** Width of a clip in pixels. */
  wide: (frames: number) => number;
  /** Where a frame of the film lies, for CSS. */
  left: (frame: number) => string | number;
  /** A press on a button may turn into a drag, as anywhere else around it. */
  onDrag?: (e: Pointer) => void;
}) {
  const { film, clock, select } = useFilm();
  const [spot, setSpot] = useState<Spot | null>(null);
  const clips = placed(film);
  return (
    <>
      {clips.slice(1).map(({ clip, at, index }) => {
        const small = Math.min(wide(clip.frames), wide(clips[index - 1]!.clip.frames)) < NARROW;
        const text = transitions[clip.transitionFrames > 0 ? clip.transition : 'none'];
        return (
          <button
            key={clip.id}
            type="button"
            className={`join ${small ? 'small' : ''} ${clip.transitionFrames > 0 ? 'set' : ''} ${spot?.id === clip.id ? 'open' : ''}`}
            style={{ left: left(at) }}
            aria-label={`Prechod medzi záberom ${index} a ${index + 1}: ${text}`}
            title={`Prechod: ${text}`}
            data-help="joins"
            onPointerDown={(e) => {
              e.stopPropagation();
              onDrag?.(e);
            }}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              select(clip.id);
              clock.pause();
              clock.seek(at);
              setSpot({ id: clip.id, x: box.left + box.width / 2, y: box.top });
            }}
          >
            {!small && (clip.transitionFrames > 0 ? <Blend /> : <Plus />)}
          </button>
        );
      })}
      {spot && film.clips.some((c) => c.id === spot.id) && <JoinWindow spot={spot} onClose={() => setSpot(null)} />}
    </>
  );
}

function JoinWindow({ spot, onClose }: { spot: Spot; onClose: () => void }) {
  const { film, video, apply } = useFilm();
  const box = useRef<HTMLDivElement>(null);
  const index = film.clips.findIndex((c) => c.id === spot.id);
  const clip = film.clips[index]!;
  const cuts = bodyOf(film, video).slice(1).map((c) => c.id);
  const pictures = usePictures(clip);
  const show = useShown();
  const range = joinRange(film, clip.id, video);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    const away = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!box.current?.contains(target) && !target.closest('.join')) onClose();
    };
    window.addEventListener('keydown', press, true);
    window.addEventListener('pointerdown', away, true);
    return () => {
      window.removeEventListener('keydown', press, true);
      window.removeEventListener('pointerdown', away, true);
    };
  }, [onClose]);
  // Above the cut, and never outside of the window.
  const [place, setPlace] = useState({ left: spot.x, bottom: 0 });
  useLayoutEffect(() => {
    const half = (box.current?.offsetWidth ?? 0) / 2;
    setPlace({
      left: Math.min(Math.max(spot.x, half + 10), window.innerWidth - half - 10),
      bottom: Math.max(10, window.innerHeight - spot.y + 10),
    });
  }, [spot]);

  return createPortal(
    <div className="join-window" role="dialog" aria-label="Prechod" ref={box} style={place}>
      <header>
        <h2>
          Prechod zo záberu {index} do {index + 1}
        </h2>
        <Button
          tone="quiet"
          disabled={!cuts.some((id) => id !== clip.id)}
          onClick={() =>
            apply('Prechod na všetky strihy', (f) => ({
              ...f,
              clips: f.clips.map((c) =>
                !cuts.includes(c.id) ? c : { ...c, transition: clip.transition, transitionFrames: Math.min(clip.transitionFrames, Math.floor(c.frames / 2)) },
              ),
            }), { whole: true })
          }
        >
          Použiť na všetky strihy
        </Button>
        <IconButton name="Zavrieť" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="join-choices">
        <Transitions
          pictures={pictures}
          disabled={false}
          chosen={(transition) => (clip.transitionFrames > 0 ? clip.transition : 'none') === transition}
          onUse={(recipe) => {
            show(clip.id);
            apply('Prechod', (f) => applyRecipe(f, [clip.id], recipe, video));
          }}
        />
      </div>
      {clip.transitionFrames > 0 && !range && <p className="hint">Prelet objektívom trvá tak dlho ako v intre alebo závere, aby obraz sedel.</p>}
      {clip.transitionFrames > 0 && range && (
        <Slider
          label="Dĺžka prechodu"
          min={range.min}
          max={range.max}
          neutral={Math.min(18, range.max)}
          value={clip.transitionFrames}
          text={(frames) => secondsText(frames, film.rate)}
          onChange={(transitionFrames) => apply('Dĺžka prechodu', (f) => change(f, clip.id, { transitionFrames }), { join: true })}
        />
      )}
    </div>,
    // Inside of the app's own room, which gives it its look.
    document.querySelector('.next-root') ?? document.body,
  );
}
