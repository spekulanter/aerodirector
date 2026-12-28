import { useState } from 'react';
import { Check, Pause, Play, Plus } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { addTitle, changeTitle } from '../film/edit.ts';
import type { TitleStyle, Track } from '../film/model.ts';
import { ShotList } from '../quick/ShotList.tsx';
import { IconButton, Segment, Slider } from '../ui/parts.tsx';
import { t, titleStyles } from '../i18n/sk.ts';

function TrackRow({
  track,
  used,
  heard,
  onHear,
  onUse,
}: {
  track: Track;
  used: boolean;
  heard: boolean;
  onHear: () => void;
  onUse: () => void;
}) {
  const wave = track.wave.filter((_, i) => i % 6 === 0);
  const minutes = Math.floor(track.milliseconds / 60_000);
  const rest = String(Math.floor(track.milliseconds / 1000) % 60).padStart(2, '0');
  return (
    <li className={used ? 'used' : ''}>
      <IconButton name={heard ? 'Zastaviť ukážku' : 'Vypočuť ukážku'} onClick={onHear}>
        {heard ? <Pause /> : <Play />}
      </IconButton>
      <div>
        <strong title={track.file}>{track.file.replace(/\.\w+$/, '')}</strong>
        <svg viewBox={`0 0 ${wave.length} 20`} preserveAspectRatio="none" aria-hidden="true">
          {wave.map((v, i) => (
            <rect key={i} x={i + 0.15} width={0.7} y={10 - v / 10.5} height={Math.max(0.6, v / 5.25)} />
          ))}
        </svg>
        <span>
          {minutes}:{rest}
          {track.bpm > 0 && `, ${Math.round(track.bpm)} úderov/min`}
        </span>
      </div>
      <IconButton name={used ? 'Je vo filme' : 'Použiť vo filme'} active={used} onClick={onUse}>
        {used ? <Check /> : <Plus />}
      </IconButton>
    </li>
  );
}

function MusicTab() {
  const { tracks, film, apply } = useFilm();
  const [heard, setHeard] = useState<HTMLAudioElement | null>(null);
  const hear = (track: Track) => {
    heard?.pause();
    if (!track.url || heard?.dataset['file'] === track.file) {
      setHeard(null);
      return;
    }
    const audio = new Audio(track.url);
    audio.dataset['file'] = track.file;
    audio.currentTime = Math.max(0, track.peak / 1000 - 6);
    void audio.play().catch(() => undefined);
    setHeard(audio);
  };
  return (
    <div className="library-body">
      <ul className="tracks">
        {tracks.map((track) => (
          <TrackRow
            key={track.file}
            track={track}
            used={film.music?.file === track.file}
            heard={heard?.dataset['file'] === track.file}
            onHear={() => hear(track)}
            onUse={() =>
              apply('Hudba', (f) => ({
                ...f,
                music: f.music?.file === track.file ? null : { file: track.file, start: track.beats[track.firstBar] ?? 0, volume: 0 },
              }))
            }
          />
        ))}
      </ul>
      {film.music && (
        <Slider
          label="Hlasitosť hudby"
          min={-40}
          max={6}
          unit=" dB"
          value={film.music.volume}
          onChange={(volume) =>
            apply('Hlasitosť hudby', (f) => (f.music ? { ...f, music: { ...f.music, volume } } : f), { join: true })
          }
        />
      )}
    </div>
  );
}

function TitleTab() {
  const { apply, clock, select, film } = useFilm();
  const add = (style: TitleStyle) =>
    apply('Pridať titulok', (f) => {
      const made = addTitle(f, clock.frame);
      select(made.id);
      return changeTitle(made.film, made.id, { style });
    });
  return (
    <div className="library-body">
      <p className="hint">Titulok sa vloží tam, kde stojí prehrávač.</p>
      <div className="title-cards">
        {(Object.keys(titleStyles) as TitleStyle[]).map((style) => (
          <button key={style} type="button" className={`face ${style}`} disabled={film.clips.length === 0} onClick={() => add(style)}>
            <b>Leto pri vode</b>
            <span>{titleStyles[style]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Library() {
  const [tab, setTab] = useState<'shots' | 'music' | 'titles'>('shots');
  return (
    <aside className="library" aria-label={t.library}>
      <Segment
        label={t.library}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'shots', text: t.shots },
          { value: 'music', text: t.music },
          { value: 'titles', text: t.titles },
        ]}
      />
      {tab === 'shots' && <ShotList />}
      {tab === 'music' && <MusicTab />}
      {tab === 'titles' && <TitleTab />}
    </aside>
  );
}

