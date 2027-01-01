import { useEffect, useState } from 'react';
import { ExternalLink, LogIn, RefreshCw } from 'lucide-react';
import type { AiSettings, Crew, ElevenCard, HelperCard, LimitCard, McpStatus, ModelCard, Role, Who } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import { againText, effortText, limitName, programs, troubleText, whoNames } from '../i18n/sk.ts';
import type { Say } from '../settings/say.ts';
import { Button, Segment } from '../ui/parts.tsx';
import { helperOf, modelOf, ready, useCrew } from './crew.tsx';

const JOBS: { key: Exclude<keyof Crew, 'second_look'>; name: string; about: string; who: Who[]; model: boolean }[] = [
  { key: 'director', name: 'Réžia', about: 'Vyberá zábery, strihá a mení film.', who: ['gpt', 'claude', 'own'], model: true },
  { key: 'music', name: 'Hudba', about: 'Skladá novú hudbu na mieru filmu.', who: ['gpt', 'eleven_labs', 'built_in'], model: true },
  { key: 'review', name: 'Kontrola', about: 'Pozrie si hotový film a poradí. Nič nemení.', who: ['nobody', 'gpt', 'claude'], model: true },
];

/** What happens while the chosen one is not here. */
const MEANWHILE = {
  director: 'Prihlás sa alebo vyber iný model.',
  music: 'Hudbu zatiaľ skladá appka.',
  review: 'Film po sebe zatiaľ kontroluje Réžia sama.',
};

const choices = (models: ModelCard[]) =>
  models.map((m) => (
    <option key={m.id} value={m.id}>
      {m.hears ? `${m.name}, aj počuje` : m.name}
    </option>
  ));

