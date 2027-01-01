import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Fingerprint, Sparkles, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Template } from '../film/model.ts';
import { MOODS, moodOf, sampleCuts } from '../film/styles.ts';
import type { Mood } from '../film/styles.ts';
import { lively } from '../shell/Lens.tsx';
import { Graded, IconButton, Segment } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';

/** Hills at dawn: what a style is shown on until the first own picture is there. */
const LANDSCAPE = '/landscape.svg';

/** The rhythm of a style: every bar is one shot, as long as the shot is. */
export function CutPattern({ template }: { template: Template }) {
  const cuts = useMemo(() => {
    const total = 64;
    let at = 0;
    return template.acts.flatMap((act) => {
      const out: { at: number; long: number; peak: boolean }[] = [];
      let left = Math.max(1, Math.round((total * act.share) / 100));
      for (let n = 0; left > 0; n += 1) {
        const long = Math.min(left, act.beats[n % act.beats.length] ?? 4);
        out.push({ at, long, peak: act.peak ?? false });
        at += long;
        left -= long;
      }
      return out;
    });
  }, [template]);
  const whole = cuts.reduce((sum, c) => sum + c.long, 0);
  return (
    <svg className="cut-pattern" viewBox={`0 0 ${whole} 6`} preserveAspectRatio="none" aria-hidden="true">
      {cuts.map((c) => (
        <rect key={c.at} x={c.at + 0.25} y={c.peak ? 0 : 2} width={c.long - 0.5} height={c.peak ? 6 : 4} className={c.peak ? 'peak' : ''} />
      ))}
    </svg>
  );
}

/** The style learnt from the person's own films. */
const OWN = 'moj-styl';

export interface StyleChoice {
  value: string | null;
  /** The styles that go with the chosen music. */
  suits: string[];
  onChange: (id: string | null) => void;
  /** Show the app films to learn the person's style from. */
  onTeach: () => void;
}

/** Each style is shown on another good picture of this very footage. */
function useSamples(): string[] {
  const { shots, film, shot } = useFilm();
  return useMemo(() => {
    const inFilm = film.clips.map((c) => shot(c.shot)).filter((s) => s !== undefined);
    const best = [...shots].sort((a, b) => b.rating - a.rating || b.quality - a.quality);
    const seen = new Set<string>();
    return [...inFilm, ...best].filter((s) => !seen.has(s.id) && seen.add(s.id)).flatMap((s) => s.pictures[2] ?? []);
    // The pictures stay while the film changes, so the cards do not jump.
  }, [shots.length]);
}

/** Counts the cuts of a sample while it plays. */
function useCuts(lengths: number[], playing: boolean): number {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!playing) {
      setAt(0);
      return;
    }
    const timer = setTimeout(() => setAt((n) => n + 1), lengths[at % lengths.length]);
    return () => clearTimeout(timer);
  }, [playing, at, lengths]);
  return at;
}

/** One style with a sample: under the mouse its colours and its rhythm run on
 * the person's own pictures. */
function StyleCard({ template, pictures, first, chosen, suits, onChoose }: { template: Template; pictures: string[]; first: number; chosen: boolean; suits: boolean; onChoose: () => void }) {
  const [over, setOver] = useState(false);
  const cuts = useMemo(() => sampleCuts(template), [template]);
  const at = useCuts(cuts, over && pictures.length > 1 && lively());
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      aria-label={template.name}
      title={template.about}
      className="style-card"
      onClick={onChoose}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={() => setOver(true)}
      onBlur={() => setOver(false)}
    >
      <span className="style-picture">
        <Graded src={pictures[(first + at) % Math.max(1, pictures.length)] ?? LANDSCAPE} look={template.look} strength={template.strength} width={256} height={144} />
        <CutPattern template={template} />
        {suits && <em>K hudbe</em>}
        {chosen && <Check className="chosen" />}
      </span>
      <strong>{template.name}</strong>
      <small>{template.about}</small>
    </button>
  );
}

const ALL = 'all';

/** All styles with what they do, by what they feel like: under headings, or one
 * feeling at a time where there is room for the choice. */
