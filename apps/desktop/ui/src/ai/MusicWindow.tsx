import { useState } from 'react';
import { Music } from 'lucide-react';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, placed } from '../film/model.ts';
import { troubleText } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';

const MOODS: { name: string; brief: string }[] = [
  { name: 'Pokojná', brief: 'Pokojná filmová hudba, klavír a jemné sláčiky, pomalý nástup, veľa priestoru' },
  { name: 'Veľkolepá', brief: 'Veľkolepá filmová hudba, orchester, rastúce napätie a silný vrchol s bubnami' },
  { name: 'Energická', brief: 'Energická elektronická hudba, výrazný rytmus, jasné doby na strih, svieža nálada' },
  { name: 'Cestovateľská', brief: 'Ľahká cestovateľská hudba, akustická gitara, tlieskanie, dobrá nálada' },
  { name: 'Dojemná', brief: 'Dojemná hudba, klavír a violončelo, nežná melódia, tichý koniec' },
];

/** Order a new track from GPT, as long as the film and with its high point. */
export function MusicWindow({ onClose }: { onClose: () => void }) {
  const { engine, film, length, shot, say, useWhenMade } = useFilm();
  const inSeconds = (frames: number) => Math.round(milliseconds(frames, film.rate) / 1000);
  const whole = Math.min(180, Math.max(10, inSeconds(length) + 2));
  // The best shot of the film is where the music should be strongest.
  const hero = placed(film).find((p) => shot(p.clip.shot)?.role === 'hero');
  const [brief, setBrief] = useState('');
  const [seconds, setSeconds] = useState(length > 0 ? whole : 60);
  const [peak, setPeak] = useState(hero ? inSeconds(hero.at) : Math.round(seconds * 0.6));
  const [name, setName] = useState('');
  const [use, setUse] = useState(true);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const job = await engine.music({ brief, seconds, peak: Math.min(peak, seconds - 1), name: name || film.name });
      if (use) useWhenMade(job);
      say({ text: 'GPT skladá hudbu. Trvá to asi dve minúty, zatiaľ môžeš strihať ďalej.' });
      onClose();
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
      setBusy(false);
    }
  };
  return (
    <Window title="Nová hudba od GPT" about="Bez spevu, najviac 3 minúty. Využíva limit tvojho predplatného ChatGPT." onClose={onClose}>
      <div className="moods">
        {MOODS.map((mood) => (
          <button key={mood.name} type="button" aria-pressed={brief === mood.brief} onClick={() => setBrief(mood.brief)}>
            {mood.name}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Aká má byť</span>
        <textarea
          rows={3}
          maxLength={1500}
          value={brief}
          placeholder="Napríklad: pokojný klavír, po polovici sa pridajú sláčiky"
          onChange={(e) => setBrief(e.target.value)}
        />
      </label>
      <div className="fields">
        <label className="field">
          <span>Dĺžka v sekundách</span>
          <input type="number" min={10} max={180} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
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
        <span>Hneď ju dať do filmu</span>
      </label>
      <Button
        tone="ai"
        icon={<Music />}
        onClick={() => void make()}
        disabled={busy || !brief.trim() || !(seconds >= 10 && seconds <= 180)}
      >
        Zložiť hudbu
      </Button>
    </Window>
  );
}
