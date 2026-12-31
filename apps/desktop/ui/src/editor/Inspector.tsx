import type { MusicOrder } from '../ai/MusicWindow.tsx';
import { Animations } from './Animations.tsx';
import { GraphicPanel } from './GraphicPanel.tsx';
import { MusicPanel, SoundPanel } from './SoundPanels.tsx';
import { SpeedEditor } from './SpeedEditor.tsx';
import { Lock, LockOpen, Trash2 } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Clip, FilmStyle, Title, Video } from '../film/model.ts';
import { change, changeAll, changeTitle, remove, setSpeed, slip, slowest, trim } from '../film/edit.ts';
import { NO_ADJUST } from '../player/grade.ts';
import type { ColorAdjust, Look } from '../player/grade.ts';
import { secondsText } from '../player/clock.ts';
import { filmedTexts, LEAST_SIZE, MOST_SIZE } from '../film/titles.ts';
import { Colors, Faces, OtherFont } from './Faces.tsx';
import { Button, Field, Graded, Pick, Segment, Slider, Stars } from '../ui/parts.tsx';
import {
  bars,
  looks,
  effects,
  motions,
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

export function LookGrid({ value, picture, onChange }: { value: Look; picture: string | undefined; onChange: (look: Look) => void }) {
  return (
    <div className="look-grid" role="radiogroup" aria-label="Farby">
      {choices(looks).map((look) => (
        <button
          key={look.value}
          type="button"
          role="radio"
          aria-checked={look.value === value}
          onClick={() => onChange(look.value)}
        >
          <Graded src={picture} look={look.value} width={128} height={72} />
          <span>{look.text}</span>
        </button>
      ))}
    </div>
  );
}

function ClipPanel({ clip, source }: { clip: Clip; source: Video }) {
  const { film, apply, shot, rate, part: tab, openPart: setTab } = useFilm();
  const seconds = (frames: number) => secondsText(frames, film.rate);
  const own = shot(clip.shot);
  const first = film.clips[0]?.id === clip.id;
  const set = (label: string, values: Partial<Clip>) => apply(label, (f) => change(f, clip.id, values), { join: true });
  const least = slowest(film, source);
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
          <Pick label="Pohyb obrazu" value={clip.motion} options={choices(motions)} onChange={(motion) => set('Pohyb obrazu', { motion })} />
          <Pick label="Efekt" value={clip.effect} options={choices(effects)} onChange={(effect) => set('Efekt', { effect })} />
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
              {clip.transition !== 'none' && (
                <Slider
                  label="Dĺžka prechodu"
                  min={4}
                  max={Math.max(5, Math.floor(clip.frames / 2))}
                  neutral={Math.min(18, Math.floor(clip.frames / 2))}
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
        <Pick label="Pohyb obrazu" value={of('motion')} options={choices(motions)} onChange={(motion) => set('Pohyb obrazu', { motion })} />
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

function TitlePanel({ title }: { title: Title }) {
  const { film, videos, apply, length, clock } = useFilm();
  const days = filmedTexts(film, videos, title.at);
  const seconds = (frames: number) => secondsText(frames, film.rate);
  const set = (values: Partial<Title>) => apply('Nápis', (f) => changeTitle(f, title.id, values), { join: true });
  return (
    <>
      <header className="inspector-head">
        <h2>Nápis</h2>
      </header>
      <div className="inspector-body">
        <label className="field">
          <span>Text</span>
          <input type="text" maxLength={80} value={title.text} onChange={(e) => set({ text: e.target.value })} />
        </label>
        <label className="field">
          <span>Druhý riadok</span>
          <input type="text" maxLength={80} value={title.subtitle} onChange={(e) => set({ subtitle: e.target.value })} />
        </label>
        {days.length > 0 && (
          <div className="days" role="group" aria-label="Dátum natočenia do druhého riadka">
            <span>Dátum natočenia</span>
            {days.map((day) => (
              <button key={day} type="button" aria-pressed={title.subtitle === day} onClick={() => set({ subtitle: day })}>
                {day}
              </button>
            ))}
          </div>
        )}
        <Field label="Štýl písma">
          <Faces value={title} onChoose={({ style, font }) => set({ style, font })} />
        </Field>
        <OtherFont key={title.id} font={title.font} onChoose={(font) => set({ font })} />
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
        <Field label="Animácia">
          <Animations
            style={title.style}
            font={title.font}
            value={title.animation}
            onChoose={(animation) => {
              set({ animation });
              // Show it in the picture.
              clock.seek(title.at);
              clock.play();
            }}
          />
        </Field>
        <Pick label="Miesto" value={title.place} options={choices(titlePlaces)} onChange={(place) => set({ place })} />
        <Slider
          label="Trvanie"
          min={30}
          max={Math.max(31, Math.min(length, 360))}
          neutral={105}
          value={title.frames}
          text={seconds}
          onChange={(frames) => set({ frames })}
        />
      </div>
      <footer className="inspector-foot">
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
