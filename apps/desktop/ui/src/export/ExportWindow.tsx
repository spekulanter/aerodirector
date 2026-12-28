import { useEffect, useState } from 'react';
import { Check, FolderOpen } from 'lucide-react';
import type { ExportPlan, ExportWish, FrameRate, JobStatus } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { clockText } from '../player/clock.ts';
import { t, troubleText } from '../i18n/sk.ts';
import { Button, Pick, Segment } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';
import { CODECS, keepWish, lastWish, LINES, QUALITIES, RATES, READY, readyFor, SHAPES, SOUNDS } from './wishes.ts';

const sizeText = (megabytes: number) =>
  megabytes < 1000 ? `${megabytes} MB` : `${(megabytes / 1000).toFixed(1).replace('.', ',')} GB`;

function Details({ wish, plan, onChange }: { wish: ExportWish; plan: ExportPlan | null; onChange: (wish: ExportWish) => void }) {
  const { film } = useFilm();
  const [ownLines, setOwnLines] = useState(!LINES.some((l) => l.value === String(wish.lines)));
  const set = (values: Partial<ExportWish>) => onChange({ ...wish, ...values });
  const rate = wish.frame_rate?.split('/').map(Number);
  const faster = rate && rate[0]! / rate[1]! > (film.rate.num / film.rate.den) * 1.01;
  return (
    <div className="export-details">
      <div className="field">
        <span>Tvar obrazu</span>
        <div className="shapes" role="radiogroup" aria-label="Tvar obrazu">
          {SHAPES.map((s) => (
            <button key={s.value} type="button" role="radio" aria-checked={s.value === wish.shape} onClick={() => set({ shape: s.value })}>
              <i style={{ aspectRatio: s.ratio }} />
              <span>{s.text}</span>
              <small>{s.ratio.replaceAll(' ', '').replace('/', ' : ')}</small>
            </button>
          ))}
        </div>
      </div>
      {wish.shape !== 'wide' && (
        <label className="switch">
          <input type="checkbox" checked={!wish.bars} onChange={(e) => set({ bars: !e.target.checked })} />
          <span>
            Vyplniť celý obraz
            <small>Oreže záber okolo toho, čo je v ňom hlavné. Vypnuté nechá celý záber s čiernymi pásmi.</small>
          </span>
        </label>
      )}
      <div className="field">
        <span>Rozlíšenie</span>
        <div className="row-of">
          <Segment
            label="Rozlíšenie"
            value={ownLines ? 'own' : String(wish.lines)}
            options={[...LINES, { value: 'own', text: 'Iné' }]}
            onChange={(value) => {
              setOwnLines(value === 'own');
              if (value !== 'own') set({ lines: Number(value) });
            }}
          />
          {ownLines && (
            <input type="number" min={240} max={4320} step={2} value={wish.lines} aria-label="Počet riadkov" onChange={(e) => set({ lines: Number(e.target.value) })} />
          )}
        </div>
        {plan?.enlarged && <p className="hint warn">Zábery majú menej bodov. Obraz sa zväčší, ostrejší nebude.</p>}
      </div>
      <div className="field">
        <span>Formát</span>
        <Segment label="Formát" value={wish.codec} options={CODECS} onChange={(codec) => set({ codec })} />
        <p className="hint">{CODECS.find((c) => c.value === wish.codec)?.about}</p>
      </div>
      {wish.codec !== 'pro_res' && (
        <div className="field">
          <span>Kvalita obrazu</span>
          <div className="row-of">
            <Segment
              label="Kvalita obrazu"
              value={wish.megabits === null ? wish.quality : 'own'}
              options={[...QUALITIES, { value: 'own' as const, text: 'Vlastná' }]}
              onChange={(value) => (value === 'own' ? set({ megabits: plan?.megabits ?? 20 }) : set({ quality: value, megabits: null }))}
            />
            {wish.megabits !== null && (
              <label className="with-unit">
                <input type="number" min={1} max={400} value={wish.megabits} aria-label="Megabity za sekundu" onChange={(e) => set({ megabits: Number(e.target.value) })} />
                Mb/s
              </label>
            )}
          </div>
        </div>
      )}
      <div className="fields">
        <Pick
          label="Snímky za sekundu"
          value={wish.frame_rate ?? 'film'}
          options={[{ value: 'film', text: 'Ako film' }, ...RATES]}
          onChange={(value) => set({ frame_rate: value === 'film' ? null : (value as FrameRate) })}
        />
        <Pick label="Zvuk" value={String(wish.audio_kbps)} options={SOUNDS} onChange={(value) => set({ audio_kbps: Number(value) })} />
      </div>
      {faster && <p className="hint warn">Film má menej snímok, tie sa len zopakujú. Plynulejší nebude.</p>}
    </div>
  );
}

