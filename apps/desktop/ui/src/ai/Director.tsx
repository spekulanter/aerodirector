import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowUp, Check, Clapperboard, Eye, LoaderCircle, RotateCcw, Square, TriangleAlert } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { Button, IconButton } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';
import { describe, follow, sentText } from './activity.ts';
import type { Activity, Entry } from './activity.ts';

export interface Talk {
  id: number;
  request: string;
  log: Entry[];
  reply: string | null;
  /** The film's step before the request and after it, to take all of it back
   * and nothing else. */
  before: number;
  after: number | null;
}

/** Runs one request and reports what happens; resolves with the reply. */
export type RunDirector = (
  request: string,
  report: (activity: Activity) => void,
  stop: AbortSignal,
) => Promise<string>;

export interface DirectorState {
  talks: Talk[];
  busy: boolean;
  pictures: number;
  ask: (request: string) => void;
  stop: () => void;
}

export function useDirector(run: RunDirector): DirectorState {
  const { step } = useFilm();
  const [talks, setTalks] = useState<Talk[]>([]);
  const [busy, setBusy] = useState(false);
  const stopper = useRef<AbortController | null>(null);
  const latest = useRef(step);
  latest.current = step;

  const ask = useCallback(
    (request: string) => {
      if (stopper.current) return;
      const control = new AbortController();
      stopper.current = control;
      setBusy(true);
      setTalks((all) => [
        ...all,
        { id: all.length + 1, request, log: [], reply: null, before: latest.current, after: null },
      ]);
      const last = (change: (talk: Talk) => Talk) =>
        setTalks((all) => all.map((talk, i) => (i === all.length - 1 ? change(talk) : talk)));
      run(request, (a) => last((talk) => ({ ...talk, log: follow(talk.log, a) })), control.signal)
        .catch(() => 'Zastavené. Čo je hotové, ostalo vo filme.')
        .then((reply) => {
          last((talk) => ({ ...talk, reply, after: latest.current, log: talk.log.filter((e) => e.done) }));
          stopper.current = null;
          setBusy(false);
        });
    },
    [run],
  );
  useEffect(() => () => stopper.current?.abort(), []);
  return {
    talks,
    busy,
    pictures: talks.reduce((sum, talk) => sum + talk.log.reduce((n, e) => n + (e.done ? e.pictures : 0), 0), 0),
    ask,
    stop: () => stopper.current?.abort(),
  };
}

function Line({ entry }: { entry: Entry }) {
  const icon: ReactNode = !entry.done ? (
    <LoaderCircle className="turning" />
  ) : entry.ok ? (
    entry.pictures > 0 ? (
      <Eye />
    ) : (
      <Check />
    )
  ) : (
    <TriangleAlert />
  );
  return (
    <li className={entry.done ? (entry.ok ? 'done' : 'failed') : 'now'}>
      {icon}
      <span>{describe(entry)}</span>
    </li>
  );
}

const IDEAS = ['Sprav pokojný 30-sekundový film', 'Skráť začiatok', 'Iná hudba, viac energie', 'Lepší záver'];

export function Director({ director }: { director: DirectorState }) {
  const { backTo, step } = useFilm();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { talks, busy, ask, stop, pictures } = director;
  const lines = talks.reduce((n, talk) => n + talk.log.length + (talk.reply ? 1 : 0), 0);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines]);
  const send = () => {
    if (!text.trim() || busy) return;
    ask(text.trim());
    setText('');
  };
  return (
    <section className="director" aria-label={t.director}>
      <header>
        <Clapperboard />
        <h2>{t.director}</h2>
        <select aria-label="Kto režíruje" defaultValue="claude">
          <option value="claude">Claude Code</option>
          <option value="codex">Codex</option>
          <option value="own">Vlastný model</option>
        </select>
      </header>
      <div className="director-talk">
        {talks.length === 0 && (
          <div className="director-empty">
            <p>
              Napíš, aký film chceš. Režisér si pozrie zábery, vyberie najlepšie, zloží film a skontroluje ho. Každú
              jeho zmenu môžeš vrátiť.
            </p>
            {IDEAS.map((idea) => (
              <button key={idea} type="button" onClick={() => ask(idea)}>
                {idea}
              </button>
            ))}
          </div>
        )}
        {talks.map((talk) => (
          <article key={talk.id}>
            <p className="request">{talk.request}</p>
            <ol>
              {talk.log.map((e) => (
                <Line key={e.id} entry={e} />
              ))}
            </ol>
            {talk.reply && <p className="reply">{talk.reply}</p>}
            {talk.after === step && talk.after !== talk.before && (
              <Button tone="quiet" icon={<RotateCcw />} onClick={() => backTo(talk.before)}>
                Vrátiť tieto zmeny
              </Button>
            )}
          </article>
        ))}
        <div ref={end} />
      </div>
      <footer>
        <div className="ask">
          <textarea
            rows={2}
            value={text}
            placeholder="Napíš režisérovi, čo zmeniť"
            aria-label="Správa pre režiséra"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          {busy ? (
            <IconButton name="Zastaviť režiséra" className="send" onClick={stop}>
              <Square />
            </IconButton>
          ) : (
            <IconButton name="Odoslať" className="send" onClick={send} disabled={!text.trim()}>
              <ArrowUp />
            </IconButton>
          )}
        </div>
        <p className="sent">{sentText(pictures)}</p>
      </footer>
    </section>
  );
}
