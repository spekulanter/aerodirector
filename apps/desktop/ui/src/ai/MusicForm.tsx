// What a new track should be like. Nothing has to be chosen or written: the
// length and the high point come from the film, the rest is left to the maker.

import { useEffect, useState } from 'react';
import { Music } from 'lucide-react';
import type { MusicCourse, MusicInstrument, MusicMood, MusicTempo, MusicWish } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan, placed } from '../film/model.ts';
import type { Span } from '../film/model.ts';
import { madeHere } from '../film/sounds.ts';
import { trackName } from '../film/tracks.ts';
import { secondText, troubleText, whoNames } from '../i18n/sk.ts';
import { Button, Pick, Segment } from '../ui/parts.tsx';
import { clockText } from '../player/clock.ts';
import { composer, useCrew } from './crew.tsx';

export interface MusicOrder {
  /** A track to start from; the rest then says what should be different. */
  like?: string;
  /** Only for this part of the music, in its milliseconds. */
  part?: Span;
}

const MAKERS = {
  gpt: { longest: 180, about: 'Najviac 3 minúty, bez spevu. Využíva limit tvojho predplatného ChatGPT.', takes: 'Trvá to asi dve minúty, zatiaľ môžeš strihať ďalej.' },
  eleven_labs: { longest: 600, about: 'Najviac 10 minút, bez spevu. Míňa kredity tvojho účtu ElevenLabs.', takes: 'Zatiaľ môžeš strihať ďalej.' },
  app: { longest: 290, about: 'Appka skladá hneď a zadarmo. Zvuk je jednoduchší, počúva len na náladu a tempo.', takes: 'O chvíľu je hotová.' },
};
type Maker = keyof typeof MAKERS;
const nameOf = (maker: Maker) => (maker === 'app' ? 'Appka' : whoNames[maker]);

const MOODS: { value: MusicMood; text: string }[] = [
  { value: 'calm', text: 'Pokojná' },
  { value: 'joyful', text: 'Radostná' },
  { value: 'tender', text: 'Dojemná' },
  { value: 'grand', text: 'Veľkolepá' },
  { value: 'tense', text: 'Napínavá' },
  { value: 'mysterious', text: 'Tajomná' },
];
const ANY = 'any';
const TEMPOS: { value: MusicTempo | typeof ANY; text: string }[] = [
  { value: ANY, text: 'Podľa žánru' },
  { value: 'slow', text: 'Pomalé' },
  { value: 'steady', text: 'Stredné' },
  { value: 'lively', text: 'Rýchle' },
];
const COURSES: { value: MusicCourse | typeof ANY; text: string }[] = [
  { value: ANY, text: 'Nechať na skladateľa' },
  { value: 'grows', text: 'Ticho začne a postupne silnie' },
  { value: 'even', text: 'Rovnomerná celý čas' },
  { value: 'strong', text: 'Naplno od začiatku' },
];
const INSTRUMENTS: { value: MusicInstrument; text: string }[] = [
  { value: 'piano', text: 'Klavír' },
  { value: 'strings', text: 'Sláčiky' },
  { value: 'guitar', text: 'Gitara' },
  { value: 'synths', text: 'Syntetizátor' },
  { value: 'flute', text: 'Flauta' },
  { value: 'brass', text: 'Plechy' },
  { value: 'drums', text: 'Bicie' },
  { value: 'no_drums', text: 'Bez bicích' },
];
const AGAINST: Partial<Record<MusicInstrument, MusicInstrument>> = { drums: 'no_drums', no_drums: 'drums' };

/** Nothing chosen. */
export const PLAIN_WISH: Omit<MusicWish, 'seconds' | 'name'> = {
  genre: null, mood: null, tempo: null, course: null, instruments: [], brief: '', peak: null, like: null, by_app: false,
};
type Choices = Pick<MusicWish, 'genre' | 'mood' | 'tempo' | 'course' | 'instruments' | 'brief'> & {
  /** Null while it follows the film. */
  seconds: number | null;
  peak: number | null;
  name: string;
  use: boolean;
  byApp: boolean;
};
const FRESH: Choices = { ...PLAIN_WISH, seconds: null, name: '', use: true, byApp: false };
/** The choices of the open film stay when the panel shows something else. */
let kept: { film: string; choices: Choices } | null = null;

