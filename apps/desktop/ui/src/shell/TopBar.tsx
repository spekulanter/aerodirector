import { ChevronLeft, Redo2, Undo2, Upload } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { Button, IconButton, Segment } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';

export type Mode = 'quick' | 'studio';

/** The mark: a horizon seen from a drone that banks. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" />
      <path d="M3.2 15.6 20.8 8.4" />
      <path d="M12 12v0" />
    </svg>
  );
}

export function TopBar({
  mode,
  onMode,
  onHome,
  onExport,
}: {
  mode: Mode;
  onMode: (mode: Mode) => void;
  onHome: () => void;
  onExport: () => void;
}) {
  const { film, undo, redo, canUndo, canRedo } = useFilm();
  return (
    <header className="topbar">
      <div className="topbar-side">
        <button type="button" className="home-link" onClick={onHome} aria-label="Všetky filmy">
          <ChevronLeft />
          <Mark />
        </button>
        <h1>{film.name}</h1>
        <span className="saved">{t.saved}</span>
      </div>
      <Segment
        big
        label="Režim"
        value={mode}
        onChange={onMode}
        options={[
          { value: 'quick', text: t.quick },
          { value: 'studio', text: t.studio },
        ]}
      />
      <div className="topbar-side end">
        <IconButton name={`${t.undo} (Ctrl+Z)`} onClick={undo} disabled={!canUndo}>
          <Undo2 />
        </IconButton>
        <IconButton name={`${t.redo} (Ctrl+Y)`} onClick={redo} disabled={!canRedo}>
          <Redo2 />
        </IconButton>
        <Button tone="main" icon={<Upload />} onClick={onExport} disabled={film.clips.length === 0}>
          {t.export}
        </Button>
      </div>
    </header>
  );
}
