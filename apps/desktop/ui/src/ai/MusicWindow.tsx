import { useState } from 'react';
import { Music } from 'lucide-react';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, placed } from '../film/model.ts';
import type { Span } from '../film/model.ts';
import { madeHere } from '../film/sounds.ts';
import { secondText, troubleText, whoNames } from '../i18n/sk.ts';
import { Button, Pick } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';
import { composer, useCrew } from './crew.tsx';

const MOODS: { name: string; brief: string }[] = [
  { name: 'Pokojná', brief: 'Pokojná filmová hudba, klavír a jemné sláčiky, pomalý nástup, veľa priestoru' },
  { name: 'Veľkolepá', brief: 'Veľkolepá filmová hudba, orchester, rastúce napätie a silný vrchol s bubnami' },
  { name: 'Energická', brief: 'Energická elektronická hudba, výrazný rytmus, jasné doby na strih, svieža nálada' },
  { name: 'Cestovateľská', brief: 'Ľahká cestovateľská hudba, akustická gitara, tlieskanie, dobrá nálada' },
  { name: 'Dojemná', brief: 'Dojemná hudba, klavír a violončelo, nežná melódia, tichý koniec' },
];

export interface MusicOrder {
  /** A track to start from; the words then say what should be different. */
  like?: string;
  /** Only for this part of the music, in its milliseconds. */
  part?: Span;
}

const MAKERS = {
  gpt: { longest: 180, about: 'Bez spevu, najviac 3 minúty. Využíva limit tvojho predplatného ChatGPT.', takes: 'Trvá to asi dve minúty, zatiaľ' },
  eleven_labs: { longest: 600, about: 'Bez spevu, najviac 10 minút. Míňa kredity tvojho účtu ElevenLabs.', takes: 'Zatiaľ' },
};

/** Order a new track, as long as the film and with its high point. */
export function MusicWindow({ order, onClose }: { order: MusicOrder; onClose: () => void }) {
  const { engine, film, length, shot, say, useWhenMade, tracks } = useFilm();
  const { card } = useCrew();
  const who = composer(card) ?? 'gpt';
  const maker = MAKERS[who];
  const { part } = order;
  const inSeconds = (frames: number) => Math.round(milliseconds(frames, film.rate) / 1000);
  const partSeconds = part ? Math.ceil((part.to - part.from) / 1000) + 1 : inSeconds(length) + 2;
  const whole = Math.min(maker.longest, Math.max(10, partSeconds));
  const earlier = tracks.filter((t) => madeHere(t.file)).map((t) => t.file);
  const [like, setLike] = useState(order.like && madeHere(order.like) ? order.like : '');
  // The best shot of the film is where the music should be strongest.
  const hero = placed(film).find((p) => shot(p.clip.shot)?.role === 'hero');
  const [brief, setBrief] = useState('');
  const [seconds, setSeconds] = useState(length > 0 ? whole : 60);
  const [peak, setPeak] = useState(hero && !part ? inSeconds(hero.at) : Math.round(seconds * 0.6));
  const [name, setName] = useState('');
  const [use, setUse] = useState(true);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const job = await engine.music({ brief, seconds, peak: Math.min(peak, seconds - 1), like: like || null, name: name || film.name });
      if (use) useWhenMade(job, part ?? null);
      say({ text: `${whoNames[who]} skladá hudbu. ${maker.takes} môžeš strihať ďalej.` });
      onClose();
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
      setBusy(false);
    }
  };
  return (
    <Window title={`Nová hudba od ${whoNames[who]}`} about={maker.about} onClose={onClose}>
      {earlier.length > 0 && (
        <Pick
          label="Vychádzať z"
          value={like}
          options={[{ value: '', text: 'Úplne nová skladba' }, ...earlier.map((file) => ({ value: file, text: file.replace(/\.\w+$/, '') }))]}
          onChange={setLike}
        />
      )}
      <div className="moods">
        {MOODS.map((mood) => (
          <button key={mood.name} type="button" aria-pressed={brief === mood.brief} onClick={() => setBrief(mood.brief)}>
            {mood.name}
          </button>
        ))}
      </div>
      <label className="field">
        <span>{like ? 'Čo má byť iné' : 'Aká má byť'}</span>
        <textarea
          rows={3}
          maxLength={1500}
          value={brief}
          placeholder={
            like
              ? 'Napríklad: menej bicích, pokojnejší začiatok, dlhší záver'
              : 'Napríklad: pokojný klavír, po polovici sa pridajú sláčiky, na konci stíchne'
          }
          onChange={(e) => setBrief(e.target.value)}
        />
      </label>
      <div className="fields">
        <label className="field">
          <span>Dĺžka v sekundách</span>
          <input type="number" min={10} max={maker.longest} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
        </label>
        <label className="field">
          <span>Vrchol v sekunde</span>
          <input type="number" min={0} max={Math.max(0, seconds - 1)} value={peak} onChange={(e) => setPeak(Number(e.target.value))} />
        </label>
        <label className="field">
          <span>Názov</span>
          <input type="text" maxLength={50} value={name} placeholder={film.name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <label className="switch">
        <input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} />
        <span>
          {part ? `Hneď ju dať do úseku od ${secondText(part.from)} do ${secondText(part.to)}` : 'Hneď ju dať do filmu'}
          {!part && (film.music?.shape.parts.length ?? 0) > 0 && <small>Nahradí celú hudbu aj s jej úsekmi.</small>}
        </span>
      </label>
      <Button
        tone="ai"
        icon={<Music />}
        onClick={() => void make()}
        disabled={busy || !brief.trim() || !(seconds >= 10 && seconds <= maker.longest)}
      >
        Zložiť hudbu
      </Button>
    </Window>
  );
}