/** `usually`: how carefully the app has this job done when nobody chooses. */
function ModelChoice({ job, usually, role, onChange }: { job: string; usually?: string; role: Role; onChange: (role: Role) => void }) {
  const { card } = useCrew();
  const helper = helperOf(card, role);
  if (!helper || helper.models.length === 0) return null;
  const model = modelOf(helper, role);
  const usual = helper.models.find((m) => m.is_default);
  const older = helper.models.filter((m) => m.older);
  const effort = usually ?? model?.default_effort;
  return (
    <>
      <select
        aria-label={`${job}: model`}
        value={helper.models.some((m) => m.id === role.model) ? (role.model ?? '') : ''}
        onChange={(e) => onChange({ who: role.who, model: e.target.value || null, effort: null })}
      >
        <option value="">{usual ? `Bežný (${usual.name})` : 'Bežný model'}</option>
        {choices(helper.models.filter((m) => !m.older))}
        {older.length > 0 && <optgroup label="Staršie verzie">{choices(older)}</optgroup>}
      </select>
      {model && model.efforts.length > 0 && (
        <select
          aria-label={`${job}: ako dôkladne rozmýšľa`}
          value={role.effort ?? ''}
          onChange={(e) => onChange({ ...role, effort: e.target.value || null })}
        >
          <option value="">
            {effort ? `Ako zvyčajne (${effortText(effort)})` : 'Ako zvyčajne'}
          </option>
          {model.efforts.map((one) => (
            <option key={one} value={one}>
              Rozmýšľa {effortText(one)}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

function OwnModel({ say }: { say: Say }) {
  const { engine, ask } = useCrew();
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
function ElevenKey({ say }: { say: Say }) {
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

/** How much of the plan is left, one line for each allowance. */
function Limits({ limits }: { limits: LimitCard[] | undefined }) {
  if (!limits) return <p className="hint">Zisťujem zostatok.</p>;
  if (limits.length === 0) return <p className="hint">Zostatok tento účet neukazuje.</p>;
  return (
    <dl className="limits">
      {limits.map((limit) => {
        const left = 100 - limit.used_percent;
        return (
          <div key={limit.minutes} className={left <= 15 ? 'low' : ''}>
            <dt>{limitName(limit.minutes)}</dt>
            <dd>zostáva {left} %</dd>
            <dd>
              <meter min={0} max={100} value={left} aria-label={`Zostatok, ${limitName(limit.minutes)}`} />
              {limit.again_at !== null && <small>obnoví sa {againText(limit.again_at * 1000)}</small>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function stateText(helper: HelperCard | undefined): string {
  if (!helper) return 'zisťujem';
  if (!helper.installed) return 'nie je v počítači';
  return helper.signed_in ? 'prihlásený' : 'neprihlásený';
}

/** The person's own programs behind GPT and Claude. */
function Accounts({ act }: { act: (work: Promise<void>) => void }) {
  const { engine, card, asking, ask, limits, askLimits } = useCrew();
  useEffect(askLimits, [askLimits]);
  return (
    <section className="accounts" aria-label="Účty">
      {(['gpt', 'claude'] as const).map((who) => {
        const helper = card?.helpers.find((h) => h.who === who);
        return (
          <article key={who} className={helper?.signed_in ? 'fine' : ''} aria-label={whoNames[who]}>
            <h3>{whoNames[who]}</h3>
            <p>
              {programs[who]}, {stateText(helper)}
            </p>
            {helper?.signed_in && <Limits limits={limits[who]} />}
            {helper?.installed && (
              <div>
                {!helper.signed_in && (
                  <Button tone="main" icon={<LogIn />} onClick={() => act(engine.signIn(who))}>
                    Prihlásiť
                  </Button>
                )}
                <Button tone="quiet" icon={<ExternalLink />} onClick={() => act(engine.openWindow(who))}>
                  Otvoriť v okne
                </Button>
              </div>
            )}
          </article>
        );
      })}
      <Button
        tone="quiet"
        icon={<RefreshCw className={asking ? 'turning' : ''} />}
        onClick={() => {
          act(ask());
          askLimits();
        }}
        disabled={asking}
      >
        Zistiť znova
      </Button>
    </section>
  );
}

function Outside({ say }: { say: Say }) {
  const { engine } = useCrew();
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

/** The AI part of the settings. */
export function CrewPanel({ say }: { say: Say }) {
  const { card, set } = useCrew();
  const act = (work: Promise<void>) =>
    void work.catch((error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' }));
  const crew = card?.crew;
  const claude = crew && JOBS.some((job) => crew[job.key].who === 'claude');
  const hears = crew && [crew.director, crew.music, crew.review].some((role) => modelOf(helperOf(card, role), role)?.hears);
  return (
    <>
      <Accounts act={act} />
      <section className="jobs" aria-label="Kto čo robí">
        <h3>Kto čo robí</h3>
        <p className="hint">
          Stačí aj jeden model: film zloží aj skontroluje a hudbu doplní appka. Keď máš oba, film riadi jeden a druhý
          skladá hudbu alebo radí.
        </p>
        {crew ? (
          JOBS.map((job) => {
            const role = crew[job.key];
            const change = (next: Role) => act(set({ ...crew, [job.key]: next }));
            return (
              <div key={job.key} className="job">
                <div>
                  <h4>{job.name}</h4>
                  <p>{job.about}</p>
                </div>
                <div className="job-choice">
                  <Segment
                    label={job.name}
                    value={role.who}
                    options={job.who.map((who) => ({ value: who, text: whoNames[who] }))}
                    onChange={(who) => change({ who, model: null, effort: null })}
                  />
                  {job.model && <ModelChoice job={job.name} usually={job.key === 'music' ? 'medium' : undefined} role={role} onChange={change} />}
                </div>
                {role.who in programs && !ready(card, role) && (
                  <p className="hint warn">
                    {programs[role.who]} tu nie je prihlásený. {MEANWHILE[job.key]}
                  </p>
                )}
                {role.who === 'own' && <OwnModel say={say} />}
                {role.who === 'eleven_labs' && <ElevenKey say={say} />}
              </div>
            );
          })
        ) : (
          <p className="hint">Zisťujem, ktoré modely máš k dispozícii.</p>
        )}
        {crew && (
          <label className="switch">
            <input
              type="checkbox"
              checked={crew.second_look}
              onChange={(e) => act(set({ ...crew, second_look: e.target.checked }))}
            />
            <span>
              Hotový film si AI ešte raz pozrie a opraví
              <small>
                {crew.review.who === 'nobody' || !ready(card, crew.review)
                  ? 'Réžia ho prejde očami diváka a vylepší slabé miesta.'
                  : 'Najprv ho posúdi Kontrola, potom ho Réžia podľa toho vylepší.'}{' '}
                {hears ? 'Model, ktorý vie počúvať, si film aj novú hudbu vypočuje.' : ''} Minie sa viac z predplatného.
              </small>
            </span>
          </label>
        )}
        {claude && (
          <p className="hint after">
            Claude tu beží cez tvoje prihlásenie v Claude Code. Pravidlá Anthropicu takúto osobnú appku výslovne neriešia,
            istejšie je otvoriť ho vo vlastnom okne.
          </p>
        )}
      </section>
      <Outside say={say} />
    </>
  );
}
