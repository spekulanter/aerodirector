import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Clapperboard,
  Eye,
  LoaderCircle,
  LogIn,
  RotateCcw,
  ScanEye,
  Square,
  TriangleAlert,
  WandSparkles,
} from 'lucide-react';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds } from '../film/model.ts';
import { many, programs, t, troubleText, whoNames } from '../i18n/sk.ts';
import { Button, IconButton } from '../ui/parts.tsx';
import { describe, sentText } from './activity.ts';
import type { Entry } from './activity.ts';
import { ready, roleText, useCrew } from './crew.tsx';
import { EditIdeas } from './Ideas.tsx';
import { begin, changeLast, fromWords, noted, picturesIn, soundIn } from './talk.ts';
import type { Talk } from './talk.ts';

export interface DirectorState {
  talks: Talk[];
  busy: boolean;
  ask: (request: string) => void;
  review: () => void;
  /** Look for sounds, or for changes of the music; both come as ideas. */
  look: (about: 'sounds' | 'music', wish: string) => void;
  stop: () => void;
  takeBack: (talk: Talk) => void;
  forget: () => void;
}

export function useDirector(): DirectorState {
  const { engine, desk, clock, marked, film, say } = useFilm();
  const { card, ask: refreshCrew } = useCrew();
  const [talks, setTalks] = useState<Talk[]>([]);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  useEffect(() => {
    engine.talk().then((words) => setTalks((now) => (now.length > 0 ? now : fromWords(words))), () => undefined);
    return engine.listen((news) => {
      if (news.what === 'activity') setTalks((all) => noted(all, news.activity));
      if (news.what === 'writes') setTalks((all) => changeLast(all, (talk) => (talk.running ? { ...talk, reply: news.text } : talk)));
    });
  }, [engine]);

  const run = useCallback(
    async (request: string | null, work: () => ReturnType<typeof engine.review>, about: Talk['about'] = null) => {
      if (working.current) return;
      working.current = true;
      setBusy(true);
      setTalks((all) => begin(all, request, request === null, about));
      await desk.aiBegins();
      const before = desk.truth.depth;
      let end: Partial<Talk>;
      try {
        const word = await work();
        end = { reply: word.text, who: word.who };
      } catch (error) {
        const code = codeOf(error);
        end = { reply: null, trouble: code };
        // Signed out or used up: the panel should know it too.
        if (code.startsWith('helper_')) void refreshCrew().catch(() => undefined);
      }
      await desk.reload(true).catch(() => undefined);
      const steps = Math.max(0, desk.truth.depth - before);
      setTalks((all) =>
        changeLast(all, (talk) => ({
          ...talk,
          ...end,
          running: false,
          steps,
          after: desk.truth.revision,
          log: talk.log.filter((e) => e.done),
        })),
      );
      working.current = false;
      setBusy(false);
    },
    [desk, refreshCrew],
  );
  useEffect(
    () => () => {
      if (working.current) void engine.stop();
    },
    [engine],
  );

  return {
    talks,
    busy,
    ask: (request) => {
      const at_ms = Math.round(milliseconds(clock.frame, film.rate));
      void run(request, () => engine.ask(request, { marked, at_ms }));
    },
    review: () => void run(null, async () => ({ ...(await engine.review()), who: card?.crew.review.who ?? null })),
    look: (about, wish) => {
      const who = card?.crew.director.who ?? null;
      const work = async () => ({ who, text: await (about === 'sounds' ? engine.findSounds(wish) : engine.tuneMusic(wish)) });
      void run(about === 'sounds' ? 'Nájdi, čo vo filme počuť.' : 'Navrhni úpravy hudby.', work, about);
    },
    stop: () => void engine.stop(),
    takeBack: (talk) => void desk.history(-talk.steps),
    forget: () => {
      engine.forgetTalk().then(
        () => setTalks([]),
        () => say({ text: troubleText('internal'), tone: 'warn' }),
      );
    },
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

function Exchange({ talk, director, onCrew }: { talk: Talk; director: DirectorState; onCrew: () => void }) {
  const { revision, engine, say } = useFilm();
  const { card } = useCrew();
  const who = talk.advice ? card?.crew.review.who : card?.crew.director.who;
  const { trouble } = talk;
  /** What was done is only interesting while it is being done. */
  const folds = !talk.running && talk.log.length > 1;
  const [unfolded, setUnfolded] = useState(false);
  return (
    <article className={talk.advice ? 'advice' : ''}>
      {talk.request !== null && <p className="request">{talk.request}</p>}
      {talk.request === null && !talk.advice && <p className="from-outside">AI pripojená zvonka</p>}
      {folds && (
        <button type="button" className="steps" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
          <Check />
          {`Hotovo, ${many(talk.log.length, 'krok', 'kroky', 'krokov')}`}
          <ChevronDown />
        </button>
      )}
      <ol>
        {(!folds || unfolded) && talk.log.map((e) => <Line key={e.id} entry={e} />)}
        {talk.running && !talk.reply && !talk.log.some((e) => !e.done) && (
          <li className="now">
            <LoaderCircle className="turning" />
            <span>{who ? `${whoNames[who]} rozmýšľa…` : 'Rozmýšľa…'}</span>
          </li>
        )}
      </ol>
      {talk.advice && talk.reply && <p className="signed">Pripomienky, {talk.who ? whoNames[talk.who] : ''}</p>}
      {talk.reply && <p className="reply">{talk.reply}</p>}
      {trouble && <p className="reply trouble">{troubleText(trouble)}</p>}
      {trouble === 'helper_signed_out' && who && (
        <Button
          tone="quiet"
          icon={<LogIn />}
          onClick={() =>
            engine.signIn(who).then(
              () => say({ text: `Prihlás sa v okne ${programs[who] ?? ''} a potom správu pošli znova.` }),
              () => say({ text: troubleText('helper_missing'), tone: 'warn' }),
            )
          }
        >
          Prihlásiť sa
        </Button>
      )}
      {trouble && ['helper_missing', 'helper_signed_out', 'helper_limit', 'invalid_crew'].includes(trouble) && (
        <Button tone="quiet" onClick={onCrew}>
          Vybrať iný model
        </Button>
      )}
      {talk.steps > 0 && talk.after === revision && !director.busy && (
        <Button tone="quiet" icon={<RotateCcw />} onClick={() => director.takeBack(talk)}>
          Vrátiť tieto zmeny
        </Button>
      )}
      {talk.advice && talk.reply && !talk.running && (
        <Button
          tone="quiet"
          icon={<WandSparkles />}
          disabled={director.busy}
          onClick={() => director.ask(`Uprav film podľa týchto pripomienok:\n${talk.reply}`)}
        >
          Uprav podľa toho
        </Button>
      )}
    </article>
  );
}

export function Director({ director, onCrew }: { director: DirectorState; onCrew: () => void }) {
  const { film, ideas } = useFilm();
  const { card } = useCrew();
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { talks, busy, ask, stop } = director;
  const drawn = talks.reduce(
    (n, talk) => n + talk.log.length + (talk.reply?.length ?? 0) + (talk.trouble ? 1 : 0),
    ideas.edits.length,
  );
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [drawn]);
  const send = () => {
    if (!text.trim() || busy) return;
    ask(text.trim());
    setText('');
  };
  const crew = card?.crew;
  const reviewer = crew && crew.review.who !== 'nobody' ? crew.review : undefined;
  return (
    <section className="director" aria-label={t.director} data-help="director">
      <header>
        <Clapperboard />
        <h2>{t.director}</h2>
        <button type="button" className="crew-button" onClick={onCrew} title="Kto čo robí">
          <i className={ready(card, crew?.director) ? 'on' : card ? 'off' : ''} />
          <span>{crew ? roleText(card, crew.director) : 'Zisťujem'}</span>
          <ChevronDown />
        </button>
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
          <Exchange key={talk.id} talk={talk} director={director} onCrew={onCrew} />
        ))}
        <EditIdeas disabled={busy} />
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
        <div className="director-foot">
          <p className="sent">{sentText(picturesIn(talks), soundIn(talks))}</p>
          {reviewer && film.clips.length > 0 && (
            <Button tone="quiet" icon={<ScanEye />} onClick={director.review} disabled={busy}>
              Skontrolovať film
            </Button>
          )}
          {talks.length > 0 && !busy && (
            <Button tone="quiet" onClick={director.forget}>
              Nový rozhovor
            </Button>
          )}
        </div>
      </footer>
    </section>
  );
}
