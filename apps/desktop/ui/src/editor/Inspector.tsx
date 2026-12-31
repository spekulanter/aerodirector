import type { MusicOrder } from '../ai/MusicWindow.tsx';
import { Animations } from './Animations.tsx';
import { GraphicPanel } from './GraphicPanel.tsx';
import { Matching } from './Matching.tsx';
import { MotionPick } from './MotionPick.tsx';
import { MusicPanel, SoundPanel } from './SoundPanels.tsx';
import { SpeedEditor } from './SpeedEditor.tsx';
import { Lock, LockOpen, Plus, RotateCcw, Star, Trash2, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Thing } from '../film/trial.ts';
import { useThing } from '../ui/drag.tsx';
import { clipAt } from '../film/model.ts';
import type { Clip, FilmStyle, Title, TitleDecor, TitleRow, Video } from '../film/model.ts';
import { arriving, change, changeAll, changeTitle, effectSpan, remove, setSpeed, SHORTEST_EFFECT, slip, slowest, stretchEffect, trim } from '../film/edit.ts';
import { joinRange } from '../film/effects.ts';
import { hasPart } from '../player/effects.ts';
import { NO_ADJUST } from '../player/grade.ts';
import type { ColorAdjust, Look } from '../player/grade.ts';
import { secondsText } from '../player/clock.ts';
import { creditRows, DECORS, filmedTexts, LEAST_SIZE, MOST_SIZE, ownTitle } from '../film/titles.ts';
import type { Decor } from '../film/titles.ts';
import { Decors } from './Decors.tsx';
import { Colors, Faces, OtherFont } from './Faces.tsx';
import { Button, Field, Graded, Pick, Segment, Slider, Stars } from '../ui/parts.tsx';
import {
  bars,
  looks,
  effects,
  moves,
  shotsText,
  titlePlaces,
  transitions,
} from '../i18n/sk.ts';

const choices = <T extends string>(names: Partial<Record<T, string>>) =>
  (Object.entries(names) as [T, string][]).map(([value, text]) => ({ value, text }));

const SLIDERS: { key: keyof ColorAdjust; text: string }[] = [
  { key: 'exposure', text: 'Jas' },
  { key: 'contrast', text: 'Kontrast' },
  { key: 'highlights', text: 'Svetlá' },
  { key: 'shadows', text: 'Tiene' },
  { key: 'temperature', text: 'Teplota' },
  { key: 'tint', text: 'Odtieň' },
  { key: 'saturation', text: 'Sýtosť' },
  { key: 'vibrance', text: 'Živosť' },
];

function Adjust({ value, onChange }: { value: ColorAdjust; onChange: (value: ColorAdjust) => void }) {
  return (
    <>
      {SLIDERS.map(({ key, text }) => (
        <Slider
          key={key}
          label={text}
          min={-100}
          max={100}
          value={value[key]}
          onChange={(v) => onChange({ ...value, [key]: v })}
        />
      ))}
    </>
  );
}

export function LookGrid({ value, picture, onChange, thing }: {
  value: Look;
  picture: string | undefined;
  /** For what is chosen in the film. */
  onChange?: (look: Look) => void;
  /** In the library: something to look at and to drag. */
  thing?: (look: Look) => Thing;
}) {
  const handle = useThing();
  return (
    <div className="look-grid" role={thing ? 'group' : 'radiogroup'} aria-label="Farby">
      {choices(looks).map((look) => (
        <button
          key={look.value}
          type="button"
          {...(thing
            ? { 'data-now': look.value === value, ...handle(thing(look.value)) }
            : { role: 'radio', 'aria-checked': look.value === value, onClick: () => onChange?.(look.value) })}
        >
          <Graded src={picture} look={look.value} width={128} height={72} />
          <span>{look.text}</span>
        </button>
      ))}
    </div>
  );
}

