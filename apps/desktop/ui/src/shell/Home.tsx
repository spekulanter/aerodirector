import { useState } from 'react';
import { FolderPlus, Play } from 'lucide-react';
import { Mark } from './TopBar.tsx';
import { Button } from '../ui/parts.tsx';

export interface RecentFilm {
  id: string;
  name: string;
  about: string;
  picture: string | undefined;
}

export function Home({ films, onOpen, onNew }: { films: RecentFilm[]; onOpen: (id: string) => void; onNew: () => void }) {
  const [over, setOver] = useState(false);
  const [latest, ...older] = films;
  return (
    <main
      className={`home ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onNew();
      }}
    >
      {latest && (
        <section className="home-latest">
          {latest.picture && <img src={latest.picture} alt="" />}
          <div>
            <h1>{latest.name}</h1>
            <p>{latest.about}</p>
            <Button tone="main" icon={<Play />} onClick={() => onOpen(latest.id)}>
              Pokračovať
            </Button>
          </div>
        </section>
      )}
      <header className="home-brand">
        <Mark />
        <span>AeroDirector</span>
      </header>
      <section className="home-films" aria-label="Filmy">
        <button type="button" className="home-new" onClick={onNew}>
          <FolderPlus />
          <strong>Nový film</strong>
          <span>Potiahni sem videá alebo celý priečinok z dronu</span>
        </button>
        {older.map((film) => (
          <button key={film.id} type="button" className="home-film" onClick={() => onOpen(film.id)}>
            {film.picture && <img src={film.picture} alt="" />}
            <strong>{film.name}</strong>
            <span>{film.about}</span>
          </button>
        ))}
      </section>
    </main>
  );
}