function Chips<T extends string>({ label, options, chosen, onToggle }: { label: string; options: { value: T; text: string }[]; chosen: T[]; onToggle: (value: T) => void }) {
  return (
    <div className="field">
      <span>{label}</span>
      <div className="chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={chosen.includes(o.value)} onClick={() => onToggle(o.value)}>
            {o.text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** `wide` has room for the kinds of music with their descriptions. */
export function MusicForm({ order = {}, wide = false, onOrdered }: { order?: MusicOrder; wide?: boolean; onOrdered: () => void }) {
  const { engine, film, video, desk, shot, say, useWhenMade, tracks, genres } = useFilm();
  const { card } = useCrew();
  const { id } = desk.truth;
  // One part, or another take of a track, is a thing of its own.
  const own = order.part !== undefined || order.like !== undefined;
  const [choices, setChoices] = useState<Choices>(!own && kept?.film === id ? kept.choices : FRESH);
  const set = (next: Partial<Choices>) => setChoices((now) => ({ ...now, ...next }));
  useEffect(() => {
    if (!own) kept = { film: id, choices };
  }, [own, id, choices]);
  const [like, setLike] = useState(order.like && madeHere(order.like) ? order.like : '');
  const [busy, setBusy] = useState(false);

  const hired = composer(card);
  const who: Maker = like && hired ? hired : hired && !choices.byApp ? hired : 'app';
  const maker = MAKERS[who];
  const byApp = who === 'app';
  const { part } = order;
  const inSeconds = (frames: number) => Math.round(milliseconds(frames, film.rate) / 1000);
  // Music plays between the opening and the closing.
  const span = musicSpan(film, video);
  const length = span.to - span.from;
  const wanted = part ? Math.ceil((part.to - part.from) / 1000) + 1 : length > 0 ? inSeconds(length) + 2 : 60;
  const usual = Math.min(maker.longest, Math.max(10, wanted));
  const seconds = part ? usual : (choices.seconds ?? usual);
  // The best shot of the film is where the music should be strongest.
  const hero = placed(film).find((p) => shot(p.clip.shot)?.role === 'hero');
  const high = hero && !part ? inSeconds(Math.max(0, hero.at - span.from)) : Math.round(seconds * 0.6);
  const peak = Math.min(Math.max(0, seconds - 1), choices.peak ?? high);
  const genre = like || byApp ? undefined : genres.find((g) => g.id === choices.genre);
  const mood = MOODS.find((m) => m.value === choices.mood);
  const earlier = tracks.filter((t) => madeHere(t.file) && (t.origin !== 'other_film' || t.file === like));
  const said = [length > 0 && !part && choices.seconds === null ? `dlhá ako film (${clockText(length, film.rate)})` : `${seconds} s`, `najsilnejšia v ${peak}. sekunde`];

  const make = async () => {
    setBusy(true);
    try {
      const job = await engine.music({
        genre: genre?.id ?? null,
        mood: choices.mood,
        tempo: choices.tempo,
        course: byApp ? null : choices.course,
        instruments: byApp ? [] : choices.instruments,
        brief: byApp ? '' : choices.brief,
        seconds,
        // Music that is the same all the time has no high point.
        peak: choices.course === 'even' && !byApp ? null : peak,
        like: byApp ? null : like || null,
        name: choices.name.trim() || [film.name, genre?.name ?? mood?.text].filter(Boolean).join(' '),
        by_app: byApp,
      });
      if (choices.use) useWhenMade(job, part ?? null);
      say({ text: `${nameOf(who)} skladá hudbu. ${maker.takes}` });
      onOrdered();
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
    }
    setBusy(false);
  };
  const toggle = (value: MusicInstrument) =>
    set({
      instruments: choices.instruments.includes(value)
        ? choices.instruments.filter((i) => i !== value)
        : [...choices.instruments.filter((i) => i !== AGAINST[value]), value],
    });
  return (
    <div className="music-form">
      {hired && !like && (
        <Segment
          label="Kto skladá"
          value={who}
          options={[hired, 'app' as const].map((value) => ({ value, text: nameOf(value) }))}
          onChange={(value) => set({ byApp: value === 'app' })}
        />
      )}
      <p className="hint">
        {maker.about}
        {!hired && ' Lepšiu zloží GPT alebo ElevenLabs, pripojíš ich v nastaveniach.'}
      </p>
      {wide && hired && earlier.length > 0 && (
        <Pick
          label="Vychádzať z"
          value={like}
          options={[{ value: '', text: 'Úplne nová skladba' }, ...earlier.map(({ file }) => ({ value: file, text: trackName(file) }))]}
          onChange={setLike}
        />
      )}
      {!like && !byApp && wide && (
        <div className="genres" role="radiogroup" aria-label="Žáner">
          {genres.map((g) => (
            <button key={g.id} type="button" role="radio" aria-checked={genre?.id === g.id} onClick={() => set({ genre: genre?.id === g.id ? null : g.id })}>
              <strong>{g.name}</strong>
              <span>{g.about}</span>
            </button>
          ))}
        </div>
      )}
      {!like && !byApp && !wide && (
        <>
          <Pick
            label="Žáner"
            value={genre?.id ?? ''}
            options={[{ value: '', text: 'Nechať na skladateľa' }, ...genres.map((g) => ({ value: g.id, text: g.name }))]}
            onChange={(value) => set({ genre: value || null })}
          />
          {genre && <p className="hint">{genre.about}</p>}
        </>
      )}
      <Chips label="Nálada" options={MOODS} chosen={choices.mood ? [choices.mood] : []} onToggle={(value) => set({ mood: value === choices.mood ? null : value })} />
      <div className="field">
        <span>Tempo</span>
        <Segment
          label="Tempo"
          value={choices.tempo ?? ANY}
          options={TEMPOS.map((o) => (o.value === ANY && !genre ? { ...o, text: 'Hocijaké' } : o))}
          onChange={(value) => set({ tempo: value === ANY ? null : value })}
        />
      </div>
      {!byApp && (
        <>
          <Chips label="Nástroje" options={INSTRUMENTS} chosen={choices.instruments} onToggle={toggle} />
          <Pick label="Priebeh" value={choices.course ?? ANY} options={COURSES} onChange={(value) => set({ course: value === ANY ? null : value })} />
          <label className="field">
            <span>{like ? 'Čo má byť iné' : 'Vlastnými slovami (nemusíš)'}</span>
            <textarea
              rows={2}
              maxLength={1200}
              value={choices.brief}
              placeholder={like ? 'Napríklad: menej bicích, pokojnejší začiatok, dlhší záver' : 'Napríklad: po polovici sa pridajú husle, na konci stíchne'}
              onChange={(e) => set({ brief: e.target.value })}
            />
          </label>
        </>
      )}
      <details>
        <summary>
          Dĺžka a vrchol <small>{said.join(', ')}</small>
        </summary>
        <div className="fields">
          {!part && (
            <label className="field">
              <span>Dĺžka v sekundách</span>
              <input type="number" min={10} max={maker.longest} value={seconds} onChange={(e) => set({ seconds: Number(e.target.value) })} />
            </label>
          )}
          <label className="field">
            <span>Vrchol v sekunde</span>
            <input type="number" min={0} max={Math.max(0, seconds - 1)} value={peak} onChange={(e) => set({ peak: Number(e.target.value) })} />
          </label>
          <label className="field">
            <span>Názov</span>
            <input type="text" maxLength={50} value={choices.name} placeholder={film.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
        </div>
      </details>
      <label className="switch">
        <input type="checkbox" checked={choices.use} onChange={(e) => set({ use: e.target.checked })} />
        <span>
          {part ? `Hneď ju dať do úseku od ${secondText(part.from)} do ${secondText(part.to)}` : 'Hneď ju dať do filmu'}
          {!part && film.music && <small>Terajšia hudba ostane v zozname, vrátiš ju jedným klikom.</small>}
        </span>
      </label>
      <Button tone="ai" icon={<Music />} onClick={() => void make()} disabled={busy || !(seconds >= 10 && seconds <= maker.longest)}>
        Zložiť hudbu
      </Button>
    </div>
  );
}