/** In which part of the clip its effect is seen. */
function EffectTime({ clip }: { clip: Clip }) {
  const { film, apply } = useFilm();
  if (!hasPart(clip.effect) || clip.frames < 2 * SHORTEST_EFFECT) return null;
  const [from, to] = effectSpan(clip);
  const text = (frames: number) => secondsText(frames, film.rate);
  const put = (start: number, end: number) => apply('Trvanie efektu', (f) => stretchEffect(f, clip.id, start, end), { join: true });
  return (
    <>
      <Slider label="Začiatok efektu" min={0} max={clip.frames - SHORTEST_EFFECT} value={from} text={text} onChange={(v) => put(v, Math.min(clip.frames, v + to - from))} />
      <Slider
        label="Dĺžka efektu"
        min={SHORTEST_EFFECT}
        max={clip.frames}
        neutral={clip.frames}
        value={to - from}
        text={text}
        onChange={(v) => put(Math.min(from, clip.frames - v), Math.min(from, clip.frames - v) + v)}
      />
    </>
  );
}

function ClipPanel({ clip, source }: { clip: Clip; source: Video }) {
  const { film, video, apply, shot, rate, part: tab, openPart: setTab } = useFilm();
  const seconds = (frames: number) => secondsText(frames, film.rate);
  const own = shot(clip.shot);
  const first = film.clips[0]?.id === clip.id;
  const set = (label: string, values: Partial<Clip>) => apply(label, (f) => change(f, clip.id, values), { join: true });
  const least = slowest(film, source);
  const join = joinRange(film, clip.id, video);
  return (
    <>
      <header className="inspector-head">
        <h2>{own?.subject || clip.shot || 'Záber'}</h2>
        <p>
          {source.name}, {own ? moves[own.move] : ''}
        </p>
        {own && <Stars value={own.rating} onChange={(stars) => rate(own.id, stars)} />}
      </header>
      <Segment
        label="Vlastnosti záberu"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'clip', text: 'Záber' },
          { value: 'colour', text: 'Farby' },
          { value: 'cut', text: 'Prechod' },
        ]}
      />
      {tab === 'clip' && (
        <div className="inspector-body">
          <Slider
            label="Dĺžka"
            min={5}
            max={200}
            neutral={Math.round((clip.frames * film.rate.den * 10) / film.rate.num)}
            value={Math.round((clip.frames * film.rate.den * 10) / film.rate.num)}
            text={(v) => `${(v / 10).toFixed(1).replace('.', ',')} s`}
            onChange={(v) => {
              const frames = Math.round((v * film.rate.num) / (film.rate.den * 10));
              apply('Dĺžka záberu', (f) => {
                const now = f.clips.find((c) => c.id === clip.id);
                return now ? trim(f, clip.id, 'end', frames - now.frames, source) : f;
              }, { join: true });
            }}
          />
          <Slider
            label="Rýchlosť"
            min={25}
            max={400}
            step={5}
            neutral={100}
            unit=" %"
            value={clip.percent}
            onChange={(v) => apply('Rýchlosť', (f) => setSpeed(f, clip.id, v, source), { join: true })}
          />
          {clip.percent < least && (
            <p className="hint warn">Pod {least} % sa bude obraz trhať, záber na to nemá dosť snímok.</p>
          )}
          <SpeedEditor clip={clip} least={least} onChange={(ramp) => set('Priebeh rýchlosti', { ramp })} />
          <MotionPick value={clip.motion} clip={clip.id} onChange={(motion) => set('Pohyb obrazu', { motion })} />
          <Pick label="Efekt" value={clip.effect} options={choices(effects)} onChange={(effect) => set('Efekt', { effect })} />
          <EffectTime clip={clip} />
          <Slider
            label="Odkiaľ z videa"
            min={0}
            max={Math.max(1, source.frames - Math.ceil((clip.frames * clip.percent) / 100))}
            neutral={own?.from ?? 0}
            value={clip.from}
            text={(v) => `od ${secondsText(v, source.rate)}`}
            onChange={(v) => apply('Časť videa', (f) => slip(f, clip.id, v - (f.clips.find((c) => c.id === clip.id)?.from ?? v), source), { join: true })}
          />
        </div>
      )}
      {tab === 'colour' && (
        <div className="inspector-body">
          <Matching clip={clip.id} />
          <Adjust value={clip.adjust} onChange={(adjust) => set('Farby záberu', { adjust })} />
          <Button tone="quiet" onClick={() => set('Farby záberu', { adjust: NO_ADJUST, look: 'none' })}>
            Vrátiť farby záberu
          </Button>
          <Field label="Vlastný filter záberu">
            <LookGrid value={clip.look} picture={own?.pictures[2]} onChange={(look) => set('Filter záberu', { look })} />
          </Field>
        </div>
      )}
      {tab === 'cut' && (
        <div className="inspector-body">
          {first ? (
            <p className="hint">Prvý záber nemá pred sebou žiadny iný. Film otvára rozjasnenie, to je vo vlastnostiach filmu.</p>
          ) : (
            <>
              <Pick
                label="Prechod na začiatku záberu"
                value={clip.transition}
                options={choices(transitions)}
                onChange={(transition) =>
                  set('Prechod', {
                    transition,
                    transitionFrames: transition === 'none' ? 0 : clip.transitionFrames || Math.min(18, Math.floor(clip.frames / 2)),
                  })
                }
              />
              {clip.transition !== 'none' && join && (
                <Slider
                  label="Dĺžka prechodu"
                  min={join.min}
                  max={join.max}
                  neutral={Math.min(18, join.max)}
                  value={clip.transitionFrames}
                  text={seconds}
                  onChange={(transitionFrames) => set('Prechod', { transitionFrames })}
                />
              )}
            </>
          )}
        </div>
      )}
      <footer className="inspector-foot">
        <Button
          tone="quiet"
          icon={clip.protected ? <Lock /> : <LockOpen />}
          onClick={() => set('Zámok', { protected: !clip.protected })}
        >
          {clip.protected ? 'Zamknutý pred AI' : 'Zamknúť pred AI'}
        </Button>
        <Button tone="quiet" icon={<Trash2 />} onClick={() => apply('Odstrániť záber', (f) => remove(f, [clip.id]))}>
          Odstrániť
        </Button>
      </footer>
    </>
  );
}

