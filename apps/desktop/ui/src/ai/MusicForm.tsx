// What a new track should be like. Nothing has to be chosen or written: the
// length and the high point come from the film, the rest is left to the maker.

import { useEffect, useState } from 'react';
import { Music } from 'lucide-react';
import type { MusicBand, MusicCourse, MusicInstrument, MusicMood, MusicTempo, MusicWish } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan } from '../film/model.ts';
import type { Span } from '../film/model.ts';
import { madeHere } from '../film/sounds.ts';
import { leastHeard, playingIn, shelvesOf, trackName } from '../film/tracks.ts';
import { secondText, troubleText, whoNames } from '../i18n/sk.ts';
import { Button, Pick, Segment } from '../ui/parts.tsx';
import { clockText } from '../player/clock.ts';
import { composer, useCrew } from './crew.tsx';

export interface MusicOrder {
  /** A track to start from; the rest then says what should be different. */
  like?: string;
  /** Only for this part of the music, in its milliseconds. */
  part?: Span;
  /** The same music in the length that the film has now. */
  fit?: boolean;
}

const SAME = 'The same melody, instruments, tempo and mood. Only the length and the place of the high point are new, so that it fits the film as it is now.';

const MAKERS = {
  gpt: { longest: 180, about: 'Skladá ako skladateľ: vymyslí vlastnú melódiu, nástroje aj stavbu. Najviac 3 minúty, bez spevu. Využíva limit tvojho predplatného ChatGPT.', takes: 'Trvá to asi dve minúty, zatiaľ môžeš strihať ďalej.' },
  eleven_labs: { longest: 600, about: 'Najviac 10 minút, bez spevu. Míňa kredity tvojho účtu ElevenLabs.', takes: 'Zatiaľ môžeš strihať ďalej.' },
  app: { longest: 290, about: 'Appka skladá hneď a zadarmo, zakaždým niečo iné. Nástroje sú počítačové.', takes: 'O chvíľu je hotová.' },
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
/** What the app itself can play. */
const BANDS: { value: MusicBand; text: string; about: string; moods: MusicMood[] }[] = [
  { value: 'orchestra', text: 'Orchester', about: 'Sláčiky, plechy, flauta, zbor a veľké bubny.', moods: ['grand', 'tender', 'tense', 'mysterious'] },
  { value: 'guitar', text: 'Gitary na cestu', about: 'Hrané a brnkané gitary, ľahké bicie a tlieskanie.', moods: ['joyful', 'tender', 'calm'] },
  { value: 'house', text: 'House', about: 'Moderná elektronika s rovným kopákom a hlbokým basom.', moods: ['joyful', 'tense'] },
  { value: 'piano', text: 'Klavír a sláčiky', about: 'Klavírna melódia, ku ktorej sa pridajú husle a čelo.', moods: ['tender', 'calm', 'mysterious'] },
  { value: 'drums', text: 'Veľké bubny', about: 'Dobrodružné bubny, hnacie sláčiky a plechy.', moods: ['grand', 'tense', 'joyful'] },
  { value: 'chill', text: 'Chillout', about: 'Elektrický klavír, mäkký bas a uvoľnené bicie.', moods: ['calm', 'tender', 'joyful'] },
  { value: 'folk', text: 'Flauta a harfa', about: 'Ľudový nádych pre hory, hrady a dediny.', moods: ['calm', 'tender', 'joyful'] },
  { value: 'synthwave', text: 'Synthwave', about: 'Syntetizátory a bicie osemdesiatych rokov, nočné mesto.', moods: ['tense', 'grand', 'mysterious'] },
  { value: 'ambient', text: 'Vzdušná', about: 'Dlhé plochy bez rytmu, ako let nad oblakmi.', moods: ['calm', 'mysterious'] },
];
const ANY = 'any';
const ANY_KIND = 'Podľa filmu';
const ANY_ABOUT = 'Druh hudby vyberie skladateľ podľa záberov a zakaždým iný.';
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
  { value: 'orchestra', text: 'Celý orchester' },
  { value: 'piano', text: 'Klavír' },
  { value: 'strings', text: 'Sláčiky' },
  { value: 'violin', text: 'Husle' },
  { value: 'cello', text: 'Čelo' },
  { value: 'guitar', text: 'Gitara' },
  { value: 'electric_guitar', text: 'Elektrická gitara' },
  { value: 'harp', text: 'Harfa' },
  { value: 'flute', text: 'Flauta' },
  { value: 'brass', text: 'Plechy' },
  { value: 'choir', text: 'Zbor' },
  { value: 'synths', text: 'Syntetizátor' },
  { value: 'electric_piano', text: 'Elektrický klavír' },
  { value: 'bass', text: 'Hlboký bas' },
  { value: 'marimba', text: 'Marimba a zvončeky' },
  { value: 'drums', text: 'Bicie' },
  { value: 'epic_drums', text: 'Veľké bubny' },
  { value: 'no_drums', text: 'Bez bicích' },
];
const DRUMS: MusicInstrument[] = ['drums', 'epic_drums'];
/** With or without drums, not both. */
const against = (one: MusicInstrument): MusicInstrument[] => (one === 'no_drums' ? DRUMS : DRUMS.includes(one) ? ['no_drums'] : []);

