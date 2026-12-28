import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ExternalLink, LogIn, RefreshCw } from 'lucide-react';
import type { AiSettings, Crew, ElevenCard, McpStatus, Role, Who } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { effortText, programs, troubleText, whoNames } from '../i18n/sk.ts';
import { Button, Segment } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';
import { helperOf, useCrew } from './crew.tsx';

const JOBS: { key: keyof Crew; name: string; about: string; who: Who[]; model: boolean }[] = [
  { key: 'director', name: 'Réžia', about: 'Vyberá zábery, strihá a mení film.', who: ['gpt', 'claude', 'own'], model: true },
  { key: 'music', name: 'Hudba', about: 'Skladá novú hudbu na mieru filmu.', who: ['gpt', 'eleven_labs', 'built_in'], model: false },
  { key: 'review', name: 'Kontrola', about: 'Pozrie si hotový film a poradí. Nič nemení.', who: ['nobody', 'gpt', 'claude'], model: true },
];

function ModelChoice({ role, onChange }: { role: Role; onChange: (role: Role) => void }) {
  const { card } = useCrew();
  const helper = helperOf(card, role);
  if (!helper || helper.models.length === 0) return null;
  const model = helper.models.find((m) => m.id === role.model) ?? helper.models.find((m) => m.is_default);
  const usual = helper.models.find((m) => m.is_default);
  return (
    <>
      <select
        aria-label="Model"
        value={role.model ?? ''}
        onChange={(e) => onChange({ who: role.who, model: e.target.value || null, effort: null })}
      >
        <option value="">{usual ? `Bežný (${usual.name})` : 'Bežný model'}</option>
        {helper.models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {model && model.efforts.length > 0 && (
        <select
          aria-label="Ako dôkladne rozmýšľa"
          value={role.effort ?? ''}
          onChange={(e) => onChange({ ...role, effort: e.target.value || null })}
        >
          <option value="">
            {model.default_effort ? `Ako zvyčajne (${effortText(model.default_effort)})` : 'Ako zvyčajne'}
          </option>
          {model.efforts.map((effort) => (
            <option key={effort} value={effort}>
              Rozmýšľa {effortText(effort)}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

function OwnModel() {
  const { engine, say } = useFilm();
  const { ask } = useCrew();
  const [now, setNow] = useState<AiSettings | null>(null);
  const [key, setKey] = useState('');
  useEffect(() => {
    engine.ownModel().then(setNow, () => undefined);
  }, [engine]);
  if (!now) return null;
  const save = () => {
    engine.setOwnModel(now.base_url, now.model, key || null).then(
      (saved) => {
        setNow(saved);
        setKey('');
        say({ text: 'Vlastný model je uložený.' });
        return ask();
      },
      () => say({ text: 'Adresa alebo názov modelu nesedí.', tone: 'warn' }),
    );
  };
  return (
    <form
      className="own-model"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className="field">
        <span>Adresa</span>
        <input type="text" value={now.base_url} placeholder="http://localhost:11434/v1" onChange={(e) => setNow({ ...now, base_url: e.target.value })} />
      </label>
      <label className="field">
        <span>Model</span>
        <input type="text" value={now.model} onChange={(e) => setNow({ ...now, model: e.target.value })} />
      </label>
      <label className="field">
        <span>Kľúč</span>
        <input type="password" autoComplete="off" value={key} placeholder={now.has_key ? 'uložený, píš len nový' : 'ak ho treba'} onChange={(e) => setKey(e.target.value)} />
      </label>
      <Button type="submit">Uložiť</Button>
    </form>
  );
}

function elevenText(now: ElevenCard | undefined): string {
  if (!now?.has_key) return 'Kľúč si vytvoríš na elevenlabs.io v časti API Keys. Hudba cez kľúč potrebuje platené predplatné.';
  if (now.refused) return 'ElevenLabs tento kľúč už neprijíma. Vlož nový.';
  if (now.free) return 'Kľúč funguje, ale účet nemá predplatné. Bez neho ElevenLabs hudbu cez kľúč nevyrobí.';
  if (now.unpaid) return 'Kľúč funguje, ale predplatné ElevenLabs nie je zaplatené. Kým ho nezaplatíš, hudbu môže odmietnuť.';
  return `Kľúč je uložený${now.used_percent === null ? '' : `, minuté ${now.used_percent} % kreditov`}.`;
}

/** A key of the person's own. It is checked, kept, and never shown again. */
function ElevenKey() {
  const { say } = useFilm();
  const { card, setElevenKey } = useCrew();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const now = card?.eleven;
  const keep = async (next: string) => {
    setBusy(true);
    try {
      await setElevenKey(next);
      setKey('');
      say({ text: next ? 'Kľúč ElevenLabs je uložený.' : 'Kľúč ElevenLabs je odstránený.' });
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="own-model eleven-key"
      onSubmit={(e) => {
        e.preventDefault();
        void keep(key.trim());
      }}
    >
      <label className="field">
        <span>Kľúč ElevenLabs</span>
        <input
          type="password"
          autoComplete="off"
          value={key}
          placeholder={now?.has_key ? 'uložený, píš len nový' : 'vlož svoj kľúč'}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <Button type="submit" disabled={busy || !key.trim()}>
        {busy ? 'Overujem' : 'Uložiť'}
      </Button>
      {now?.has_key && (
        <Button tone="quiet" disabled={busy} onClick={() => void keep('')}>
          Odstrániť
        </Button>
      )}
      <p className="hint">
        {elevenText(now)} Odíde tam len opis hudby, jej dĺžka a časy. Zvuky podľa videa robí ďalej GPT.
      </p>
    </form>
  );
}

function Programs({ act }: { act: (work: Promise<void>) => void }) {
  const { engine } = useFilm();
  const { card, asking, ask } = useCrew();
  const state = (who: Who): ReactNode => {
    const helper = card?.helpers.find((h) => h.who === who);
    if (!helper) return 'zisťujem';
    if (!helper.installed) return 'nie je v počítači';
    if (!helper.signed_in) return 'neprihlásený';
    return helper.used_percent === null ? 'prihlásený' : `prihlásený, minuté ${helper.used_percent} % limitu`;
  };
  return (
    <ul className="programs">
      {(['gpt', 'claude'] as const).map((who) => {
        const helper = card?.helpers.find((h) => h.who === who);
        return (
          <li key={who} className={helper?.signed_in ? 'fine' : ''}>
            <strong>{programs[who]}</strong>
            <span>{state(who)}</span>
            {helper?.installed && !helper.signed_in && (
              <Button tone="quiet" icon={<LogIn />} onClick={() => act(engine.signIn(who))}>
                Prihlásiť
              </Button>
            )}
            {helper?.installed && (
              <Button tone="quiet" icon={<ExternalLink />} onClick={() => act(engine.openWindow(who))}>
                Otvoriť v okne
              </Button>
            )}
          </li>
        );
      })}
      <li>
        <Button tone="quiet" icon={<RefreshCw className={asking ? 'turning' : ''} />} onClick={() => act(ask())} disabled={asking}>
          Zistiť znova
        </Button>
      </li>
    </ul>
  );
}

function Outside() {
  const { engine, say } = useFilm();
  const [now, setNow] = useState<McpStatus | null>(null);
  useEffect(() => {
    engine.outside().then(setNow, () => undefined);
  }, [engine]);
  return (
    <label className="switch">
      <input
        type="checkbox"
        checked={now?.enabled ?? false}
        disabled={!now}
        onChange={(e) =>
          engine.setOutside(e.target.checked).then(setNow, () => say({ text: 'Pripojenie sa nepodarilo zmeniť.', tone: 'warn' }))
        }
      />
      <span>
        Pustiť k otvorenému filmu aj AI zvonka
        <small>Claude Code a Codex vo vlastnom okne potom ovládajú tento film cez MCP.</small>
      </span>
    </label>
  );
}

export function CrewWindow({ onClose }: { onClose: () => void }) {
  const { card, set } = useCrew();
  const { say } = useFilm();
  const act = (work: Promise<void>) =>
    void work.catch((error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' }));
  const crew = card?.crew;
  const claude = crew && Object.values(crew).some((role) => role.who === 'claude');
  return (
    <Window
      title="Kto čo robí"
      className="crew"
      about="Film riadi vždy jeden model. Dvaja by si navzájom prepisovali prácu, preto ten druhý skladá hudbu alebo radí."
      onClose={onClose}
    >
      {crew ? (
        JOBS.map((job) => {
          const role = crew[job.key];
          const change = (next: Role) => act(set({ ...crew, [job.key]: next }));
          return (
            <section key={job.key} className="job">
              <div>
                <h3>{job.name}</h3>
                <p>{job.about}</p>
              </div>
              <div className="job-choice">
                <Segment
                  label={job.name}
                  value={role.who}
                  options={job.who.map((who) => ({ value: who, text: whoNames[who] }))}
                  onChange={(who) => change({ who, model: null, effort: null })}
                />
                {job.model && <ModelChoice role={role} onChange={change} />}
              </div>
              {role.who === 'own' && <OwnModel />}
              {role.who === 'eleven_labs' && <ElevenKey />}
            </section>
          );
        })
      ) : (
        <p className="hint">Zisťujem, ktoré modely máš k dispozícii.</p>
      )}
      <Programs act={act} />
      {claude && (
        <p className="hint">
          Claude tu beží cez tvoje prihlásenie v Claude Code. Pravidlá Anthropicu takúto osobnú appku výslovne neriešia,
          istejšie je otvoriť ho vo vlastnom okne.
        </p>
      )}
      <Outside />
    </Window>
  );
}