function Done({ job, onAgain }: { job: JobStatus; onAgain: () => void }) {
  const { engine, say } = useFilm();
  const path = job.completion?.path ?? '';
  return (
    <div className="export-done">
      <Check />
      <h3>Film je hotový</h3>
      <p>{path.split(/[\\/]/).pop()}</p>
      <Button
        tone="main"
        icon={<FolderOpen />}
        onClick={() => engine.reveal(path).catch(() => say({ text: troubleText('reveal_failed'), tone: 'warn' }))}
      >
        Ukázať v priečinku
      </Button>
      <Button tone="quiet" onClick={onAgain}>
        Exportovať ešte inak
      </Button>
    </div>
  );
}

/** `job` belongs to the workspace: closing the window does not stop it. */
export function ExportWindow({ job, onJob, onClose }: { job: number | null; onJob: (job: number | null) => void; onClose: () => void }) {
  const { engine, desk, film, length, jobs } = useFilm();
  const [wish, setWish] = useState(lastWish);
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [details, setDetails] = useState(readyFor(wish) === null);
  const status = jobs.find((j) => j.id === job);
  useEffect(() => {
    let gone = false;
    engine.exportPlan(wish).then(
      (made) => {
        if (!gone) setPlan(made);
      },
      () => {
        if (!gone) setPlan(null);
      },
    );
    return () => {
      gone = true;
    };
  }, [engine, wish, status?.state]);
  const change = (next: ExportWish) => {
    // Another format is another kind of file.
    if (next.codec !== wish.codec) setPath(null);
    setWish(next);
  };
  const start = async () => {
    setFailed(null);
    keepWish(wish);
    try {
      await desk.flush();
      onJob(await engine.export(wish, path));
    } catch (error) {
      setFailed(codeOf(error));
    }
  };
  const elsewhere = async () => {
    if (plan) setPath((await engine.pickExport(path ?? plan.path)) ?? path);
  };
  const ready = readyFor(wish);
  const trouble = failed ?? (status?.state === 'Failed' ? (status.error?.code ?? 'render_failed') : null);
  const at = path ?? plan?.path ?? '';
  return (
    <Window title={`Export: ${film.name}`} about={clockText(length, film.rate)} className="export" onClose={onClose}>
      {status?.state === 'Done' ? (
        <Done job={status} onAgain={() => onJob(null)} />
      ) : status && (status.state === 'Queued' || status.state === 'Running') ? (
        <div className="export-running">
          <p>{status.state === 'Queued' ? 'Čaká, kým sa dokončí iná práca.' : 'Film sa vyrába z originálnych videí.'}</p>
          <div className="export-progress">
            <progress max={100} value={status.percent ?? 0} />
            <span>{status.percent ?? 0} %</span>
            <Button tone="quiet" onClick={() => void engine.cancel(status.id).catch(() => undefined)}>
              Zrušiť
            </Button>
          </div>
          <p className="hint">Okno môžeš zavrieť a strihať ďalej. Zmeny sa do tohto súboru už nedostanú.</p>
        </div>
      ) : (
        <>
          <div className="export-sizes" role="radiogroup" aria-label="Kam film pôjde">
            {READY.map((r) => (
              <button key={r.id} type="button" role="radio" aria-checked={r.id === ready} onClick={() => change(r.wish)}>
                <strong>{r.name}</strong>
                <span>{r.about}</span>
              </button>
            ))}
          </div>
          <details open={details} onToggle={(e) => setDetails(e.currentTarget.open)}>
            <summary>Podrobné nastavenie</summary>
            <Details wish={wish} plan={plan} onChange={change} />
          </details>
          {trouble && <p className="hint warn">{troubleText(trouble)}</p>}
          <footer className="export-foot">
            <p>
              {plan ? (
                <>
                  <strong>
                    {plan.width} × {plan.height}, asi {sizeText(plan.megabytes)}
                  </strong>
                  <span title={at}>{at.split(/[\\/]/).slice(-3).join(' › ')}</span>
                </>
              ) : (
                <strong>S týmto nastavením sa video vytvoriť nedá.</strong>
              )}
            </p>
            <Button tone="quiet" onClick={() => void elsewhere()} disabled={!plan}>
              Uložiť inam
            </Button>
            <Button tone="main" onClick={() => void start()} disabled={!plan}>
              {t.export}
            </Button>
          </footer>
        </>
      )}
    </Window>
  );
}
