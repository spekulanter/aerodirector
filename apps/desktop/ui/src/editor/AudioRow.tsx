import { useEffect, useState } from 'react';
import { Check, Pause, Play, Plus } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { IconButton } from '../ui/parts.tsx';

export interface Hearing {
  file: string | null;
  /** Hear a file from a second on; the same one again stops it. */
  hear: (file: string, url: string | null, from: number) => void;
}

/** Listening to files of the library, one at a time. */
export function useHearing(): Hearing {
  const { clock } = useFilm();
  const [heard, setHeard] = useState<{ file: string; audio: HTMLAudioElement } | null>(null);
  useEffect(() => () => heard?.audio.pause(), [heard]);
  return {
    file: heard?.file ?? null,
    hear: (file, url, from) => {
      if (!url || heard?.file === file) {
        setHeard(null);
        return;
      }
      clock.pause();
      const audio = new Audio(url);
      audio.currentTime = Math.max(0, from);
      audio.addEventListener('ended', () => setHeard((now) => (now?.audio === audio ? null : now)));
      void audio.play().catch(() => undefined);
      setHeard({ file, audio });
    },
  };
}

/** One file of the library: hear it, see how loud it is, use it. */
export function AudioRow({
  name,
  file,
  about,
  wave,
  used,
  use,
  heard,
  onHear,
  onUse,
}: {
  name: string;
  file: string;
  about: string;
  wave: number[];
  used: boolean;
  /** What the button does, for this file. */
  use: string;
  heard: boolean;
  onHear: () => void;
  onUse: () => void;
}) {
  const step = Math.max(1, Math.round(wave.length / 80));
  const bars = wave.filter((_, i) => i % step === 0);
  return (
    <li className={used ? 'used' : ''}>
      <IconButton name={heard ? 'Zastaviť ukážku' : 'Vypočuť ukážku'} onClick={onHear}>
        {heard ? <Pause /> : <Play />}
      </IconButton>
      <div>
        <strong title={file}>{name}</strong>
        <svg viewBox={`0 0 ${Math.max(1, bars.length)} 20`} preserveAspectRatio="none" aria-hidden="true">
          {bars.map((v, i) => (
            <rect key={i} x={i + 0.15} width={0.7} y={10 - v / 10.5} height={Math.max(0.6, v / 5.25)} />
          ))}
        </svg>
        <span>{about}</span>
      </div>
      <IconButton name={use} active={used} onClick={onUse}>
        {used ? <Check /> : <Plus />}
      </IconButton>
    </li>
  );
}
