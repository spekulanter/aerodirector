import { Copy, Play, Ruler, Scissors, Sparkles, Trash2 } from 'lucide-react';
import type { Tie } from '../bindings.ts';
import type { MusicOrder } from '../ai/MusicForm.tsx';
import { composer, useCrew } from '../ai/crew.tsx';
import { remove, startIn } from '../film/edit.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { filmFrames, milliseconds, musicSpan, toFrames } from '../film/model.ts';
import type { FilmMusic, FilmSound } from '../film/model.ts';
import {
  addedTo,
  changePart,
  changeSound,
  heard,
  isMuffled,
  levelOf,
  LOUDEST,
  madeHere,
  playIn,
  QUIETEST,
  setLevel,
  setMuffled,
  soundName,
  stretches,
  swapSound,
  tieSound,
} from '../film/sounds.ts';
import { playingIn, shelvesOf, trackName } from '../film/tracks.ts';
import { secondText, ties } from '../i18n/sk.ts';
import { Button, Pick, Slider } from '../ui/parts.tsx';

const secondsOf = (tenths: number) => `${(tenths / 10).toFixed(1).replace('.', ',')} s`;
const SILENCE = '';

/** What the app did to the track so that it lasts as long as the film. */
function fitText(added: number, joins: number): string {
  if (joins === 0) return 'Keď film predĺžiš alebo skrátiš, hudba sa prispôsobí sama.';
  const where = joins === 1 ? 'Spoj je na hranici' : joins < 5 ? `${joins} spoje sú na hraniciach` : `${joins} spojov je na hraniciach`;
  const what = added > 0 ? `Predĺžená o ${added} s.` : added < 0 ? `Skrátená o ${-added} s.` : 'Upravená podľa záberov.';
  return `${what} ${where} taktov.`;
}

