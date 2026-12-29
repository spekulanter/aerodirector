import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import type { AboutApp, NewVersion } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import type { Engine } from '../film/engine.ts';
import { troubleText } from '../i18n/sk.ts';
import { Button, IconButton } from '../ui/parts.tsx';
import { noteLines } from './notes.ts';

export interface About {
  app: AboutApp | null;
  /** The person pressed the button; the rest goes by itself. */
  going: boolean;
  trouble: string | null;
  look: () => Promise<void>;
  update: () => void;
  automatic: (on: boolean) => void;
  installFfmpeg: () => void;
}

/** This program: its version, a newer one, and whether FFmpeg is there. */
export function useAbout(engine: Engine): About {
  const [app, setApp] = useState<AboutApp | null>(null);
  const [going, setGoing] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const failed = useCallback((error: unknown) => {
    setGoing(false);
    setTrouble(troubleText(codeOf(error)));
  }, []);

  const looked = useRef(false);
  useEffect(() => {
    if (looked.current) return;
    looked.current = true;
    engine
      .about()
      .then((now) => {
        setApp(now);
        // Without the internet there is nothing to say at the start.
        if (now.automatic && now.installed) engine.lookForUpdate().then(setApp, () => undefined);
      })
      .catch(() => undefined);
  }, [engine]);

  // While something is on its way: the download, or FFmpeg in its own window.
  const fetching = app?.newer != null && app.newer.done !== null;
  const waiting = fetching || app?.has_ffmpeg === false;
  useEffect(() => {
    if (!waiting) return;
    const every = setInterval(() => engine.about().then(setApp, () => undefined), fetching ? 400 : 3000);
    return () => clearInterval(every);
  }, [engine, waiting, fetching]);

  const ready = app?.newer?.ready ?? false;
  const broken = app?.newer?.trouble ?? null;
  useEffect(() => {
    if (!going) return;
    if (broken) {
      setGoing(false);
      setTrouble(troubleText(broken));
    } else if (ready) engine.installUpdate().catch(failed);
  }, [engine, going, ready, broken, failed]);

  return {
    app,
    going,
    trouble,
    look: async () => {
      setTrouble(null);
      await engine.lookForUpdate().then(setApp, failed);
    },
    update: () => {
      setTrouble(null);
      engine.fetchUpdate().then((now) => {
        setApp(now);
        setGoing(true);
      }, failed);
    },
    automatic: (on) => {
      setApp((now) => now && { ...now, automatic: on });
      engine.setAutomaticUpdate(on).catch(failed);
    },
    installFfmpeg: () => {
      setTrouble(null);
      engine.installFfmpeg().catch(failed);
    },
  };
}

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

function Going({ about, newer }: { about: About; newer: NewVersion }) {
  if (newer.done === null && !about.going) return null;
  const part = newer.ready ? newer.bytes : (newer.done ?? 0);
  return (
    <div className="update-going">
      <progress max={newer.bytes} value={part} aria-label="Sťahovanie novej verzie" />
      <span role="status">{newer.ready ? 'Inštalujem, appka sa o chvíľu otvorí znova.' : `${megabytes(part)} z ${megabytes(newer.bytes)}`}</span>
    </div>
  );
}

/** A card on the start screen; nothing when all is well. */
export function AboutCard({ about, onMore }: { about: About; onMore: () => void }) {
  const [later, setLater] = useState<string | null>(null);
  const { app, going, trouble } = about;
  if (app && !app.has_ffmpeg) {
    return (
      <aside className="about-card warn" aria-label="Chýba FFmpeg">
        <strong>Chýba program FFmpeg</strong>
        <p>Appka ním číta a ukladá videá. Je zadarmo, Windows ho nainštaluje v okne, v ktorom to potvrdíš.</p>
        {trouble && <p role="alert">{trouble}</p>}
        <div>
          <Button tone="main" onClick={about.installFfmpeg}>
            Nainštalovať FFmpeg
          </Button>
        </div>
      </aside>
    );
  }
  const newer = app?.newer;
  if (!newer || newer.version === later) return null;
  const busy = going || newer.done !== null;
  return (
    <aside className="about-card" aria-label="Nová verzia">
      <strong>Vyšla verzia {newer.version}</strong>
      {!busy && <p>Appka ju stiahne, nainštaluje a otvorí sa znova. Filmy aj nastavenia ostanú.</p>}
      <Going about={about} newer={newer} />
      {trouble && <p role="alert">{trouble}</p>}
      {!busy && (
        <div>
          <Button tone="main" icon={<Download />} onClick={about.update}>
            Aktualizovať
          </Button>
          <Button tone="quiet" onClick={onMore}>
            Čo je nové
          </Button>
        </div>
      )}
      {!busy && (
        <IconButton name="Neskôr" onClick={() => setLater(newer.version)}>
          <X />
        </IconButton>
      )}
    </aside>
  );
}

/** The part of the settings about this program. */
export function AboutPanel({ about }: { about: About }) {
  const { app, going, trouble } = about;
  const [asked, setAsked] = useState<'no' | 'asking' | 'yes'>('no');
  if (!app) return <p className="hint">Zisťujem verziu.</p>;
  const newer = app.newer;
  const busy = going || (newer != null && newer.done !== null);
  return (
    <>
      <section className="about-version" aria-label="Verzia">
        <h3>AeroDirector {app.version}</h3>
        {!newer && (
          <div className="about-look">
            <Button
              disabled={asked === 'asking'}
              onClick={() => {
                setAsked('asking');
                void about.look().then(() => setAsked('yes'));
              }}
            >
              Skontrolovať novú verziu
            </Button>
            {asked === 'yes' && !trouble && <span role="status">Máš najnovšiu verziu.</span>}
          </div>
        )}
        {trouble && (
          <p className="hint warn" role="alert">
            {trouble}
          </p>
        )}
      </section>
      {newer && (
        <section className="about-new" aria-label={`Novinky verzie ${newer.version}`}>
          <h3>Vyšla verzia {newer.version}</h3>
          <div className="about-notes">
            {noteLines(newer.notes).map((line, i) =>
              line.kind === 'head' ? <h4 key={i}>{line.text}</h4> : <p key={i} className={line.kind}>{line.text}</p>,
            )}
          </div>
          <Going about={about} newer={newer} />
          {!busy && (
            <Button tone="main" icon={<Download />} onClick={about.update}>
              Aktualizovať ({megabytes(newer.bytes)})
            </Button>
          )}
        </section>
      )}
      <label className="switch">
        <input type="checkbox" checked={app.automatic} onChange={(e) => about.automatic(e.target.checked)} />
        <span>
          Hľadať novú verziu pri spustení
          <small>
            {app.installed
              ? 'Appka sa len spýta GitHubu na poslednú verziu, o tebe ani o filmoch nič neposiela.'
              : 'Funguje len v nainštalovanej appke, táto je spustená mimo inštalácie.'}
          </small>
        </span>
      </label>
      <p className="about-ffmpeg">
        {app.has_ffmpeg ? 'FFmpeg, ktorým appka číta a ukladá videá, je v počítači.' : 'Chýba FFmpeg, bez neho appka videá neprečíta ani neuloží.'}
        {!app.has_ffmpeg && <Button onClick={about.installFfmpeg}>Nainštalovať FFmpeg</Button>}
      </p>
    </>
  );
}
