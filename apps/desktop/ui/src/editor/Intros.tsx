import { Fragment, useEffect, useRef, useState } from 'react';
import { Check, Clapperboard, FilePlus2, Pause, Pencil, Play } from 'lucide-react';
import { byDrone } from '../film/drones.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { NO_EDGE, readyPicture, readyPreview, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import { milliseconds } from '../film/model.ts';
import type { Ready } from '../film/model.ts';
import { Button, IconButton } from '../ui/parts.tsx';
import { IntroWindow } from './IntroWindow.tsx';
import type { IntroWork } from './IntroWindow.tsx';

function Card({
  one,
  used,
  busy,
  heard,
  onHear,
  onUse,
  onEdit,
}: {
  one: Ready;
  used: boolean;
  busy: boolean;
  heard: boolean;
  onHear: (on: boolean) => void;
  onUse: () => void;
  onEdit: () => void;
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
        <video ref={preview} src={one.own?.preview ?? readyPreview(one.id)} poster={one.own?.pictures[1] ?? readyPicture(one.id, 2)} preload="none" onEnded={() => onHear(false)} />
        <b>
          {one.name}
          {used && <Check />}
        </b>
        <span>{busy ? 'Pripravuje…' : one.own ? `Vlastné, ${(one.own.milliseconds / 1000).toLocaleString('sk', { maximumFractionDigits: 1 })} s` : one.about}</span>
      </button>
      <IconButton name={heard ? `Zastaviť ukážku ${one.name}` : `Prehrať ukážku ${one.name}`} onClick={() => onHear(!heard)}>
        {heard ? <Pause /> : <Play />}
      </IconButton>
      <IconButton name={`Upraviť ${one.name}`} className="edit" onClick={onEdit}>
        <Pencil />
      </IconButton>
    </li>
  );
}

const PARTS: { edge: Edge; title: string; none: string }[] = [
  { edge: 'intro', title: 'Na začiatok', none: 'Bez intra' },
  { edge: 'outro', title: 'Na koniec', none: 'Bez záveru' },
];

export function IntrosTab() {
  const { ready, hiddenReady, film, clock, desk, engine, refreshShelf, length } = useFilm();
  const edges = useEdges();
  const [heard, setHeard] = useState<string | null>(null);
  const [work, setWork] = useState<IntroWork | null>(null);
  const empty = film.clips.length === 0;
  const tooLong = milliseconds(length, film.rate) > 30_000;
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
          : 'Intrá sú bez nápisov, hodia sa ku každému filmu. Titulok sa ukáže až na prvom zábere a hudba začne po intre.'}
      </p>
      {PARTS.map(({ edge, title, none }) => (
        <section key={edge} className="ready">
          <h3>{title}</h3>
          {byDrone(ready.filter((r) => r.role === edge)).map(({ drone, items }) => (
            <Fragment key={drone}>
              <h4>{drone}</h4>
              <ul>
                {items.map((one) => (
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
                    onEdit={() => setWork({ what: 'one', one })}
                  />
                ))}
              </ul>
            </Fragment>
          ))}
          {edges[edge] !== NO_EDGE && (
            <Button tone="quiet" onClick={() => void use(edge, NO_EDGE)}>
              {none}
            </Button>
          )}
        </section>
      ))}
      <section className="ready">
        <h3>Vlastné</h3>
        <Button
          icon={<FilePlus2 />}
          onClick={() => void engine.pickVideo().then((path) => path !== null && setWork({ what: 'video', path }))}
        >
          Pridať z videa
        </Button>
        <Button icon={<Clapperboard />} disabled={empty || tooLong} onClick={() => setWork({ what: 'film' })}>
          Uložiť film ako intro
        </Button>
        <p className="hint">
          {tooLong
            ? 'Z filmu bude intro, keď má najviac 30 sekúnd.'
            : 'Z krátkeho filmu, ktorý tu poskladáš ty alebo režisér, bude intro pre všetky ďalšie filmy.'}
        </p>
        {hiddenReady > 0 && (
          <Button tone="quiet" onClick={() => void engine.showHiddenReady().then(refreshShelf)}>
            Ukázať skryté ({hiddenReady})
          </Button>
        )}
      </section>
      {work && <IntroWindow work={work} onClose={() => setWork(null)} />}
    </div>
  );
}
