import type { ReactNode } from 'react';
import { Pause, Play, ScanEye, SkipBack, SkipForward } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { placed } from '../film/model.ts';
import { IconButton } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';
import { clockText, useFrame, usePlaying } from './clock.ts';

export function Transport({ onExact, children }: { onExact: (() => void) | null; children?: ReactNode }) {
  const { clock, film, length } = useFilm();
  const frame = useFrame(clock);
  const playing = usePlaying(clock);
  const cuts = placed(film).map((p) => p.at);
  return (
    <div className="transport">
      <span className="time">
        {clockText(frame, film.rate, true)}
        <i>{clockText(length, film.rate)}</i>
      </span>
      <div className="transport-keys">
        <IconButton
          name="Predchádzajúci strih"
          onClick={() => clock.seek(cuts.findLast((c) => c < frame - 5) ?? 0)}
        >
          <SkipBack />
        </IconButton>
        <button
          type="button"
          className="play"
          onClick={() => clock.toggle()}
          aria-label={playing ? t.pause : t.play}
          title={`${playing ? t.pause : t.play} (medzerník)`}
          disabled={length === 0}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <IconButton
          name="Ďalší strih"
          onClick={() => clock.seek(cuts.find((c) => c > frame) ?? length - 1)}
        >
          <SkipForward />
        </IconButton>
      </div>
      <div className="transport-end">
        {children}
        {onExact && (
          <IconButton name="Presný náhľad, ako po exporte" onClick={onExact}>
            <ScanEye />
          </IconButton>
        )}
      </div>
    </div>
  );
}
