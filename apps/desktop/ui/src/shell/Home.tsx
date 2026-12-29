import { useEffect, useState } from 'react';
import { FileVideo, FolderOpen, FolderPlus, Play, Settings } from 'lucide-react';
import type { FilmCard } from '../film/engine.ts';
import { shotsText, whenText } from '../i18n/sk.ts';
import type { Section } from '../settings/SettingsWindow.tsx';
import { Button, IconButton } from '../ui/parts.tsx';
import { AboutCard } from './About.tsx';
import type { About } from './About.tsx';
import { Mark } from './TopBar.tsx';

const lengthText = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

function aboutFilm(film: FilmCard): string {
  const when = whenText(film.changed);
  return film.shots === 0 ? `Zatiaľ bez strihu, ${when}` : `${lengthText(film.milliseconds)}, ${shotsText(film.shots)}, ${when}`;
}

export function Home({
  films,
  over,
  busy,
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
  onOpen: (id: string) => void;
  onVideos: () => void;
  onFolder: () => void;
  onFile: () => void;
  onSettings: (section: Section) => void;
  about: About;
}) {
  const [picture, setPicture] = useState(true);
  const [latest, ...older] = films;
  useEffect(() => setPicture(true), [latest?.id]);
  return (
    <main className={`home ${over ? 'over' : ''} ${busy ? 'busy' : ''}`} aria-busy={busy}>
      {latest ? (
        <section className="home-latest">
          {latest.picture && picture && <img src={latest.picture} alt="" onError={() => setPicture(false)} />}
          <div>
            <h1>{latest.name}</h1>
            <p>{aboutFilm(latest)}</p>
            <Button tone="main" icon={<Play />} onClick={() => onOpen(latest.id)} disabled={busy}>
              Pokračovať
            </Button>
          </div>
        </section>
      ) : (
        <section className="home-latest first">
          <div>
            <h1>Z letu film</h1>
            <p>Daj sem videá z dronu. Appka v nich nájde najlepšie zábery a zloží z nich krátky film na hudbu.</p>
          </div>
        </section>
      )}
      <header className="home-brand">
        <Mark />
        <span>AeroDirector</span>
        <IconButton name="Nastavenia" onClick={() => onSettings('ai')}>
          <Settings />
        </IconButton>
      </header>
      <section className="home-films" aria-label="Filmy">
        <div className="home-new">
          <FolderPlus />
          <strong>Nový film</strong>
          <span>Potiahni sem videá alebo celý priečinok z dronu</span>
          <div>
            <Button icon={<FolderOpen />} onClick={onFolder} disabled={busy}>
              Priečinok
            </Button>
            <Button icon={<FileVideo />} onClick={onVideos} disabled={busy}>
              Videá
            </Button>
          </div>
        </div>
        {older.map((film) => (
          <button key={film.id} type="button" className="home-film" onClick={() => onOpen(film.id)} disabled={busy}>
            {film.picture ? <img src={film.picture} alt="" loading="lazy" /> : <span className="no-picture" />}
            <strong>{film.name}</strong>
            <span>{aboutFilm(film)}</span>
          </button>
        ))}
      </section>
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
      <AboutCard about={about} onMore={() => onSettings('about')} />
    </main>
  );
}
