import type { ReactNode } from 'react';
import { Check, Pause, Play } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Thing } from '../film/trial.ts';
import { usePlaying } from '../player/clock.ts';
import type { Clock } from '../player/clock.ts';
import { useThing } from '../ui/drag.tsx';

const Sign = ({ clock }: { clock: Clock }) => (usePlaying(clock) ? <Pause /> : <Play />);

/** Whether this very thing is heard right now. */
export function PlayingSign({ thing }: { thing: Thing }) {
  const { trial } = useFilm();
  return trial?.thing.key === thing.key ? <Sign clock={trial.clock} /> : <Play />;
}

/** One file of the library: a click plays it, a drag puts it into the film. */
export function AudioRow({
  thing,
  file,
  about,
  wave,
  used,
  actions,
}: {
  thing: Thing;
  file: string;
  about: string;
  wave: number[];
  used: boolean;
  actions?: ReactNode;
}) {
  const handle = useThing();
  const step = Math.max(1, Math.round(wave.length / 80));
  const bars = wave.filter((_, i) => i % step === 0);
  return (
    <li className={used ? 'used' : ''}>
      <button type="button" className="track" aria-label={thing.name} title={file} {...handle(thing)}>
        <PlayingSign thing={thing} />
        <span>
          <strong>{thing.name}</strong>
          <svg viewBox={`0 0 ${Math.max(1, bars.length)} 20`} preserveAspectRatio="none" aria-hidden="true">
            {bars.map((v, i) => (
              <rect key={i} x={i + 0.15} width={0.7} y={10 - v / 10.5} height={Math.max(0.6, v / 5.25)} />
            ))}
          </svg>
          <small>{about}</small>
        </span>
        {used && !actions && <Check aria-label="Je vo filme" />}
      </button>
      {actions && <div className="track-actions">{actions}</div>}
    </li>
  );
}

/** A group that is not about this film and opens with a click. */
export function Others({ count, children }: { count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <details className="others">
      <summary>
        Z iných filmov <small>{count}</small>
      </summary>
      {children}
    </details>
  );
}
