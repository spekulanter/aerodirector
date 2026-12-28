import { useEffect, useState } from 'react';
import { Check, FileMusic, Pause, Play, Plus, Sparkles } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { useCrew } from '../ai/crew.tsx';
import { addTitle, changeTitle, latestStart, startIn } from '../film/edit.ts';
import { milliseconds, musicSpan } from '../film/model.ts';
import type { TitleAnimation, TitleStyle, Track } from '../film/model.ts';
import { Animations } from './Animations.tsx';
import { EffectsTab } from './Effects.tsx';
import { IntrosTab } from './Intros.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import { Button, IconButton, Segment, Slider } from '../ui/parts.tsx';
import { t, titleStyles, troubleText } from '../i18n/sk.ts';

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

function MusicTab({ onMusic }: { onMusic: () => void }) {
  const { engine, tracks, film, video, apply, clock, refreshShelf, shelfReady, say } = useFilm();
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const playing = tracks.find((track) => track.file === film.music?.file);
  const { card } = useCrew();
  const [heard, setHeard] = useState<HTMLAudioElement | null>(null);
  useEffect(() => () => heard?.pause(), [heard]);
  const bring = async () => {
    const paths = await engine.pickMusic();
    if (paths.length === 0) return;
    await engine.addMusic(paths);
    await refreshShelf();
  };
  const hear = (track: Track) => {
    heard?.pause();
    if (!track.url || heard?.dataset['file'] === track.file) {
      setHeard(null);
      return;
    }
    clock.pause();
    const audio = new Audio(track.url);
    audio.dataset['file'] = track.file;
    audio.currentTime = Math.max(0, track.peak / 1000 - 6);
    void audio.play().catch(() => undefined);
    setHeard(audio);
  };
  return (
    <div className="library-body">
      <div className="music-new">
        {card?.crew.music.who === 'gpt' && (
          <Button tone="ai" icon={<Sparkles />} onClick={onMusic}>
            Nová od GPT
          </Button>
        )}
        <Button
          icon={<FileMusic />}
          onClick={() => void bring().catch(() => say({ text: troubleText('io'), tone: 'warn' }))}
        >
          Pridať vlastnú
        </Button>
      </div>
      {!shelfReady && <p className="hint">Počúva tvoju hudbu, prvý raz to chvíľu trvá.</p>}
      {shelfReady && tracks.length === 0 && <p className="hint">Knižnica je prázdna. Appka si z pridaných skladieb spraví kópie.</p>}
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
                music: f.music?.file === track.file ? null : { file: track.file, start: startIn(track, long), volume: 0 },
              }))
            }
          />
        ))}
      </ul>
      {film.music && playing && latestStart(playing, long) > 1000 && (
        <Slider
          label="Hrá od miesta v skladbe"
          min={0}
          max={Math.floor(latestStart(playing, long) / 1000)}
          unit=" s"
          value={Math.round(film.music.start / 1000)}
          onChange={(from) =>
            apply('Začiatok hudby', (f) => (f.music ? { ...f, music: { ...f.music, start: from * 1000 } } : f), { join: true })
          }
        />
      )}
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
  const { apply, clock, select, selected, film } = useFilm();
  const chosen = film.titles.find((title) => title.id === selected);
  const add = (style: TitleStyle, animation: TitleAnimation = 'own') =>
    apply('Pridať nápis', (f) => {
      const made = addTitle(f, clock.frame, style, animation);
      if (made) select(made.id);
      return made?.film ?? null;
    });
  const animate = (animation: TitleAnimation) => {
    if (chosen) apply('Animácia nápisu', (f) => changeTitle(f, chosen.id, { animation }));
    else add('cinematic', animation);
    clock.seek(chosen?.at ?? clock.frame);
    clock.play();
  };
  return (
    <div className="library-body">
      <p className="hint">Názov, miesto, dátum alebo ľubovoľný text. Vloží sa tam, kde stojí prehrávač, a naraz ich môže byť viac.</p>
      <div className="title-cards">
        {(Object.keys(titleStyles) as TitleStyle[]).map((style) => (
          <button key={style} type="button" className={`face ${style}`} disabled={film.clips.length === 0} onClick={() => add(style)}>
            <b>Leto pri vode</b>
            <span>{titleStyles[style]}</span>
          </button>
        ))}
      </div>
      <h3>{chosen ? `Animácia nápisu ${chosen.text}` : 'Nápis s animáciou'}</h3>
      <Animations
        style={chosen?.style ?? 'cinematic'}
        value={chosen?.animation ?? null}
        disabled={film.clips.length === 0}
        onChoose={animate}
      />
    </div>
  );
}

export function Library({ onBring, onMusic }: { onBring: (paths: string[]) => void; onMusic: () => void }) {
  const { tracks, shelfReady, film } = useFilm();
  // A film without music and nothing to choose from: that comes first.
  const silent = shelfReady && tracks.length === 0 && film.clips.length > 0;
  const [tab, setTab] = useState<'shots' | 'music' | 'titles' | 'effects' | 'intros'>(silent ? 'music' : 'shots');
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
          { value: 'effects', text: 'Efekty' },
          { value: 'intros', text: 'Intro' },
        ]}
      />
      {tab === 'shots' && <ShotList onBring={onBring} />}
      {tab === 'music' && <MusicTab onMusic={onMusic} />}
      {tab === 'titles' && <TitleTab />}
      {tab === 'effects' && <EffectsTab />}
      {tab === 'intros' && <IntrosTab />}
    </aside>
  );
}