/** One stretch of the music, and what holds for all of it. */
export function MusicPanel({ music, index, onMusic }: { music: FilmMusic; index: number; onMusic: (order: MusicOrder) => void }) {
  const { film, video, tracks, apply, cut } = useFilm();
  const { card } = useCrew();
  const maker = composer(card);
  const span = musicSpan(film, video);
  const long = milliseconds(span.to - span.from, film.rate);
  const offset = milliseconds(span.from, film.rate);
  const all = stretches(music, long);
  const here = all[index] ?? all[0];
  if (!here) return null;
  const only = all.length === 1;
  const last = here.index === all.length - 1;
  const track = tracks.find((t) => t.file === here.file);
  const set = (label: string, change: (music: FilmMusic) => FilmMusic) =>
    apply(label, (f) => f.music && { ...f, music: change(f.music) }, { join: true });
  const fixed = music.shape.fixed === true;
  const added = Math.round(addedTo(here) / 1000);
  const silent = track ? Math.round((here.to - here.from - addedTo(here) - (track.milliseconds - here.start)) / 1000) : 0;
  const part = { from: Math.round(here.from), to: Math.round(here.to) };
  const most = track ? Math.max(0, track.milliseconds - (here.to - here.from)) : 0;
  const { fadeIn, fadeOut, volume } = music.shape;
  // Without an own length the music ends together with the picture.
  const closing = Math.round(Math.max(400, milliseconds(film.style.fadeOut, film.rate)) / 100);
  const { made, own } = shelvesOf(tracks, playingIn(music));
  const files = [...new Set([...made, ...own].map((t) => t.file).concat(here.file ?? []))];
  return (
    <>
      <header className="inspector-head">
        <h2>{only ? 'Hudba' : `Hudba, úsek ${here.index + 1} z ${all.length}`}</h2>
        <p>
          Hrá od {secondText(here.from + offset)} do {secondText(here.to + offset)}.
        </p>
      </header>
      <div className="inspector-body">
        <Pick
          label="Čo hrá"
          value={here.file ?? SILENCE}
          options={[
            ...files.map((file) => ({ value: file, text: trackName(file) })),
            ...(here.index > 0 || here.file === null ? [{ value: SILENCE, text: 'Ticho' }] : []),
          ]}
          onChange={(file) => {
            const next = tracks.find((t) => t.file === file);
            const start = next ? startIn(next, here.to - here.from) : 0;
            set('Úsek hudby', (m) => playIn(m, here.index, file === SILENCE ? null : file, start));
          }}
        />
        {here.file !== null && (
          <div className="fit-film">
            <label className="switch">
              <input
                type="checkbox"
                checked={!fixed}
                onChange={(e) => {
                  const on = e.target.checked;
                  set('Dĺžka hudby', (m) => ({ ...m, shape: { ...m.shape, fixed: !on } }));
                }}
              />
              <span>
                Dĺžka podľa filmu
                <small>
                  {fixed
                    ? silent > 1
                      ? `Skladba skončí ${silent} s pred koncom filmu.`
                      : 'Hudba ostane, ako je, aj keď sa film zmení.'
                    : fitText(added, here.pieces.length - 1)}
                </small>
              </span>
            </label>
            {!fixed && added >= 8 && maker && madeHere(here.file) && (
              <Button tone="ai" icon={<Ruler />} onClick={() => onMusic({ like: here.file ?? '', fit: true, ...(only ? {} : { part }) })}>
                Zložiť na mieru
              </Button>
            )}
          </div>
        )}
        {most > 1000 && (
          <Slider
            label="Hrá od miesta v skladbe"
            min={0}
            max={Math.floor(most / 1000)}
            unit=" s"
            value={Math.round(here.start / 1000)}
            onChange={(from) => set('Začiatok hudby', (m) => changePart(m, here.index, { start: from * 1000 }))}
          />
        )}
        {!only && here.file !== null && (
          <Slider
            label="Hlasitosť tohto úseku"
            min={QUIETEST / 10}
            max={LOUDEST / 10}
            unit=" dB"
            value={Math.round(levelOf(music.shape, here) / 10)}
            onChange={(v) =>
              set('Hlasitosť úseku', (m) => ({
                ...m,
                shape: setLevel(m.shape, Math.round(here.from), last ? null : Math.round(here.to), v * 10),
              }))
            }
          />
        )}
        {here.index > 0 && (
          <Slider
            label="Prelínanie s predošlým"
            min={0}
            max={50}
            neutral={3}
            text={secondsOf}
            value={Math.round(here.blend / 100)}
            onChange={(v) => set('Prelínanie hudby', (m) => changePart(m, here.index, { blend: v * 100 }))}
          />
        )}
        <Slider
          label="Hlasitosť celej hudby"
          min={-40}
          max={6}
          unit=" dB"
          value={music.volume}
          onChange={(v) => set('Hlasitosť hudby', (m) => ({ ...m, volume: v }))}
        />
        <Slider
          label="Nábeh na začiatku"
          min={0}
          max={100}
          text={secondsOf}
          value={Math.round((fadeIn ?? 0) / 100)}
          onChange={(v) => set('Nábeh hudby', (m) => ({ ...m, shape: { ...m.shape, fadeIn: v === 0 ? null : v * 100 } }))}
        />
        <Slider
          label="Stíšenie na konci"
          min={0}
          max={150}
          neutral={closing}
          text={secondsOf}
          value={fadeOut === null ? closing : Math.round(fadeOut / 100)}
          onChange={(v) => set('Stíšenie hudby', (m) => ({ ...m, shape: { ...m.shape, fadeOut: v === closing ? null : v * 100 } }))}
        />
        {here.file !== null && (
          <label className="field check">
            <input
              type="checkbox"
              checked={isMuffled(music.shape, here)}
              onChange={(e) => {
                const on = e.target.checked;
                set('Tlmená hudba', (m) => ({ ...m, shape: setMuffled(m.shape, here.from, here.to, on) }));
              }}
            />
            <span>Tlmená, ako spoza steny</span>
          </label>
        )}
        {music.shape.muffled.length > 0 && !isMuffled(music.shape, here) && (
          <Button tone="quiet" onClick={() => set('Tlmená hudba', (m) => ({ ...m, shape: { ...m.shape, muffled: [] } }))}>
            Zrušiť tlmené miesta
          </Button>
        )}
        {volume.length > 0 && (
          <Button tone="quiet" onClick={() => set('Hlasitosť hudby', (m) => ({ ...m, shape: { ...m.shape, volume: [] } }))}>
            Zrušiť zmeny hlasitosti v čase
          </Button>
        )}
        <div className="music-new">
          <Button
            tone="ai"
            icon={<Sparkles />}
            onClick={() => onMusic(only ? {} : { part })}
          >
            {only ? 'Zložiť novú' : 'Zložiť nový úsek'}
          </Button>
          {maker && here.file && madeHere(here.file) && (
            <Button
              onClick={() =>
                onMusic({
                  like: here.file ?? '',
                  ...(only ? {} : { part }),
                })
              }
            >
              Iná verzia
            </Button>
          )}
        </div>
      </div>
      <footer className="inspector-foot">
        <Button tone="quiet" icon={<Scissors />} onClick={cut}>
          Rozdeliť tu
        </Button>
        <Button tone="quiet" icon={<Trash2 />} onClick={() => apply('Odstrániť hudbu', (f) => remove(f, [`m${here.index}`]))}>
          {only ? 'Odstrániť' : here.index > 0 ? 'Spojiť s predošlým' : 'Odstrániť úsek'}
        </Button>
      </footer>
    </>
  );
}

