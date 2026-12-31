import { useState } from 'react';
import { ChevronLeft, CircleHelp, LoaderCircle, Redo2, Settings, Undo2, Upload } from 'lucide-react';
import type { JobStatus } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import { runningJobs, useFilm } from '../film/FilmProvider.tsx';
import { Button, IconButton, Segment } from '../ui/parts.tsx';
import { t, troubleText } from '../i18n/sk.ts';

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

/** The name of the film; a click changes it. */
function Name() {
  const { film, engine, desk, say } = useFilm();
  const [text, setText] = useState<string | null>(null);
  if (text === null) {
    return (
      <h1>
        <button type="button" title="Premenovať film" onClick={() => setText(film.name)}>
          {film.name}
        </button>
      </h1>
    );
  }
  const save = () => {
    const name = text.trim();
    setText(null);
    if (!name || name === film.name) return;
    desk.take(() => engine.rename(name)).catch((e: unknown) => say({ text: troubleText(codeOf(e)), tone: 'warn' }));
  };
  return (
    <input
      type="text"
      className="film-name"
      aria-label="Názov filmu"
      autoFocus
      maxLength={80}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setText(null);
      }}
    />
  );
}

function jobText(job: JobStatus): string {
  const percent = job.percent === null ? '' : ` ${job.percent} %`;
  switch (job.kind) {
    case 'Import':
      return job.total_frames
        ? `Pripravuje video ${Math.min(job.total_frames, (job.frames_done ?? 0) + 1)} z ${job.total_frames},${percent}`
        : 'Pripravuje videá';
    case 'Music':
      return 'AI skladá hudbu';
    case 'Sounds':
      return 'GPT vyrába zvuky';
    case 'Export':
      return `Export${percent}`;
    default:
      return `Pracuje${percent}`;
  }
}

/** What runs beside the work, and a way to stop it. */
function Jobs({ onExport }: { onExport: () => void }) {
  const { jobs, engine, preparing, ready } = useFilm();
  const opening = ready.find((r) => r.id === preparing);
  return (
    <>
      {opening && (
        <span className="job-pill" role="status">
          <LoaderCircle className="turning" />
          Pripravuje {opening.name}
        </span>
      )}
      {runningJobs(jobs).map((job) => (
        <span key={job.id} className="job-pill" role="status">
          <LoaderCircle className="turning" />
          {job.kind === 'Export' ? (
            <button type="button" onClick={onExport}>
              {jobText(job)}
            </button>
          ) : (
            <>
              {jobText(job)}
              <button type="button" onClick={() => void engine.cancel(job.id).catch(() => undefined)}>
                Zrušiť
              </button>
            </>
          )}
        </span>
      ))}
    </>
  );
}

export function TopBar({
  mode,
  onMode,
  onHome,
  onHelp,
  onSettings,
  onExport,
}: {
  mode: Mode;
  onMode: (mode: Mode) => void;
  onHome: () => void;
  onHelp: () => void;
  onSettings: () => void;
  onExport: () => void;
}) {
  const { film, undo, redo, canUndo, canRedo, saved } = useFilm();
  return (
    <header className="topbar">
      <div className="topbar-side">
        <button type="button" className="home-link" onClick={onHome} aria-label="Všetky filmy">
          <ChevronLeft />
          <Mark />
        </button>
        <Name />
        <span className="saved">{saved ? t.saved : 'Ukladá'}</span>
      </div>
      <div data-help="mode">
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
      </div>
      <div className="topbar-side end">
        <Jobs onExport={onExport} />
        <span data-help="undo">
          <IconButton name={`${t.undo} (Ctrl+Z)`} onClick={undo} disabled={!canUndo}>
            <Undo2 />
          </IconButton>
          <IconButton name={`${t.redo} (Ctrl+Y)`} onClick={redo} disabled={!canRedo}>
            <Redo2 />
          </IconButton>
        </span>
        <IconButton name="Pomocník (F1)" onClick={onHelp}>
          <CircleHelp />
        </IconButton>
        <IconButton name="Nastavenia" onClick={onSettings}>
          <Settings />
        </IconButton>
        <Button tone="main" icon={<Upload />} data-help="export" onClick={onExport} disabled={film.clips.length === 0}>
          {t.export}
        </Button>
      </div>
    </header>
  );
}
