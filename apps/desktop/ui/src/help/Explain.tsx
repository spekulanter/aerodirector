// The whole screen with a name on each of its parts. Pointing at one says what
// it is for.

import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { Mode } from '../shell/TopBar.tsx';
import { IconButton } from '../ui/parts.tsx';
import { HELP } from './places.ts';
import type { Place } from './places.ts';
import { useBeside, useBox } from './Walk.tsx';

function Part({ place, chosen, onChoose }: { place: Place; chosen: boolean; onChoose: () => void }) {
  const box = useBox(place);
  if (!box) return null;
  return (
    <button
      type="button"
      className={`help-part ${chosen ? 'chosen' : ''} ${box.height < 44 && !place.row ? 'low' : ''}`}
      style={box}
      onPointerEnter={onChoose}
      onFocus={onChoose}
      onClick={onChoose}
    >
      <span>{place.name}</span>
    </button>
  );
}

function About({ place, onClose }: { place: Place; onClose: () => void }) {
  const box = useBox(place);
  return <Card box={box} name={place.name} text={place.what} onClose={onClose} />;
}

function Card({ box, name, text, onClose }: { box: ReturnType<typeof useBox>; name: string; text: string; onClose: () => void }) {
  const { card, at } = useBeside(box, text);
  return (
    <div className="help-card" role="status" ref={card} style={at}>
      <header>
        <h2>{name}</h2>
        <IconButton name="Zavrieť vysvetlivky" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <p>{text}</p>
    </div>
  );
}

export function Explain({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const places = useMemo(() => HELP.places.filter((p) => p.in.includes(mode) && p.map !== false), [mode]);
  const [chosen, choose] = useState<Place | null>(null);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [onClose]);
  return (
    <div className="walk explain" role="dialog" aria-modal="true" aria-label="Čo je čo">
      {places.map((p) => (
        <Part key={p.id} place={p} chosen={p === chosen} onChoose={() => choose(p)} />
      ))}
      {chosen ? (
        <About place={chosen} onClose={onClose} />
      ) : (
        <Card box={null} name="Čo je čo" text="Prejdi myšou po obrazovke a pri každej časti sa dozvieš, na čo je. Esc to zavrie." onClose={onClose} />
      )}
    </div>
  );
}