/** What several marked clips have in common can be changed at once. */
function ManyPanel({ clips, ids }: { clips: Clip[]; ids: string[] }) {
  const { film, apply, video, shot } = useFilm();
  const inFilm = clips.map((c) => c.id);
  const [first] = clips;
  /** The value they share, or the first one's. */
  const of = <K extends keyof Clip>(key: K): Clip[K] => first![key];
  const set = (label: string, values: Partial<Clip>) => apply(label, (f) => changeAll(f, inFilm, values), { join: true });
  const locked = clips.every((c) => c.protected);
  const least = Math.max(...clips.map((c) => { const v = video(c.video); return v ? slowest(film, v) : 100; }));
  return (
    <>
      <header className="inspector-head">
        <h2>{shotsText(clips.length)}</h2>
        <p>
          Spolu {secondsText(clips.reduce((sum, c) => sum + c.frames, 0), film.rate)}. Zmena platí pre všetky označené.
        </p>
      </header>
      <div className="inspector-body">
        <Slider
          label="Rýchlosť"
          min={25}
          max={400}
          step={5}
          neutral={100}
          unit=" %"
          value={of('percent')}
          onChange={(v) =>
            apply(
              'Rýchlosť',
              (f) =>
                inFilm.reduce((now, id) => {
                  const source = video(now.clips.find((c) => c.id === id)?.video ?? -1);
                  return source ? setSpeed(now, id, v, source) : now;
                }, f),
              { join: true },
            )
          }
        />
        {of('percent') < least && <p className="hint warn">Pod {least} % sa bude obraz niektorých záberov trhať.</p>}
        <MotionPick value={of('motion')} onChange={(motion) => set('Pohyb obrazu', { motion })} />
        <Pick label="Efekt" value={of('effect')} options={choices(effects)} onChange={(effect) => set('Efekt', { effect })} />
        <Pick
          label="Prechod na začiatku"
          value={of('transition')}
          options={choices(transitions)}
          onChange={(transition) => set('Prechod', { transition, transitionFrames: transition === 'none' ? 0 : of('transitionFrames') || 18 })}
        />
        <Field label="Filter záberov">
          <LookGrid value={of('look')} picture={shot(of('shot'))?.pictures[2]} onChange={(look) => set('Filter záberu', { look })} />
        </Field>
        <details>
          <summary>Jemné doladenie farieb</summary>
          <Adjust value={of('adjust')} onChange={(adjust) => set('Farby záberu', { adjust })} />
        </details>
      </div>
      <footer className="inspector-foot">
        <Button tone="quiet" icon={locked ? <Lock /> : <LockOpen />} onClick={() => set('Zámok', { protected: !locked })}>
          {locked ? 'Zamknuté pred AI' : 'Zamknúť pred AI'}
        </Button>
        <Button tone="quiet" icon={<Trash2 />} onClick={() => apply('Odstrániť zábery', (f) => remove(f, ids))}>
          Odstrániť
        </Button>
      </footer>
    </>
  );
}