/** Nothing chosen. */
export const PLAIN_WISH: Omit<MusicWish, 'seconds' | 'name'> = {
  genre: null, band: null, mood: null, tempo: null, course: null, instruments: [], brief: '', peak: null, follow_ms: null, like: null, draw: null, turn: 0, of: 1, by_app: false,
};
/** A number for the maker to draw lots with. */
export const anyNumber = () => Math.floor(Math.random() * 2 ** 31);
const COUNTS = ['1', '2', '3'] as const;
type Choices = Pick<MusicWish, 'genre' | 'band' | 'mood' | 'tempo' | 'course' | 'instruments' | 'brief'> & {
  /** Its maker gets to know what the film shows. */
  follow: boolean;
  /** How many different tracks to have made at once. */
  count: (typeof COUNTS)[number];
  /** Null while it follows the film. */
  seconds: number | null;
  peak: number | null;
  name: string;
  use: boolean;
  byApp: boolean;
};
const FRESH: Choices = { ...PLAIN_WISH, follow: true, count: '1', seconds: null, name: '', use: true, byApp: false };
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
  const { engine, film, video, desk, say, useWhenMade, tracks, genres, hero } = useFilm();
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
  const high = hero !== undefined && !part ? Math.round(hero / 1000) : Math.round(seconds * 0.6);
  const peak = Math.min(Math.max(0, seconds - 1), choices.peak ?? high);
  const genre = like || byApp ? undefined : genres.find((g) => g.id === choices.genre);
  const band = byApp ? BANDS.find((b) => b.value === choices.band) : undefined;
  /** There is a film the music can follow. */
  const follows = !like && length > 0;
  const count = own ? 1 : Number(choices.count);
  const mood = MOODS.find((m) => m.value === choices.mood);
  const earlier = tracks.filter((t) => madeHere(t.file) && (t.origin !== 'other_film' || t.file === like));
  const said = [length > 0 && !part && choices.seconds === null ? `dlhá ako film (${clockText(length, film.rate)})` : `${seconds} s`, `najsilnejšia v ${peak}. sekunde`];

  const from = Math.round(milliseconds(span.from, film.rate)) + (part?.from ?? 0);
  /** Bands the app should play in, each another one that suits what the film
   * shows and that it has not had yet, when nobody said who or what should play. */
  const bands = async (): Promise<(typeof band)[]> => {
    if (band || own || choices.instruments.length) return Array.from({ length: count }, () => band);
    const heard = shelvesOf(tracks, playingIn(film.music)).made.map((t) => t.file);
    const fits = follows ? await engine.bandsFor(from, seconds) : [];
    const able = BANDS.filter((b) => !choices.mood || b.moods.includes(choices.mood));
    const best = able.filter((b) => fits.includes(b.value));
    const suits = best.length > 0 ? best : able;
    return Array.from({ length: count }, () => {
      const next = leastHeard(suits, heard, id);
      if (next) heard.push(next.text);
      return next;
    });
  };
  /** Nobody said what it should sound like: its maker chooses by the film. */
  const open = !byApp && !own && !genre && choices.instruments.length === 0 && !choices.brief.trim();

  const make = async () => {
    setBusy(true);
    const draw = own ? null : anyNumber();
    const send = (turn: number, plays: typeof band) =>
      engine.music({
        genre: genre?.id ?? null,
        band: plays?.value ?? null,
        mood: choices.mood,
        tempo: choices.tempo,
        course: choices.course,
        instruments: choices.instruments,
        brief: byApp ? '' : order.fit && !choices.brief.trim() ? SAME : choices.brief,
        seconds,
        // Music that is the same all the time has no high point.
        peak: choices.course === 'even' ? null : peak,
        follow_ms: follows && (byApp || choices.follow) ? from : null,
        like: byApp ? null : like || null,
        // An open one is called after what it becomes.
        name: choices.name.trim() || (open ? '' : [film.name, genre?.name ?? plays?.text ?? mood?.text].filter(Boolean).join(' ')),
        draw,
        turn,
        of: count,
        by_app: byApp,
      });
    let ordered = 0;
    try {
      for (const plays of byApp ? await bands() : Array.from({ length: count }, () => undefined)) {
        const job = await send(ordered, plays);
        // The others wait in the list to be compared.
        if (choices.use && ordered === 0) useWhenMade(job, part ?? null);
        ordered += 1;
      }
      say({ text: `${nameOf(who)} skladá ${count === 1 ? 'hudbu' : `${count} rôzne skladby`}. ${maker.takes}` });
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
    }
    if (ordered > 0) onOrdered();
    setBusy(false);
  };
  const toggle = (value: MusicInstrument) =>
    set({
      instruments: choices.instruments.includes(value)
        ? choices.instruments.filter((i) => i !== value)
        : [...choices.instruments.filter((i) => !against(value).includes(i)), value],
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
        {byApp && (hired ? ` Ako skutočná nahrávka znie ${nameOf(hired)}.` : ' Ako skutočná nahrávka znie hudba od GPT alebo ElevenLabs, pripojíš ich v nastaveniach.')}
      </p>
      {wide && hired && earlier.length > 0 && !order.fit && (
        <Pick
          label="Vychádzať z"
          value={like}
          options={[{ value: '', text: 'Úplne nová skladba' }, ...earlier.map(({ file }) => ({ value: file, text: trackName(file) }))]}
          onChange={setLike}
        />
      )}
      {!like && !byApp && wide && (
        <div className="genres" role="radiogroup" aria-label="Žáner">
          <button type="button" role="radio" aria-checked={!genre} onClick={() => set({ genre: null })}>
            <strong>{ANY_KIND}</strong>
            <span>{ANY_ABOUT}</span>
          </button>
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
            options={[{ value: '', text: ANY_KIND }, ...genres.map((g) => ({ value: g.id, text: g.name }))]}
            onChange={(value) => set({ genre: value || null })}
          />
          <p className="hint">{genre?.about ?? ANY_ABOUT}</p>
        </>
      )}
      {byApp && wide && (
        <div className="genres" role="radiogroup" aria-label="Druh hudby">
          {BANDS.map((b) => (
            <button key={b.value} type="button" role="radio" aria-checked={band === b} onClick={() => set({ band: band === b ? null : b.value })}>
              <strong>{b.text}</strong>
              <span>{b.about}</span>
            </button>
          ))}
        </div>
      )}
      {byApp && !wide && (
        <>
          <Pick
            label="Druh hudby"
            value={band?.value ?? ''}
            options={[{ value: '', text: 'Zakaždým iný' }, ...BANDS.map(({ value, text }) => ({ value, text }))]}
            onChange={(value) => set({ band: BANDS.find((b) => b.value === value)?.value ?? null })}
          />
          {band && <p className="hint">{band.about}</p>}
        </>
      )}
      {!order.fit && (
        <>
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
          <Chips label="Nástroje, koľko chceš" options={INSTRUMENTS} chosen={choices.instruments} onToggle={toggle} />
          <Pick label="Priebeh" value={choices.course ?? ANY} options={COURSES} onChange={(value) => set({ course: value === ANY ? null : value })} />
        </>
      )}
      {!byApp && (
        <label className="field">
          <span>{order.fit ? 'Čo má byť ešte iné (nemusíš)' : like ? 'Čo má byť iné' : 'Vlastnými slovami, čokoľvek (nemusíš)'}</span>
          <textarea
            rows={2}
            maxLength={1200}
            value={choices.brief}
            placeholder={like ? 'Napríklad: menej bicích, pokojnejší začiatok, dlhší záver' : 'Napríklad: orchester s elektronickým basom, po polovici sa pridajú husle, na konci stíchne'}
            onChange={(e) => set({ brief: e.target.value })}
          />
        </label>
      )}
      {follows && byApp && <p className="hint">Tempo, zmeny aj vrchol prispôsobí strihom vo filme.</p>}
      {follows && !byApp && (
        <label className="switch">
          <input type="checkbox" checked={choices.follow} onChange={(e) => set({ follow: e.target.checked })} />
          <span>
            Skladať podľa záberov vo filme
            <small>
              {who === 'gpt'
                ? 'GPT uvidí malé obrázky záberov, ich časy a krátky opis, čo na nich je. Celé videá ani názvy súborov neodídu.'
                : `${nameOf(who)} dostane časy záberov a krátky opis, čo na nich je. Obrázky ani názvy súborov neodídu.`}
            </small>
          </span>
        </label>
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
      {!own && !like && (
        <div className="field">
          <span>Koľko skladieb naraz</span>
          <Segment label="Koľko skladieb naraz" value={choices.count} options={COUNTS.map((value) => ({ value, text: value }))} onChange={(value) => set({ count: value })} />
          {count > 1 && <p className="hint">Každá bude iná, porovnáš si ich v zozname.{who === 'gpt' ? ' Limit sa minie za každú.' : who === 'eleven_labs' ? ' Kredity sa minú za každú.' : ''}</p>}
        </div>
      )}
      <label className="switch">
        <input type="checkbox" checked={choices.use} onChange={(e) => set({ use: e.target.checked })} />
        <span>
          {part ? `Hneď ju dať do úseku od ${secondText(part.from)} do ${secondText(part.to)}` : count > 1 ? 'Prvú hneď dať do filmu' : 'Hneď ju dať do filmu'}
          {!part && film.music && <small>Terajšia hudba ostane v zozname, vrátiš ju jedným klikom.</small>}
        </span>
      </label>
      <Button tone="ai" icon={<Music />} onClick={() => void make()} disabled={busy || !(seconds >= 10 && seconds <= maker.longest)}>
        {count > 1 ? `Zložiť ${count} skladby` : 'Zložiť hudbu'}
      </Button>
    </div>
  );
}
