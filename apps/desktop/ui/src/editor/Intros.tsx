import { useEffect, useRef, useState } from 'react';
import { Check, Pause, Play } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { NO_EDGE, readyPicture, readyPreview, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import type { Ready } from '../film/model.ts';
import { Button, IconButton } from '../ui/parts.tsx';

function Card({
  one,
  used,
  busy,
  heard,
  onHear,
  onUse,
}: {
  one: Ready;
  used: boolean;
  busy: boolean;
  heard: boolean;
  onHear: (on: boolean) => void;
  onUse: () => void;
}) {
  const preview = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = preview.current;
    if (!video) return;
    if (!heard) {
      video.pause();
      video.load();
      return;
    }
    video.currentTime = 0;
    void video.play().catch(() => onHear(false));
  }, [heard]);
  return (
    <li className={used ? 'used' : ''}>
      <button type="button" className="ready-use" onClick={onUse} disabled={busy} aria-pressed={used}>
        <video ref={preview} src={readyPreview(one.id)} poster={readyPicture(one.id, 2)} preload="none" onEnded={() => onHear(false)} />
        <b>
          {one.name}
          {used && <Check />}
        </b>
        <span>{busy ? 'Pripravuje…' : one.about}</span>
      </button>
      <IconButton name={heard ? `Zastaviť ukážku ${one.name}` : `Prehrať ukážku ${one.name}`} onClick={() => onHear(!heard)}>
        {heard ? <Pause /> : <Play />}
      </IconButton>
    </li>
  );
}

const PARTS: { edge: Edge; title: string; none: string }[] = [
  { edge: 'intro', title: 'Na začiatok', none: 'Bez intra' },
  { edge: 'outro', title: 'Na koniec', none: 'Bez záveru' },
];

export function IntrosTab() {
  const { ready, film, clock, desk } = useFilm();
  const edges = useEdges();
  const [heard, setHeard] = useState<string | null>(null);
  const empty = film.clips.length === 0;
  const use = async (edge: Edge, id: string) => {
    setHeard(null);
    if (!(await edges.put(edge, id)) || id === NO_EDGE) return;
    // Show what it does in the film.
    const { clips } = desk.film;
    const last = clips.at(-1)?.frames ?? 0;
    clock.seek(edge === 'intro' ? 0 : clips.reduce((sum, c) => sum + c.frames, 0) - last);
    clock.play();
  };
  return (
    <div className="library-body">
      <p className="hint">
        {empty
          ? 'Najprv vytvor film, potom mu pridáš intro.'
          : 'Názov filmu sa ukáže v intre, prepíšeš ho ako každý nápis. Hudba začne až po ňom.'}
      </p>
      {PARTS.map(({ edge, title, none }) => (
        <section key={edge} className="ready">
          <h3>{title}</h3>
          <ul>
            {ready
              .filter((r) => r.role === edge)
              .map((one) => (
                <Card
                  key={one.id}
                  one={one}
                  used={edges[edge] === one.id}
                  busy={empty || edges.busy === one.id}
                  heard={heard === one.id}
                  onHear={(on) => {
                    clock.pause();
                    setHeard(on ? one.id : null);
                  }}
                  onUse={() => void use(edge, one.id)}
                />
              ))}
          </ul>
          {edges[edge] !== NO_EDGE && (
            <Button tone="quiet" onClick={() => void use(edge, NO_EDGE)}>
              {none}
            </Button>
          )}
        </section>
      ))}
    </div>
  );
}
