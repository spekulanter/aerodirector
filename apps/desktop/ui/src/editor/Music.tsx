import { useEffect, useState } from 'react';
import { AudioLines, Check, FileMusic, LoaderCircle, RefreshCw, Replace, Sparkles, WandSparkles } from 'lucide-react';
import { EditIdeas } from '../ai/Ideas.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import { MusicForm } from '../ai/MusicForm.tsx';
import type { MusicOrder } from '../ai/MusicForm.tsx';
import { composer, useCrew } from '../ai/crew.tsx';
import { startIn } from '../film/edit.ts';
import { runningJobs, useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan } from '../film/model.ts';
import type { Track } from '../film/model.ts';
import { madeHere, playIn, stretches } from '../film/sounds.ts';
import { makerOf, nameIn, playingIn, shelvesOf, trackName, withTrack } from '../film/tracks.ts';
import { lookAtSound } from '../film/trial.ts';
import type { Thing } from '../film/trial.ts';
import { troubleText } from '../i18n/sk.ts';
import { Button, IconButton, Segment } from '../ui/parts.tsx';
import { AudioRow, Others } from './AudioRow.tsx';
import { Progress } from './Progress.tsx';

type Part = 'tracks' | 'new';

export function MusicTab({ director, onMusic }: { director: DirectorState; onMusic: (order?: MusicOrder) => void }) {
  const { engine, tracks, film, video, selected, select, apply, refreshShelf, shelfReady, jobs, say, hero, cutToBeats } = useFilm();
  const { card } = useCrew();
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const parts = film.music ? stretches(film.music, long) : [];
  const chosen = parts.find((s) => `m${s.index}` === selected);
  const playing = playingIn(film.music);
  const { made, own, others } = shelvesOf(tracks, playing);
  const composing = runningJobs(jobs).filter((j) => j.kind === 'Music').length;
  const empty = shelfReady && made.length + own.length + composing === 0;
  // Until there is something to choose from, a new track comes first.
  const [part, setPart] = useState<Part | null>(null);
  const shown = part ?? (empty ? 'new' : 'tracks');
  useEffect(() => {
    // It stays where it is when the first track arrives.
    if (shelfReady && part === null) setPart(empty ? 'new' : 'tracks');
  }, [shelfReady, part, empty]);
  const bring = async () => {
    const paths = await engine.pickMusic();
    if (paths.length === 0) return;
    await engine.addMusic(paths);
    await refreshShelf();
    setPart('tracks');
  };
  const nameOf = (track: Track) => (track.origin === 'this_film' ? nameIn(film.name, track.file) : trackName(track.file));
  const thingOf = (track: Track): Thing => ({
    key: `music:${track.file}`,
    name: nameOf(track),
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
      apply('Hudba', (f) => withTrack(f, track, long, hero));
    },
  });
  const row = (track: Track) => {
    const minutes = Math.floor(track.milliseconds / 60_000);
    const rest = String(Math.floor(track.milliseconds / 1000) % 60).padStart(2, '0');
    const maker = makerOf(track.file);
    const name = nameOf(track);
    // All through the film, not only in a part of it.
    const whole = film.music?.file === track.file && parts.length <= 1;
    return (
      <AudioRow
        key={track.file}
        thing={thingOf(track)}
        file={track.file}
        about={[maker, `${minutes}:${rest}`, track.bpm > 0 && `${Math.round(track.bpm)} úderov/min`].filter(Boolean).join(' · ')}
        wave={track.wave}
        used={playing.includes(track.file)}
        actions={
          <>
            {whole ? (
              <span className="playing-now">
                <Check />
                Hrá vo filme
              </span>
            ) : (
              <Button tone="quiet" icon={<Replace />} aria-label={`Dať do filmu ${name}`} onClick={() => apply('Vymeniť hudbu', (f) => withTrack(f, track, long, hero))}>
                {film.music ? 'Vymeniť za túto' : 'Dať do filmu'}
              </Button>
            )}
            {madeHere(track.file) && composer(card) && (
              <IconButton name={`Zložiť inú verziu skladby ${name}`} onClick={() => onMusic({ like: track.file })}>
                <RefreshCw />
              </IconButton>
            )}
          </>
        }
      />
    );
  };
  return (
    <div className="library-body">
      <Segment
        label="Hudba"
        value={shown}
        options={[
          { value: 'tracks', text: made.length + own.length > 0 ? `Skladby (${made.length + own.length})` : 'Skladby' },
          { value: 'new', text: 'Zložiť novú' },
        ]}
        onChange={setPart}
      />
      {shown === 'new' ? (
        <MusicForm onOrdered={() => setPart('tracks')} />
      ) : (
        <>
          {film.music && film.clips.length > 0 && (
            <>
              <div className="library-row">
                <Button tone="quiet" icon={<WandSparkles />} disabled={director.busy} onClick={() => director.look('music', '')}>
                  Navrhnúť úpravy hudby
                </Button>
                {!chosen && (
                  <Button tone="quiet" onClick={() => select('m0')} title="Hlasitosť, nábeh, koniec a úseky hudby">
                    Vlastnosti
                  </Button>
                )}
              </div>
              {film.clips.length > 1 && (
                <div className="matching">
                  <Button icon={<AudioLines />} onClick={() => cutToBeats()}>
                    Zladiť strihy s hudbou
                  </Button>
                  <p className="hint">Strihy sa posunú najviac o tretinu sekundy, aby padli na údery. Dĺžka filmu sa nezmení.</p>
                </div>
              )}
              <Progress director={director} about="music" />
              <EditIdeas disabled={director.busy} />
            </>
          )}
          {!shelfReady && <p className="hint">Počúva tvoju hudbu, prvý raz to chvíľu trvá.</p>}
          <section className="shelf" aria-label="Hudba tohto filmu">
            <div className="library-row">
              <h3>Hudba tohto filmu</h3>
              <Button tone="quiet" icon={<Sparkles />} onClick={() => setPart('new')}>
                {made.length > 0 ? 'Zložiť ďalšiu' : 'Zložiť novú'}
              </Button>
            </div>
            {composing > 0 && (
              <p className="composing" role="status">
                <LoaderCircle />
                {composing === 1 ? 'Skladá sa nová hudba' : `Skladajú sa nové skladby: ${composing}`}
              </p>
            )}
            {shelfReady && made.length === 0 && composing === 0 && <p className="hint">Zatiaľ žiadna. Každá nová tu ostane, aby si ich mohol porovnať.</p>}
            {made.length > 0 && (
              <p className="hint">
                Klikni a skladba sa prehrá.{' '}
                {parts.length > 1 ? 'Potiahni ju na úsek hudby, v ktorom má hrať.' : 'Jedným tlačidlom ju vymeníš za tú vo filme, ostatné tu ostanú.'}
              </p>
            )}
            <ul className="tracks">{made.map(row)}</ul>
          </section>
          <section className="shelf" aria-label="Tvoje skladby">
            <div className="library-row">
              <h3>Tvoje skladby</h3>
              <Button tone="quiet" icon={<FileMusic />} onClick={() => void bring().catch(() => say({ text: troubleText('io'), tone: 'warn' }))}>
                Pridať vlastnú
              </Button>
            </div>
            {shelfReady && own.length === 0 && <p className="hint">Appka si z pridaných skladieb spraví kópie a ponúkne ich v každom filme.</p>}
            <ul className="tracks">{own.map(row)}</ul>
          </section>
          <Others count={others.length}>
            <ul className="tracks">{others.map(row)}</ul>
          </Others>
        </>
      )}
    </div>
  );
}
