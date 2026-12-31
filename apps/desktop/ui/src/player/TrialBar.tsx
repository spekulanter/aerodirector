// While something of the library is shown in the player: its name, how far it
// is, and the ways back to the film.

import { Pause, Play, Plus, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { canLand, landingHere } from '../film/trial.ts';
import type { Trial } from '../film/trial.ts';
import { t } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';
import { clockText, useFrame, usePlaying } from './clock.ts';

/** Bars of a sound over the whole width of the picture. */
const BARS = 120;

function Heard({ trial: { thing, clock, from, to }, wave }: { trial: Trial; wave: number[] }) {
  const frame = useFrame(clock);
  const done = (frame - from) / Math.max(1, to - from - 1);
  const count = Math.min(BARS, wave.length);
  return (
    <div className="trial-sound">
      <strong>{thing.name}</strong>
      <div aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <i key={i} className={i / count <= done ? 'done' : ''} style={{ height: `${Math.max(3, wave[Math.floor((i / count) * wave.length)]!)}%` }} />
        ))}
      </div>
    </div>
  );
}

/** Over the picture: this is not the film. */
export function Trying({ trial }: { trial: Trial }) {
  return (
    <>
      {trial.wave && <Heard trial={trial} wave={trial.wave} />}
      <p className="trial-tag" role="status">
        Ukážka{!trial.wave && <b>{trial.thing.name}</b>}
      </p>
    </>
  );
}

/** In place of the controls of the film. */
export function TrialBar({ trial }: { trial: Trial }) {
  const { film, video, clock: ofFilm, tryOut } = useFilm();
  const { thing, clock, from, to } = trial;
  const { rate } = trial.film;
  const frame = useFrame(clock);
  const playing = usePlaying(clock);
  const landing = landingHere(film, video, ofFilm.frame);
  const put = () => {
    void tryOut(null);
    thing.put(landing);
  };
  return (
    <div className="transport trial" role="group" aria-label={`Ukážka: ${thing.name}`}>
      <span className="time">
        {clockText(frame - from, rate, true)}
        <i>{clockText(to - from, rate)}</i>
      </span>
      <button type="button" className="play" onClick={() => clock.toggle()} aria-label={playing ? t.pause : t.play} title={`${playing ? t.pause : t.play} (medzerník)`}>
        {playing ? <Pause /> : <Play />}
      </button>
      <input
        type="range"
        min={from}
        max={Math.max(from + 1, to - 1)}
        value={frame}
        aria-label="Miesto v ukážke"
        aria-valuetext={clockText(frame - from, rate, true)}
        onChange={(e) => {
          clock.pause();
          clock.seek(Number(e.target.value));
        }}
      />
      <Button icon={<Plus />} disabled={!canLand(film, thing, landing)} onClick={put}>
        Vložiť do filmu
      </Button>
      <Button tone="quiet" icon={<X />} onClick={() => void tryOut(null)}>
        Späť na film
      </Button>
    </div>
  );
}
