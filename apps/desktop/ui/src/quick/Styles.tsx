import { useEffect, useMemo, useRef } from 'react';
import { Fingerprint, Sparkles } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Template } from '../film/model.ts';
import { Graded } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';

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

/** `suits` are the styles that go with the chosen music. */
export function Styles({
  value,
  suits,
  onChange,
  onTeach,
}: {
  value: string | null;
  suits: string[];
  onChange: (id: string | null) => void;
  onTeach: () => void;
}) {
  const { templates, shots, film, shot, shelfReady } = useFilm();
  /** Each style is shown on another good picture of this very footage. */
  const samples = useMemo(() => {
    const inFilm = film.clips.map((c) => shot(c.shot)).filter((s) => s !== undefined);
    const best = [...shots].sort((a, b) => b.rating - a.rating || b.quality - a.quality);
    const videos = new Set<string>();
    return [...inFilm, ...best].filter((s) => !videos.has(s.id) && videos.add(s.id)).map((s) => s.pictures[2]);
    // The pictures stay while the film changes, so the cards do not jump.
  }, [shots.length]);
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
            <Graded src={samples[i % Math.max(1, samples.length)]} look={template.look} strength={template.strength} />
            <CutPattern template={template} />
          </span>
          <strong>{template.name}</strong>
          {suits.includes(template.id) && <em>K hudbe</em>}
        </button>
      ))}
    </div>
  );
}