export function StyleCards({ value, suits, onChange, onTeach, headings = false }: StyleChoice & { headings?: boolean }) {
  const { templates, shelfReady } = useFilm();
  const samples = useSamples();
  const [mood, setMood] = useState<Mood | typeof ALL>(ALL);
  const own = templates.some((template) => template.id === OWN);
  const cardsOf = (of: Mood | typeof ALL) =>
    templates
      .map((template, i) => ({ template, i }))
      .filter(({ template }) => (of === ALL || moodOf(template) === of) && !(mood === ALL && template.id === OWN))
      .map(({ template, i }) => (
        <StyleCard
          key={template.id}
          template={template}
          pictures={samples}
          first={i}
          chosen={value === template.id}
          suits={suits.includes(template.id)}
          onChoose={() => onChange(template.id)}
        />
      ));
  // The person's own one comes first.
  const mine = mood === ALL ? templates.findIndex((template) => template.id === OWN) : -1;
  return (
    <>
      {!headings && <Segment label="Nálada štýlu" value={mood} onChange={setMood} options={[{ value: ALL, text: 'Všetky' }, ...MOODS]} />}
      <div className="style-cards" role="radiogroup" aria-label={t.style}>
        {mood === ALL && (
          <button type="button" role="radio" aria-checked={value === null} aria-label={t.leaveToAi} className="style-card ai" onClick={() => onChange(null)}>
            <span className="style-picture">
              <Sparkles />
              {value === null && <Check className="chosen" />}
            </span>
            <strong>{t.leaveToAi}</strong>
            <small>{t.leaveToAiAbout}</small>
          </button>
        )}
        {mood === ALL && shelfReady && !own && (
          <button type="button" className="style-card ai" onClick={onTeach} aria-label="Môj štýl…">
            <span className="style-picture">
              <Fingerprint />
            </span>
            <strong>Môj štýl…</strong>
            <small>Ukáž appke filmy, s ktorými máš radosť, a bude strihať ako ty.</small>
          </button>
        )}
        {mine >= 0 && (
          <StyleCard
            template={templates[mine]!}
            pictures={samples}
            first={mine}
            chosen={value === OWN}
            suits={suits.includes(OWN)}
            onChoose={() => onChange(OWN)}
          />
        )}
        {headings
          ? MOODS.map((m) => (
              <Fragment key={m.value}>
                <h3>{m.text}</h3>
                {cardsOf(m.value)}
              </Fragment>
            ))
          : cardsOf(mood)}
      </div>
    </>
  );
}

/** The styles over the whole picture: the first thing in a new film. */
export function StyleGallery({ onClose, ...choice }: StyleChoice & { onClose: (() => void) | null }) {
  return (
    <section className="style-gallery" aria-label="Vyber štýl filmu" data-help="styles">
      <header>
        <h2>Vyber štýl filmu</h2>
        <p>Určí zábery, strih, farby, nápisy aj hudbu. Prejdi po ňom myšou a uvidíš ho na svojich záberoch.</p>
        {onClose && (
          <IconButton name="Späť na film" onClick={onClose}>
            <X />
          </IconButton>
        )}
      </header>
      <StyleCards {...choice} />
    </section>
  );
}

/** The styles in one row, above the film they belong to. */
export function Styles({ value, suits, onChange, onTeach }: StyleChoice) {
  const { templates, shelfReady } = useFilm();
  const samples = useSamples();
  // A style chosen by the music may lie outside the visible part of the row.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.querySelector('[aria-checked=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);
  return (
    <div className="styles" role="radiogroup" aria-label={t.style} ref={row}>
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        className="style ai"
        onClick={() => onChange(null)}
        title={t.leaveToAiAbout}
      >
        <span className="style-ai">
          <Sparkles />
        </span>
        <strong>{t.leaveToAi}</strong>
      </button>
      {shelfReady && templates.every((template) => template.id !== OWN) && (
        <button type="button" className="style own" onClick={onTeach} title="Ukáž appke filmy, s ktorými máš radosť, a bude strihať ako ty.">
          <span className="style-ai">
            <Fingerprint />
          </span>
          <strong>Môj štýl…</strong>
        </button>
      )}
      {templates.map((template, i) => (
        <button
          key={template.id}
          type="button"
          role="radio"
          aria-checked={value === template.id}
          className="style"
          onClick={() => onChange(template.id)}
          title={template.about}
        >
          <span className="style-picture">
            <Graded src={samples[i % Math.max(1, samples.length)] ?? LANDSCAPE} look={template.look} strength={template.strength} />
            <CutPattern template={template} />
          </span>
          <strong>{template.name}</strong>
          {suits.includes(template.id) && <em>K hudbe</em>}
        </button>
      ))}
    </div>
  );
}