/** What the third text of a decoration is. */
const NOTES: Partial<Record<TitleDecor, string>> = {
  lines: 'Dátum nad názvom',
  frame: 'Dole v ráme',
  ridge: 'Tretí riadok',
  stamp: 'V strede pečiatky',
  calendar: 'Deň a mesiac',
};
/** A second line that is not simply under the name. */
const BELOW: Partial<Record<TitleDecor, string>> = { frame: 'Hore v ráme', stamp: 'Dole po obvode', credits: 'Pod poďakovaním' };

function CreditRows({ rows, onChange }: { rows: TitleRow[]; onChange: (rows: TitleRow[]) => void }) {
  const set = (at: number, values: Partial<TitleRow>) => onChange(rows.map((r, i) => (i === at ? { ...r, ...values } : r)));
  return (
    <div className="credit-rows" role="group" aria-label="Riadky záverečných titulkov">
      {rows.map((row, i) => (
        <div key={i}>
          <input type="text" maxLength={60} aria-label={`Riadok ${i + 1}, názov`} placeholder="Napr. Dron" value={row.name} onChange={(e) => set(i, { name: e.target.value })} />
          <input type="text" maxLength={60} aria-label={`Riadok ${i + 1}, text`} placeholder="Doplň" value={row.value} onChange={(e) => set(i, { value: e.target.value })} />
          <button type="button" className="icon" aria-label={`Odstrániť riadok ${row.name}`} onClick={() => onChange(rows.filter((_, at) => at !== i))}>
            <X />
          </button>
        </div>
      ))}
      <p className="hint">Riadok bez textu vpravo sa vo filme neukáže.</p>
      {rows.length < 8 && (
        <Button tone="quiet" icon={<Plus />} onClick={() => onChange([...rows, { name: '', value: '' }])}>
          Pridať riadok
        </Button>
      )}
    </div>
  );
}

