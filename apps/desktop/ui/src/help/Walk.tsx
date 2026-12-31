// One part of the screen after another in the light, with a card beside it that
// says what it is for or what to do there.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { X } from 'lucide-react';
import { Button, IconButton } from '../ui/parts.tsx';
import { besideOf, boxOf, placeOf } from './places.ts';
import type { Box, Place, Step } from './places.ts';

/** Where a part of the screen is, also while the screen changes. */
export function useBox(place: Place): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    let last = '';
    const look = () => {
      const now = boxOf(place);
      const text = JSON.stringify(now);
      if (text !== last) setBox(now);
      last = text;
    };
    look();
    const every = setInterval(look, 100);
    return () => clearInterval(every);
  }, [place]);
  return box;
}

/** A place for the card beside a part of the screen. */
export function useBeside(box: Box | null, text: string) {
  const card = useRef<HTMLDivElement>(null);
  // It appears where it belongs and only then travels from part to part.
  const [at, setAt] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    const size = { width: card.current?.offsetWidth ?? 0, height: card.current?.offsetHeight ?? 0 };
    setAt(besideOf(box, size, { width: window.innerWidth, height: window.innerHeight }));
  }, [box, text]);
  return { card, at };
}

export function Walk({
  steps,
  title,
  onShow,
  onClose,
}: {
  steps: Step[];
  /** What is being done. The person then does it at once, step by step; the
   * first walk through a screen has none and only shows. */
  title: string | null;
  /** Opens what the step speaks about. */
  onShow: (step: Step) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const step = steps[index]!;
  const place = placeOf(step.place)!;
  const box = useBox(place);
  const { card, at } = useBeside(box, step.do);
  const next = useRef<HTMLButtonElement>(null);
  const live = title !== null;
  const last = index === steps.length - 1;
  const go = (to: number) => {
    if (to >= steps.length) onClose();
    else if (to >= 0) setIndex(to);
  };

  const show = useRef(onShow);
  show.current = onShow;
  useEffect(() => {
    show.current(step);
    next.current?.focus({ preventScroll: true });
  }, [step]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (live) return;
      else if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else {
        // Nothing behind the shade hears the keys.
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  });

  return (
    <div className={`walk ${live ? 'live' : ''}`}>
      {box ? <i className="walk-light" style={box} /> : <i className="walk-light nowhere" />}
      <div className="help-card" role="dialog" aria-modal={!live} aria-label={title ?? 'Sprievodca'} ref={card} style={at}>
        <header>
          <span>
            {title ?? 'Sprievodca'}
            {steps.length > 1 && `, ${index + 1} z ${steps.length}`}
          </span>
          <IconButton name="Zavrieť sprievodcu" onClick={onClose}>
            <X />
          </IconButton>
        </header>
        <h2>{place.name}</h2>
        <p>{step.do}</p>
        {!box && <p className="hint">Uvidíš to, keď budú vo filme aspoň dva zábery.</p>}
        <footer>
          {index > 0 && <Button onClick={() => go(index - 1)}>Späť</Button>}
          {index === 0 && !last && (
            <Button tone="quiet" onClick={onClose}>
              Preskočiť
            </Button>
          )}
          <Button tone="main" ref={next} onClick={() => go(index + 1)}>
            {last ? 'Rozumiem' : 'Ďalej'}
          </Button>
        </footer>
      </div>
    </div>
  );
}
