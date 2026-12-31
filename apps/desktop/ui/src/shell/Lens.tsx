// The lens in the middle of the first screen. It shows a film without opening
// it: its footage plays there silently, cut after cut, and the ring around it
// is the film itself, one arc for every clip. A film opens with a flight into
// the lens, as the openings with a drone end.

import { useEffect, useRef, useState } from 'react';
import type { FilmCard, Moment } from '../film/engine.ts';

/** Milliseconds one clip is seen at most: this is a look, not the film. */
const LONGEST = 3600;
const SHORTEST = 700;
/** The iris opens this long; see `lens-iris` in the styles. */
const IRIS = 900;

/** The person does not mind movement. */
export const lively = () => window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
/** Milliseconds of the flight into a film; see `home-into` in the styles. */
export const FLIGHT = 900;

interface Shown {
  /** Which of the clips. */
  index: number;
  /** Grows with every new picture, so that the same clip can come again. */
  turn: number;
}

/** One clip in the lens. It covers the one before as soon as it has a picture. */
function Clip({ moment, hold, onReady, onEnd, onTrouble }: {
  moment: Moment;
  /** No other one comes now. */
  hold: boolean;
  onReady: () => void;
  onEnd: () => void;
  onTrouble: () => void;
}) {
  const [open, setOpen] = useState(false);
  const tell = useRef({ onReady, onEnd, onTrouble });
  tell.current = { onReady, onEnd, onTrouble };
  const long = Math.max(SHORTEST, Math.min(LONGEST, moment.length));
  useEffect(() => {
    if (open) tell.current.onReady();
  }, [open]);
  useEffect(() => {
    if (!open || hold) return;
    const timer = setTimeout(() => tell.current.onEnd(), long);
    return () => clearTimeout(timer);
  }, [open, hold, long]);
  return (
    <video
      className={open ? 'open' : ''}
      src={`${moment.url}#t=${(moment.from / 1000).toFixed(3)}`}
      muted
      autoPlay
      playsInline
      preload="auto"
      onLoadedMetadata={(e) => {
        // The browser takes only these speeds.
        e.currentTarget.playbackRate = Math.max(0.25, Math.min(4, moment.speed / 100));
      }}
      onPlaying={() => setOpen(true)}
      onError={() => tell.current.onTrouble()}
    />
  );
}

/** The footage of a film, over and over. */
function Footage({ moments, hold, onClip }: { moments: Moment[]; hold: boolean; onClip: (index: number) => void }) {
  const [now, setNow] = useState<Shown>({ index: 0, turn: 0 });
  /** It stays under the new one until that one has opened. */
  const [before, setBefore] = useState<Shown | null>(null);
  const [broken, setBroken] = useState<number[]>([]);
  const next = (without: number[]) => {
    const left = moments.map((_, i) => i).filter((i) => !without.includes(i));
    if (left.length === 0) return;
    const index = left.find((i) => i > now.index) ?? left[0]!;
    setBefore(now);
    setNow({ index, turn: now.turn + 1 });
  };
  if (broken.length === moments.length) return null;
  return [before, now].map(
    (shown) =>
      shown && (
        <Clip
          key={shown.turn}
          moment={moments[shown.index]!}
          hold={hold}
          onReady={() => {
            if (shown !== now) return;
            onClip(shown.index);
            setTimeout(() => setBefore((old) => (old && old.turn < shown.turn ? null : old)), IRIS);
          }}
          onEnd={() => shown === now && next(broken)}
          onTrouble={() => {
            if (shown !== now) return;
            const all = [...broken, shown.index];
            setBroken(all);
            next(all);
          }}
        />
      ),
  );
}

/** Between the arcs of two clips, in degrees. */
const GAP = 1.6;
const R = 97;
const point = (degrees: number) => {
  const a = ((degrees - 90) * Math.PI) / 180;
  return `${(100 + R * Math.cos(a)).toFixed(2)} ${(100 + R * Math.sin(a)).toFixed(2)}`;
};

/** The film as a ring, from the top around. */
function Ring({ moments, playing }: { moments: Moment[]; playing: number | null }) {
  const whole = moments.reduce((sum, m) => sum + m.length, 0);
  if (moments.length < 2 || whole === 0) return <circle className="ring" cx="100" cy="100" r={R} />;
  // Very short clips can still be told apart.
  const parts = moments.map((m) => Math.max(GAP * 1.6, (m.length / whole) * 360));
  const scale = 360 / parts.reduce((sum, p) => sum + p, 0);
  let from = 0;
  return parts.map((part, i) => {
    const start = from + GAP / 2;
    from += part * scale;
    const end = from - GAP / 2;
    return (
      <path key={i} className={i === playing ? 'ring now' : 'ring'} d={`M ${point(start)} A ${R} ${R} 0 ${end - start > 180 ? 1 : 0} 1 ${point(end)}`} />
    );
  });
}

/** The marks around the ring, like on the ring of a lens. */
const TICKS = Array.from({ length: 72 }, (_, i) => i * 5);

export function Lens({ film, over, flying }: {
  /** Null for a new film: a drone waits over its landing place. */
  film: FilmCard | null;
  /** Files are held over the window. */
  over: boolean;
  /** Into the film that is being opened. */
  flying: boolean;
}) {
  const [playing, setPlaying] = useState<number | null>(null);
  const [lost, setLost] = useState(false);
  const moments = film?.moments ?? [];
  return (
    <div className={`lens ${over ? 'over' : ''} ${flying ? 'flying' : ''}`} aria-hidden="true">
      <div className="lens-glass">
        {film ? (
          <>
            {film.picture && !lost && <img src={film.picture} alt="" onError={() => setLost(true)} />}
            {moments.length > 0 && lively() && <Footage moments={moments} hold={flying} onClip={setPlaying} />}
          </>
        ) : (
          <video className="open pad" src="home/dron.mp4" poster="home/dron.jpg" muted loop playsInline autoPlay={lively()} />
        )}
      </div>
      <svg viewBox="-8 -8 216 216">
        {TICKS.map((at) => (
          <line key={at} x1="100" x2="100" y1={at % 30 === 0 ? -7 : -4.5} y2="-2" transform={`rotate(${at} 100 100)`} />
        ))}
        <Ring moments={moments} playing={playing} />
      </svg>
    </div>
  );
}
