import { useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { clockText } from '../player/clock.ts';
import { Button, IconButton } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';

export type Size = '720p' | '1080p' | '4k';

const SIZES: { size: Size; name: string; about: string; perMinute: number }[] = [
  { size: '1080p', name: 'Full HD', about: 'Na YouTube, Facebook a do mobilu. Najlepší pomer kvality a veľkosti.', perMinute: 90 },
  { size: '4k', name: '4K', about: 'Na televízor a do archívu. Najostrejší obraz z originálov.', perMinute: 340 },
  { size: '720p', name: 'Malý súbor', about: 'Na rýchle poslanie cez WhatsApp alebo e-mail.', perMinute: 38 },
];

export type RunExport = (size: Size, progress: (percent: number) => void, stop: AbortSignal) => Promise<string>;

export function ExportDialog({ run, onClose }: { run: RunExport; onClose: () => void }) {
  const { film, length } = useFilm();
  const [size, setSize] = useState<Size>('1080p');
  const [percent, setPercent] = useState<number | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal?.();
    return () => stopper.current?.abort();
  }, []);
  const minutes = (length * film.rate.den) / film.rate.num / 60;
  const start = () => {
    const control = new AbortController();
    stopper.current = control;
    setPercent(0);
    setFailed(false);
    run(size, setPercent, control.signal).then(setFile, () => {
      setPercent(null);
      setFailed(!control.signal.aborted);
    });
  };
  return (
    <dialog className="export" ref={dialog} onClose={onClose} aria-labelledby="export-name">
      <header>
        <div>
          <h2 id="export-name">{film.name}</h2>
          <p>
            {clockText(length, film.rate)}, na šírku 16 : 9
          </p>
        </div>
        <IconButton name="Zavrieť" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      {file ? (
        <div className="export-done">
          <Check />
          <h3>Film je hotový</h3>
          <p>{file}</p>
          <Button tone="main" icon={<FolderOpen />}>
            Ukázať v priečinku
          </Button>
        </div>
      ) : (
        <>
          <div className="export-sizes" role="radiogroup" aria-label="Kvalita">
            {SIZES.map((s) => (
              <button
                key={s.size}
                type="button"
                role="radio"
                aria-checked={s.size === size}
                disabled={percent !== null}
                onClick={() => setSize(s.size)}
              >
                <strong>{s.name}</strong>
                <span>{s.about}</span>
                <em>asi {Math.max(1, Math.round(minutes * s.perMinute))} MB</em>
              </button>
            ))}
          </div>
          {failed && <p className="hint warn">Export sa nepodaril. Skús to znova.</p>}
          {percent === null ? (
            <Button tone="main" onClick={start}>
              {t.export}
            </Button>
          ) : (
            <div className="export-progress">
              <progress max={100} value={percent} />
              <span>{percent} %</span>
              <Button tone="quiet" onClick={() => stopper.current?.abort()}>
                Zrušiť
              </Button>
            </div>
          )}
        </>
      )}
    </dialog>
  );
}