export function SoundPanel({ sound }: { sound: FilmSound }) {
  const { film, video, sounds: library, accents, apply, clock, duplicate, say } = useFilm();
  const ofEdit = sound.place.kind === 'cut';
  const sounds = ofEdit ? accents : library;
  const set = (values: Partial<FilmSound>) => apply('Zvuk', (f) => changeSound(f, sound.id, values), { join: true });
  const times = heard(film, video).filter((h) => h.sound.id === sound.id);
  const [first] = times;
  const { place } = sound;
  const files = [...new Set([sound.file, ...sounds.map((s) => s.file)])];
  const whole = milliseconds(filmFrames(film), film.rate);
  const play = () => {
    if (!first) return;
    clock.pause();
    clock.seek(toFrames(Math.max(0, first.at - 800) / 1000, film.rate));
    clock.play();
  };
  return (
    <>
      <header className="inspector-head">
        <h2>{ofEdit ? 'Zvuk strihu' : 'Zvuk'}</h2>
        <p>
          {first
            ? `Počuť ho od ${secondText(first.at)} do ${secondText(first.at + first.length)}${times.length > 1 ? `, spolu ${times.length}-krát` : ''}.`
            : 'Nepočuť ho, jeho záber vo filme nie je.'}
        </p>
      </header>
      <div className="inspector-body">
        <label className="field">
          <span>Názov</span>
          <input
            type="text"
            maxLength={80}
            defaultValue={sound.name}
            onChange={(e) => e.target.value.trim() && set({ name: e.target.value })}
          />
        </label>
        <Button icon={<Play />} disabled={!first} onClick={play}>
          Vypočuť vo filme
        </Button>
        <Slider
          label="Hlasitosť"
          min={-40}
          max={20}
          unit=" dB"
          value={Math.round(sound.tenths / 10)}
          onChange={(v) => set({ tenths: v * 10 })}
        />
        <Slider
          label="Stíšiť pod ním hudbu"
          min={0}
          max={24}
          text={(v) => (v === 0 ? 'nie' : `o ${v} dB`)}
          value={Math.round(sound.duck / 10)}
          onChange={(v) => set({ duck: v * 10 })}
        />
        <Slider
          label="Strana"
          min={-100}
          max={100}
          step={5}
          text={(v) => (v === 0 ? 'v strede' : `${Math.abs(v)} % ${v < 0 ? 'vľavo' : 'vpravo'}`)}
          value={sound.side}
          onChange={(side) => set({ side })}
        />
        {place.kind === 'cut' && (
          <Slider
            label="Posun od strihu"
            min={-30}
            max={30}
            neutral={0}
            text={(v) => (v === 0 ? 'presne na ňom' : secondsOf(v))}
            value={Math.round(place.offset / 100)}
            onChange={(v) => set({ place: { ...place, offset: v * 100 } })}
          />
        )}
        {place.kind !== 'cut' && <Pick
          label="Patrí"
          value={place.kind}
          options={(Object.keys(ties) as Tie[]).map((value) => ({ value, text: ties[value].text }))}
          onChange={(kind) => {
            if (first) apply('Zvuk', (f) => tieSound(f, video, sound.id, kind));
            else say({ text: 'Najprv vráť do filmu záber, ku ktorému zvuk patrí.', tone: 'warn' });
          }}
        />}
        <p className="hint">
          {place.kind === 'cut' ? 'Drží sa strihu, aj keď film skrátiš alebo zábery presunieš.' : ties[place.kind].about}
        </p>
        {place.kind === 'moment' && sound.length > 200 && (
          <Slider
            label="Moment v nahrávke"
            min={0}
            max={Math.round(sound.length / 100)}
            neutral={Math.round(sound.cue / 100)}
            text={secondsOf}
            value={Math.round(sound.cue / 100)}
            onChange={(v) => set({ cue: Math.min(sound.length, v * 100) })}
          />
        )}
        {place.kind === 'film' && (
          <Slider
            label="Dĺžka"
            min={2}
            max={Math.max(3, Math.round(whole / 100))}
            neutral={Math.round(place.length / 100)}
            text={secondsOf}
            value={Math.round(place.length / 100)}
            onChange={(v) => set({ place: { ...place, length: v * 100 } })}
          />
        )}
        <Slider label="Nábeh" min={0} max={50} text={secondsOf} value={Math.round(sound.fadeIn / 100)} onChange={(v) => set({ fadeIn: v * 100 })} />
        <Slider label="Doznenie" min={0} max={50} text={secondsOf} value={Math.round(sound.fadeOut / 100)} onChange={(v) => set({ fadeOut: v * 100 })} />
        <Pick
          label="Nahrávka"
          value={sound.file}
          options={files.map((file) => ({ value: file, text: accents.find((a) => a.file === file)?.name ?? soundName(file) }))}
          onChange={(file) => {
            const item = sounds.find((s) => s.file === file);
            if (item) apply('Iný zvuk', (f) => swapSound(f, video, sound.id, item));
          }}
        />
        {!sounds.some((s) => s.file === sound.file) && (
          <p className="hint warn">Nahrávka už nie je v knižnici, vo filme bude na tomto mieste ticho.</p>
        )}
      </div>
      <footer className="inspector-foot">
        <Button tone="quiet" icon={<Copy />} onClick={duplicate}>
          Ešte raz
        </Button>
        <Button tone="quiet" icon={<Trash2 />} onClick={() => apply('Odstrániť zvuk', (f) => remove(f, [sound.id]))}>
          Odstrániť
        </Button>
      </footer>
    </>
  );
}
