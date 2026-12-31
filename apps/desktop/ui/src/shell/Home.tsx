import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileVideo, FolderOpen, Play, Plus, Settings } from 'lucide-react';
import type { FilmCard } from '../film/engine.ts';
import { shotsText, whenText } from '../i18n/sk.ts';
import type { Section } from '../settings/SettingsWindow.tsx';
import { Button, IconButton } from '../ui/parts.tsx';
import { AboutCard } from './About.tsx';
import type { About } from './About.tsx';
import { Lens } from './Lens.tsx';
import { Mark } from './TopBar.tsx';

const lengthText = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

function aboutFilm(film: FilmCard): string {
  const when = whenText(film.changed);
  return film.shots === 0 ? `Zatiaľ bez strihu, ${when}` : `${lengthText(film.milliseconds)}, ${shotsText(film.shots)}, ${when}`;
}

/** Pictures a second of the light in the room, and how much of it is new. */
const LIGHT = { every: 100, part: 0.12 };

/** What is seen in the lens lights the room around it: a very small copy of
 * it, blurred and always a little late. */
function Room() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const light = canvas.current?.getContext('2d');
    if (!light) return;
    const { width, height } = light.canvas;
    light.fillRect(0, 0, width, height);
    light.globalAlpha = LIGHT.part;
    const timer = setInterval(() => {
      const [video] = [...document.querySelectorAll<HTMLVideoElement>('.lens-glass video.open')].reverse();
      const still = document.querySelector<HTMLImageElement>('.lens-glass img');
      if (video && video.readyState >= 2) light.drawImage(video, 0, 0, width, height);
      else if (still?.naturalWidth) light.drawImage(still, 0, 0, width, height);
    }, LIGHT.every);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="home-room" aria-hidden="true">
      <canvas ref={canvas} width={48} height={27} />
    </div>
  );
}

function FilmTile({ film, chosen, busy, onClick }: { film: FilmCard; chosen: boolean; busy: boolean; onClick: () => void }) {
  const tile = useRef<HTMLButtonElement>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (chosen) tile.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [chosen]);
  return (
    <button ref={tile} type="button" className="home-film" aria-pressed={chosen} title={chosen ? 'Otvoriť film' : undefined} onClick={onClick} disabled={busy}>
      {film.picture && !lost ? <img src={film.picture} alt="" loading="lazy" draggable={false} onError={() => setLost(true)} /> : <i />}
      <strong>{film.name}</strong>
      <span>{aboutFilm(film)}</span>
    </button>
  );
}

export function Home({
  films,
  over,
  busy,
  into,
  onOpen,
  onVideos,
  onFolder,
  onFile,
  onSettings,
  about,
}: {
  films: FilmCard[];
  /** Files are held over the window. */
  over: boolean;
  busy: boolean;
  /** The film is there already and this screen flies into it. */
  into: boolean;
  onOpen: (id: string) => void;
  onVideos: () => void;
  onFolder: () => void;
  onFile: () => void;
  onSettings: (section: Section) => void;
  about: About;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  /** The chosen film was asked for, not a new one. */
  const [going, setGoing] = useState(false);
  useEffect(() => {
    if (!busy && !into) setGoing(false);
  }, [busy, into]);
  const at = Math.max(0, films.findIndex((f) => f.id === chosen));
  const film = adding || over ? null : (films[at] ?? null);
  const flying = into || (going && busy);

  const open = (id: string) => {
    setGoing(true);
    onOpen(id);
  };
  const choose = (next: FilmCard) => {
    if (film?.id === next.id) return open(next.id);
    setAdding(false);
    setChosen(next.id);
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    // Windows over the screen and their fields have the keys for themselves.
    if (busy || into || document.querySelector('[role="dialog"]') || (e.target instanceof HTMLElement && e.target.matches('input, textarea, select'))) return;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const next = step === undefined ? undefined : films[at + step];
    if (next && film) {
      e.preventDefault();
      setChosen(next.id);
    } else if (e.key === 'Escape' && films.length > 0) setAdding(false);
    else if (e.key === 'Enter' && document.activeElement === document.body && film) open(film.id);
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);

  return (
    <main className={`home ${over ? 'over' : ''} ${busy ? 'busy' : ''} ${flying ? 'flying' : ''} ${into ? 'into' : ''} ${films.length > 1 ? '' : 'alone'}`} aria-busy={busy} inert={into} aria-hidden={into}>
      <Room />
      <header className="home-brand">
        <Mark />
        <span>AeroDirector</span>
        <IconButton name="Nastavenia" onClick={() => onSettings('ai')}>
          <Settings />
        </IconButton>
      </header>
      <section className="home-stage" aria-label={film ? 'Rozrobený film' : 'Nový film'}>
        <div className="home-lens">
          <Lens key={film?.id ?? 'new'} film={film} over={over} flying={flying} />
          <h1>{film ? film.name : over ? 'Pusti ich sem' : films.length === 0 ? 'Z letu film' : 'Nový film'}</h1>
        </div>
        {film ? (
          <>
            <p>{aboutFilm(film)}</p>
            <div className="home-menu">
              <Button tone="main" icon={<Play />} onClick={() => open(film.id)} disabled={busy}>
                {at === 0 ? 'Pokračovať' : 'Otvoriť film'}
              </Button>
              <Button icon={<Plus />} onClick={() => setAdding(true)} disabled={busy}>
                Nový film
              </Button>
            </div>
          </>
        ) : (
          <>
            <p>
              {over
                ? 'Vznikne z nich nový film.'
                : films.length === 0
                  ? 'Potiahni sem videá z dronu. Appka v nich nájde najlepšie zábery a zloží z nich film na hudbu.'
                  : 'Potiahni sem videá alebo celý priečinok z dronu, alebo ich vyber v počítači.'}
            </p>
            <div className="home-menu">
              <Button tone="main" icon={<FolderOpen />} onClick={onFolder} disabled={busy}>
                Vybrať priečinok
              </Button>
              <Button icon={<FileVideo />} onClick={onVideos} disabled={busy}>
                Vybrať videá
              </Button>
              {films.length > 0 && (
                <Button tone="quiet" icon={<ArrowLeft />} onClick={() => setAdding(false)} disabled={busy}>
                  Späť k filmom
                </Button>
              )}
            </div>
          </>
        )}
      </section>
      {films.length > 1 && (
        <section className="home-films" aria-label="Tvoje filmy">
          <h2>Tvoje filmy</h2>
          <div onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
            {films.map((one) => (
              <FilmTile key={one.id} film={one} chosen={one.id === film?.id} busy={busy} onClick={() => choose(one)} />
            ))}
          </div>
        </section>
      )}
      <footer className="home-foot">
        <Button tone="quiet" onClick={onFile} disabled={busy}>
          Otvoriť film zo súboru
        </Button>
        <span>Všetko sa ukladá samo. Film otvoríš tam, kde si skončil.</span>
        {about.app && (
          <Button tone="quiet" className="home-version" onClick={() => onSettings('about')}>
            Verzia {about.app.version}
          </Button>
        )}
      </footer>
      {busy && !into && (
        <p className="home-wait" role="status">
          {flying ? 'Otváram film' : 'Pripravujem film'}
        </p>
      )}
      <AboutCard about={about} onMore={() => onSettings('about')} />
    </main>
  );
}