function TitlePanel({ title }: { title: Title }) {
  const { film, videos, apply, length, clock, shot, ownTitles, keepTitle, say } = useFilm();
  const own = ownTitle(title, film.rate);
  const kept = ownTitles.some((t) => JSON.stringify(t) === JSON.stringify(own));
  const keep = async () => {
    if (await keepTitle(own)) say({ text: `Titulok ${title.text} nájdeš v každom filme vľavo pod Nápisy, v časti Moje titulky.` });
  };
  const days = filmedTexts(film, videos, title.at);
  const seconds = (frames: number) => secondsText(frames, film.rate);
  const set = (values: Partial<Title>) => apply('Nápis', (f) => changeTitle(f, title.id, values), { join: true });
  const decor = DECORS.find((d) => d.id === title.decor);
  const note = NOTES[title.decor];
  // The day goes where the decoration has a place for it.
  const dayIn = decor && decor.note && decor.day === 'note' ? 'note' : 'subtitle';
  const look = (next: Decor | null) => {
    const { style, font, color } = next ?? { style: 'cinematic', font: '', color: 'white' };
    set({
      decor: next?.id ?? 'none',
      style,
      font,
      color,
      spot: null,
      rows: next?.day === 'rows' && title.rows.length === 0 ? creditRows(film, videos) : title.rows,
    });
    clock.seek(title.at);
    clock.play();
  };
  return (
    <>
      <header className="inspector-head">
        <h2>{decor?.name ?? 'Nápis'}</h2>
      </header>
      <div className="inspector-body">
        {title.decor === 'credits' && <CreditRows rows={title.rows} onChange={(rows) => set({ rows })} />}
        <label className="field">
          <span>{title.decor === 'credits' ? 'Posledné slovo' : 'Text'}</span>
          <input type="text" maxLength={80} value={title.text} onChange={(e) => set({ text: e.target.value })} />
        </label>
        <label className="field">
          <span>{BELOW[title.decor] ?? 'Druhý riadok'}</span>
          <input type="text" maxLength={80} value={title.subtitle} onChange={(e) => set({ subtitle: e.target.value })} />
        </label>
        {note && (
          <label className="field">
            <span>{note}</span>
            <input type="text" maxLength={80} value={title.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
        )}
        {days.length > 0 && title.decor !== 'credits' && (
          <div className="days" role="group" aria-label={dayIn === 'note' ? 'Dátum natočenia do titulku' : 'Dátum natočenia do druhého riadka'}>
            <span>Dátum natočenia</span>
            {days.map((day) => (
              <button key={day} type="button" aria-pressed={title[dayIn] === day} onClick={() => set({ [dayIn]: day })}>
                {day}
              </button>
            ))}
          </div>
        )}
        <Slider
          label="Trvanie"
          min={30}
          max={Math.max(31, Math.min(length, 360))}
          neutral={105}
          value={title.frames}
          text={seconds}
          onChange={(frames) => set({ frames })}
        />
        <Slider
          label="Veľkosť"
          min={LEAST_SIZE}
          max={MOST_SIZE}
          step={5}
          unit=" %"
          neutral={100}
          value={title.size}
          onChange={(size) => set({ size })}
        />
        <Field label="Farba">
          <Colors value={title.color} onChange={(color) => set({ color })} />
        </Field>
        {!decor && (
          <Pick
            label="Miesto"
            value={title.spot ? 'own' : title.place}
            options={[...(title.spot ? [{ value: 'own' as const, text: 'Vlastné' }] : []), ...choices(titlePlaces)]}
            onChange={(place) => place !== 'own' && set({ place, spot: null })}
          />
        )}
        <div className="moved">
          <p className="hint">{title.spot ? 'Titulok je posunutý inam, ako zvyčajne býva.' : 'V obraze ho chytíš myšou a posunieš, kam chceš.'}</p>
          {title.spot && (
            <Button tone="quiet" icon={<RotateCcw />} onClick={() => set({ spot: null })}>
              Vrátiť na miesto
            </Button>
          )}
        </div>
        <details open={decor !== undefined}>
          <summary>Ozdoba</summary>
          <Decors value={title.decor} picture={shot(clipAt(film, title.at)?.clip.shot ?? null)?.pictures[1]} onChoose={look} />
          {decor && (
            <Button tone="quiet" icon={<X />} onClick={() => look(null)}>
              Bez ozdoby
            </Button>
          )}
        </details>
        <Field label="Štýl písma">
          <Faces value={title} onChoose={({ style, font }) => set({ style, font })} />
        </Field>
        <OtherFont key={title.id} font={title.font} onChoose={(font) => set({ font })} />
        {!decor && (
          <Field label="Animácia">
            <Animations
              style={title.style}
              font={title.font}
              value={title.animation}
              onChoose={(animation) => {
                set(arriving(title, animation));
                // Show it in the picture.
                clock.seek(title.at);
                clock.play();
              }}
            />
            {title.animation === 'typing' && (
              <label className="field check">
                <input type="checkbox" checked={title.keys} onChange={(e) => set({ keys: e.target.checked })} />
                <span>Ťukanie kláves</span>
              </label>
            )}
          </Field>
        )}
      </div>
      <footer className="inspector-foot">
        <Button tone="quiet" icon={<Star />} disabled={kept || title.text.trim() === ''} onClick={() => void keep()}>
          {kept ? 'V mojich titulkoch' : 'Uložiť k mojim titulkom'}
        </Button>
        <Button tone="quiet" icon={<Trash2 />} onClick={() => apply('Odstrániť nápis', (f) => remove(f, [title.id]))}>
          Odstrániť
        </Button>
      </footer>
    </>
  );
}

function FilmPanel() {
  const { film, apply, shot } = useFilm();
  const { style } = film;
  const seconds = (frames: number) => secondsText(frames, film.rate);
  const set = (label: string, values: Partial<FilmStyle>) =>
    apply(label, (f) => ({ ...f, style: { ...f.style, ...values } }), { join: true });
  const picture = film.clips.map((c) => shot(c.shot)?.pictures[2]).find((p) => p !== undefined);
  return (
    <>
      <header className="inspector-head">
        <h2>Celý film</h2>
        <p>Vyber záber na osi a uvidíš jeho vlastnosti.</p>
      </header>
      <div className="inspector-body">
        <Field label="Farby filmu">
          <LookGrid value={style.look} picture={picture} onChange={(look) => set('Farby filmu', { look })} />
        </Field>
        {style.look !== 'none' && (
          <Slider label="Sila farieb" min={0} max={100} neutral={100} unit=" %" value={style.strength} onChange={(strength) => set('Sila farieb', { strength })} />
        )}
        <Matching />
        <Pick label="Pásy" value={style.bars} options={choices(bars)} onChange={(b) => set('Pásy', { bars: b })} />
        <Slider label="Tmavšie rohy" min={0} max={100} value={style.vignette} onChange={(vignette) => set('Rohy', { vignette })} />
        <Slider label="Filmové zrno" min={0} max={100} value={style.grain} onChange={(grain) => set('Zrno', { grain })} />
        <Slider label="Rozjasnenie na začiatku" min={0} max={120} text={seconds} value={style.fadeIn} onChange={(fadeIn) => set('Začiatok', { fadeIn })} />
        <Slider label="Stmavnutie na konci" min={0} max={150} text={seconds} value={style.fadeOut} onChange={(fadeOut) => set('Koniec', { fadeOut })} />
        <details>
          <summary>Jemné doladenie farieb</summary>
          <Adjust value={style.adjust} onChange={(adjust) => set('Doladenie farieb', { adjust })} />
        </details>
      </div>
    </>
  );
}

export function Inspector({ onMusic }: { onMusic: (order: MusicOrder) => void }) {
  const { film, selected, marked, video } = useFilm();
  const clips = film.clips.filter((c) => marked.includes(c.id));
  const clip = film.clips.find((c) => c.id === selected);
  const title = film.titles.find((x) => x.id === selected);
  const sound = film.sounds.find((x) => x.id === selected);
  const graphic = film.graphics.find((x) => x.id === selected);
  const source = clip && video(clip.video);
  return (
    <section className="inspector" aria-label="Vlastnosti" data-help="side">
      {clips.length > 1 ? (
        <ManyPanel clips={clips} ids={marked} />
      ) : clip && source ? (
        <ClipPanel key={clip.id} clip={clip} source={source} />
      ) : title ? (
        <TitlePanel key={title.id} title={title} />
      ) : sound ? (
        <SoundPanel key={sound.id} sound={sound} />
      ) : graphic ? (
        <GraphicPanel key={graphic.id} graphic={graphic} />
      ) : film.music && selected?.startsWith('m') ? (
        <MusicPanel music={film.music} index={Number(selected.slice(1))} onMusic={onMusic} />
      ) : (
        <FilmPanel />
      )}
    </section>
  );
}
