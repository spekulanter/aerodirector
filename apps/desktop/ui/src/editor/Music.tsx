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
import { lookAtSound } from '../film/trial.ts';
import type { Thing } from '../film/trial.ts';
import { troubleText, whoNames } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';
import { AudioRow } from './AudioRow.tsx';
import { Progress } from './Progress.tsx';

export function MusicTab({ director, onMusic }: { director: DirectorState; onMusic: (order?: MusicOrder) => void }) {
  const { engine, tracks, film, video, selected, select, apply, refreshShelf, shelfReady, say } = useFilm();
  const { card } = useCrew();
  const maker = composer(card);
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const parts = film.music ? stretches(film.music, long) : [];
  const chosen = parts.find((s) => `m${s.index}` === selected);
  const playing = (parts.length > 1 ? chosen : undefined)?.file ?? film.music?.file;
  const bring = async () => {
    const paths = await engine.pickMusic();
    if (paths.length === 0) return;
    await engine.addMusic(paths);
    await refreshShelf();
  };
  const thingOf = (track: Track): Thing => ({
    key: `music:${track.file}`,
    name: track.file.replace(/\.\w+$/, ''),
    lands: 'music',
    // Its strongest part comes soon.
    look: () => lookAtSound(film, track, track.peak - 6000),
    put: ({ frame }) => {
      const at = milliseconds(frame - span.from, film.rate);
      const under = parts.length > 1 ? parts.find((s) => at >= s.from && at < s.to) : undefined;
      if (under) {
        const start = startIn(track, under.to - under.from);
        apply('Úsek hudby', (f) => f.music && { ...f, music: playIn(f.music, under.index, track.file, start) });
        select(`m${under.index}`);
        return;
      }
      apply('Hudba', (f) => ({ ...f, music: { file: track.file, start: startIn(track, long), volume: f.music?.volume ?? 0, shape: PLAIN } }));
    },
  });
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
          {!chosen && (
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
      {tracks.length > 0 && (
        <p className="hint">
          Klikni a skladba sa prehrá.{' '}
          {parts.length > 1 ? 'Potiahni ju na úsek hudby, v ktorom má hrať.' : 'Do filmu ju potiahni na časovú os.'}
        </p>
      )}
      <ul className="tracks">
        {tracks.map((track) => {
          const minutes = Math.floor(track.milliseconds / 60_000);
          const rest = String(Math.floor(track.milliseconds / 1000) % 60).padStart(2, '0');
          return (
            <AudioRow
              key={track.file}
              thing={thingOf(track)}
              file={track.file}
              about={`${minutes}:${rest}${track.bpm > 0 ? `, ${Math.round(track.bpm)} úderov/min` : ''}`}
              wave={track.wave}
              used={playing === track.file}
            />
          );
        })}
      </ul>
    </div>
  );
}
