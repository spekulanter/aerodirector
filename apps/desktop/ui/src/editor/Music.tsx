import { FileMusic, Sparkles, WandSparkles } from 'lucide-react';
import { EditIdeas } from '../ai/Ideas.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import type { MusicOrder } from '../ai/MusicWindow.tsx';
import { composer, useCrew } from '../ai/crew.tsx';
import { startIn } from '../film/edit.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan } from '../film/model.ts';
import type { Track } from '../film/model.ts';
import { PLAIN, playIn, stretches } from '../film/sounds.ts';
import { secondText, troubleText, whoNames } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';
import { AudioRow, useHearing } from './AudioRow.tsx';
import { Progress } from './Progress.tsx';

export function MusicTab({ director, onMusic }: { director: DirectorState; onMusic: (order?: MusicOrder) => void }) {
  const { engine, tracks, film, video, selected, select, apply, refreshShelf, shelfReady, say } = useFilm();
  const { card } = useCrew();
  const maker = composer(card);
  const hearing = useHearing();
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const parts = film.music ? stretches(film.music, long) : [];
  // With cuts in the music a track goes only into the chosen stretch.
  const chosen = parts.length > 1 ? parts.find((s) => `m${s.index}` === selected) : undefined;
  const playing = chosen ? chosen.file : film.music?.file;
  const bring = async () => {
    const paths = await engine.pickMusic();
    if (paths.length === 0) return;
    await engine.addMusic(paths);
    await refreshShelf();
  };
  const use = (track: Track) => {
    if (chosen) {
      const start = startIn(track, chosen.to - chosen.from);
      apply('Úsek hudby', (f) => f.music && { ...f, music: playIn(f.music, chosen.index, track.file, start) });
      return;
    }
    apply('Hudba', (f) => {
      if (f.music?.file === track.file) return { ...f, music: null };
      return { ...f, music: { file: track.file, start: startIn(track, long), volume: f.music?.volume ?? 0, shape: PLAIN } };
    });
  };
  return (
    <div className="library-body">
      <div className="music-new">
        {maker && (
          <Button tone="ai" icon={<Sparkles />} onClick={() => onMusic()}>
            Nová od {whoNames[maker]}
          </Button>
        )}
        <Button
          icon={<FileMusic />}
          onClick={() => void bring().catch(() => say({ text: troubleText('io'), tone: 'warn' }))}
        >
          Pridať vlastnú
        </Button>
      </div>
      {film.music && film.clips.length > 0 && (
        <>
          <Button tone="quiet" icon={<WandSparkles />} disabled={director.busy} onClick={() => director.look('music', '')}>
            Navrhnúť úpravy hudby
          </Button>
          <Progress director={director} about="music" />
          <EditIdeas disabled={director.busy} />
          {selected?.startsWith('m') ? (
            chosen && (
              <p className="hint">
                Skladba pôjde len do označeného úseku, od {secondText(chosen.from + milliseconds(span.from, film.rate))} do{' '}
                {secondText(chosen.to + milliseconds(span.from, film.rate))}.
              </p>
            )
          ) : (
            <p className="hint">
              Hlasitosť zmeníš ťahaním čiary na stope hudby. Klikni na hudbu, tlačidlom S ju rozdelíš na úseky.{' '}
              <button type="button" className="link" onClick={() => select('m0')}>
                Vlastnosti hudby
              </button>
            </p>
          )}
        </>
      )}
      {!shelfReady && <p className="hint">Počúva tvoju hudbu, prvý raz to chvíľu trvá.</p>}
      {shelfReady && tracks.length === 0 && <p className="hint">Knižnica je prázdna. Appka si z pridaných skladieb spraví kópie.</p>}
      <ul className="tracks">
        {tracks.map((track) => {
          const used = playing === track.file;
          const minutes = Math.floor(track.milliseconds / 60_000);
          const rest = String(Math.floor(track.milliseconds / 1000) % 60).padStart(2, '0');
          return (
            <AudioRow
              key={track.file}
              name={track.file.replace(/\.\w+$/, '')}
              file={track.file}
              about={`${minutes}:${rest}${track.bpm > 0 ? `, ${Math.round(track.bpm)} úderov/min` : ''}`}
              wave={track.wave}
              used={used}
              use={used ? 'Je vo filme' : chosen ? 'Použiť v úseku' : 'Použiť vo filme'}
              heard={hearing.file === track.file}
              onHear={() => hearing.hear(track.file, track.url, track.peak / 1000 - 6)}
              onUse={() => use(track)}
            />
          );
        })}
      </ul>
    </div>
  );
}
