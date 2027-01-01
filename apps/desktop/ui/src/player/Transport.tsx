import { useState } from 'react';
import type { ReactNode } from 'react';
import { Camera, Pause, Play, ScanEye, SkipBack, SkipForward } from 'lucide-react';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { placed } from '../film/model.ts';
import { IconButton, Segment } from '../ui/parts.tsx';
import { t, troubleText } from '../i18n/sk.ts';
import { clockText, SPEEDS, useFrame, usePlaying, useSpeed } from './clock.ts';
import type { Clock, Speed } from './clock.ts';

/** Saves the picture under the playhead in full quality, beside the exports. */
function SavePicture() {
  const { engine, desk, clock, length, say } = useFilm();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    clock.pause();
    const frame = Math.min(Math.floor(clock.frame), length - 1);
    setBusy(true);
    say({ text: 'Ukladám obrázok v plnej kvalite. Potrvá to pár sekúnd.' });
    try {
      await desk.flush();
      const path = await engine.savePicture(frame);
      const show = () => void engine.reveal(path).catch(() => say({ text: troubleText('reveal_failed'), tone: 'warn' }));
      say({ text: 'Obrázok je uložený v plnej kvalite.', action: { text: 'Ukázať v priečinku', run: show } });
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
    }
    setBusy(false);
  };
  return (
    <IconButton name={busy ? 'Ukladám obrázok…' : 'Uložiť tento obrázok z filmu'} disabled={busy} onClick={() => void save()}>
      <Camera />
    </IconButton>
  );
}

/** Looking through the film faster; the film itself stays as it is. */
function SpeedPick({ clock }: { clock: Clock }) {
  const speed = useSpeed(clock);
  return (
    <div className="speeds" data-help="speeds" title="Rýchlosť prehrávania: L zrýchli, J spomalí, K zastaví. Od 4× bez zvuku. Hotový film sa tým nezmení.">
      <Segment
        label="Rýchlosť prehrávania"
        value={String(speed)}
        options={SPEEDS.map((s) => ({ value: String(s), text: `${s}×` }))}
        onChange={(value) => clock.setSpeed(Number(value) as Speed)}
      />
      {/* Where there is less room. */}
      <select aria-label="Rýchlosť prehrávania" value={speed} onChange={(e) => clock.setSpeed(Number(e.target.value) as Speed)}>
        {SPEEDS.map((s) => (
          <option key={s} value={s}>{`${s}×`}</option>
        ))}
      </select>
    </div>
  );
}

export function Transport({ onExact, children }: { onExact: (() => void) | null; children?: ReactNode }) {
  const { clock, film, length } = useFilm();
  const frame = useFrame(clock);
  const playing = usePlaying(clock);
  const cuts = placed(film).map((p) => p.at);
  return (
    <div className="transport">
      <div className="transport-start">
        <span className="time">
          {clockText(frame, film.rate, true)}
          <i>{clockText(length, film.rate)}</i>
        </span>
        <SpeedPick clock={clock} />
      </div>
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
        {onExact && <SavePicture />}
        {onExact && (
          <IconButton name="Presný náhľad, ako po exporte" onClick={onExact}>
            <ScanEye />
          </IconButton>
        )}
      </div>
    </div>
  );
}
