// Sounds of what happens in the film. Nothing is made before the person has
// chosen it.

import { useState } from 'react';
import { AudioLines, FilePlus, Play, Sparkles, Trash2, Waves } from 'lucide-react';
import type { SoundIdea, Tie } from '../bindings.ts';
import { makesSounds, useCrew } from '../ai/crew.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import { remove } from '../film/edit.ts';
import { runningJobs, useFilm } from '../film/FilmProvider.tsx';
import { placeTo } from '../film/fromEngine.ts';
import { milliseconds, toFrames } from '../film/model.ts';
import { addAccent, addBreath, addSound, heard, isStrongAfter, musicTimes, nearestCut, placeAt, soundName } from '../film/sounds.ts';
import type { AccentItem, SoundItem } from '../film/sounds.ts';
import { lookAtSound } from '../film/trial.ts';
import type { Thing } from '../film/trial.ts';
import { many, secondText, soundsText, ties, troubleText } from '../i18n/sk.ts';
import { useFrame } from '../player/clock.ts';
import { useThing } from '../ui/drag.tsx';
import { Button, IconButton, Segment, Slider } from '../ui/parts.tsx';
import { AudioRow, Others, PlayingSign } from './AudioRow.tsx';
import { Progress } from './Progress.tsx';

/** Made with one request; more would take too long. */
const MOST = 8;

function Found({ director }: { director: DirectorState }) {
  const { ideas, dropIdeas, makeSounds, clock, film, jobs } = useFilm();
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [ordering, setOrdering] = useState(false);
  const key = (s: SoundIdea) => `${s.id} ${s.name}`;
  // The most useful ones come first.
  const wanted = ideas.sounds.filter((s, i) => left.has(key(s)) !== i < MOST);
  const making = runningJobs(jobs).some((j) => j.kind === 'Sounds');
  if (ideas.sounds.length === 0) return null;
  const show = (at: number) => {
    clock.seek(toFrames(Math.max(0, at - 1000) / 1000, film.rate));
    clock.play();
  };
  const make = async () => {
    setOrdering(true);
    await makeSounds(wanted);
    setOrdering(false);
  };
  return (
    <section className="found" aria-label="Navrhnuté zvuky">
      <h3>Čo vo filme počuť</h3>
      <ul>
        {ideas.sounds.map((s) => (
          <li key={key(s)}>
            <label>
              <input
                type="checkbox"
                checked={wanted.includes(s)}
                onChange={() =>
                  setLeft((now) => {
                    const next = new Set(now);
                    if (!next.delete(key(s))) next.add(key(s));
                    return next;
                  })
                }
              />
              <span>
                <strong>{s.name}</strong>
                <small>
                  {s.tie === 'moment' ? `v čase ${secondText(s.at_ms)}` : s.tie === 'shot' ? `celý záber od ${secondText(s.at_ms)}` : `od ${secondText(s.at_ms)}`}
                  , {many(Math.round(s.length_ms / 1000), 'sekunda', 'sekundy', 'sekúnd')}
                </small>
              </span>
            </label>
            <IconButton name={`Ukázať vo filme: ${s.name}`} onClick={() => show(s.at_ms)}>
              <Play />
            </IconButton>
          </li>
        ))}
      </ul>
      {wanted.length > MOST && <p className="hint warn">Naraz sa dá vyrobiť najviac {MOST} zvukov.</p>}
      <div className="found-foot">
        <Button
          tone="ai"
          icon={<Sparkles />}
          disabled={ordering || making || director.busy || wanted.length === 0 || wanted.length > MOST}
          onClick={() => void make()}
        >
          {making ? 'GPT vyrába' : `Vyrobiť ${soundsText(wanted.length)}`}
        </Button>
        <Button tone="quiet" onClick={() => dropIdeas(null)}>
          Zahodiť návrhy
        </Button>
      </div>
    </section>
  );
}

/** What drones often film, for whoever does not know what to write. */
const EXAMPLES: { name: string; text: string; tie: Tie }[] = [
  { name: 'Auto', text: 'Auto prejde po asfaltovej ceste zľava doprava', tie: 'moment' },
  { name: 'Vietor', text: 'Mierny vietor vysoko nad krajinou', tie: 'shot' },
  { name: 'Vtáky', text: 'Vtáky v lese skoro ráno', tie: 'shot' },
  { name: 'Voda', text: 'Pokojné jazero, drobné vlnky na brehu', tie: 'shot' },
  { name: 'More', text: 'Morské vlny narážajú na pláž', tie: 'shot' },
  { name: 'Ľudia', text: 'Ľudia sa zabávajú na záhradnej oslave v diaľke', tie: 'shot' },
  { name: 'Ohňostroj', text: 'Ohňostroj, tri výbuchy s praskaním a ozvenou', tie: 'moment' },
  { name: 'Zvony', text: 'Kostolné zvony v dedine z diaľky', tie: 'shot' },
  { name: 'Traktor', text: 'Traktor pracuje na poli', tie: 'shot' },
  { name: 'Vlak', text: 'Vlak prejde po trati', tie: 'moment' },
];

const LENGTHS: Record<Tie, number> = { moment: 5, shot: 15, film: 25 };

/** A sound in the person's own words, for where the player stands. */
function Own() {
  const { film, video, clock, makeSounds } = useFilm();
  const frame = useFrame(clock);
  const [text, setText] = useState('');
  const [tie, setTie] = useState<Tie>('moment');
  const [seconds, setSeconds] = useState(LENGTHS.moment);
  const [busy, setBusy] = useState(false);
  const at = Math.round(milliseconds(frame, film.rate));
  const make = async () => {
    const place = placeAt(film, video, tie, at);
    if (!place) return;
    setBusy(true);
    const description = text.trim();
    const name = description.split(/\s+/).slice(0, 4).join(' ').replace(/[.,;:]+$/, '').slice(0, 60);
    const idea = { id: 0, name, description, tie, place: placeTo(place), at_ms: at, length_ms: seconds * 1000, db_tenths: 0 };
    if (await makeSounds([idea])) setText('');
    setBusy(false);
  };
  return (
    <section className="own-sound" aria-label="Vlastný zvuk">
      <h3>Napíš, čo má byť počuť</h3>
      <div className="examples">
        {EXAMPLES.map((e) => (
          <button
            key={e.name}
            type="button"
            onClick={() => {
              setText(e.text);
              setTie(e.tie);
              setSeconds(LENGTHS[e.tie]);
            }}
          >
            {e.name}
          </button>
        ))}
      </div>
      <textarea
        rows={2}
        maxLength={400}
        value={text}
        aria-label="Aký zvuk má GPT vyrobiť"
        placeholder="Napríklad: auto prejde po mokrej ceste"
        onChange={(e) => setText(e.target.value)}
      />
      <Segment
        label="K čomu zvuk patrí"
        value={tie}
        onChange={(next) => {
          setTie(next);
          setSeconds(LENGTHS[next]);
        }}
        options={(Object.keys(LENGTHS) as Tie[]).map((value) => ({ value, text: ties[value].short }))}
      />
      <Slider label="Dĺžka" min={1} max={60} neutral={LENGTHS[tie]} unit=" s" value={seconds} onChange={setSeconds} />
      <p className="hint">
        {ties[tie].about} Prehrávač stojí na {secondText(at)}.
      </p>
      <Button tone="ai" icon={<Sparkles />} disabled={busy || !text.trim() || film.clips.length === 0} onClick={() => void make()}>
        Vyrobiť zvuk
      </Button>
    </section>
  );
}

/** The sounds of the edit itself: they go on the cut nearest to the player. */
function Accents() {
  const { film, video, tracks, accents, clock, apply, select, say } = useFilm();
  const handle = useThing();
  const frame = useFrame(clock);
  const cut = nearestCut(film, milliseconds(frame, film.rate));
  const breathe = () => {
    const made = cut && addBreath(film, video, tracks, accents, cut.clip);
    if (made) {
      apply('Nádych pred dropom', () => made);
      if (!isStrongAfter(film, tracks, cut.ms - musicTimes(film, video).from))
        say({ text: 'Hudba je po tomto strihu tichá, drop bude slabý. Skús strih na vrchole hudby.', tone: 'warn' });
    }
    else say({ text: 'Pred týmto strihom je na nádych málo miesta.', tone: 'warn' });
  };
  const thingOf = (item: AccentItem): Thing => ({
    key: `accent:${item.accent}`,
    name: item.name,
    lands: 'cut',
    look: () => lookAtSound(film, item),
    put: ({ cut: on }) =>
      on !== null &&
      apply('Zvuk strihu', (f) => {
        const made = addAccent(f, item, on);
        select(made.id);
        return made.film;
      }),
  });
  return (
    <section className="accents" aria-label="Zvuky strihu">
      <p className="hint">Švihy, nárasty a údery na strihoch. Klikni a zvuk si vypočuješ, potiahni ho na strih na časovej osi.</p>
      <Button icon={<Waves />} disabled={!cut || accents.length === 0} onClick={breathe}>
        {cut ? `Pridať nádych na strih ${secondText(cut.ms)}` : 'Pridať nádych pred dropom'}
      </Button>
      <p className="hint">
        {cut
          ? 'Nádych pred dropom: hudba pred strihom stíchne ako za stenou a na strihu udrie. Pôjde na strih najbližšie k prehrávaču.'
          : 'Zvuky strihu sa dávajú na strihy. Film ich zatiaľ nemá.'}
      </p>
      <ul>
        {accents.map((item) => (
          <li key={item.accent}>
            <button
              type="button"
              className="accent"
              {...handle(thingOf(item))}
            >
              <PlayingSign thing={thingOf(item)} />
              {item.name}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What can be heard in the videos: found by the AI, ordered or from a file. */
function VideoSounds({ director }: { director: DirectorState }) {
  const { engine, film, video, sounds, refreshSounds, clock, apply, select, say } = useFilm();
  const { card } = useCrew();
  const playing = new Set(heard(film, video).map((h) => h.sound.id));
  const silent = film.sounds.filter((s) => !playing.has(s.id));
  const bring = async () => {
    const paths = await engine.pickMusic();
    if (paths.length === 0) return;
    await engine.addSounds(paths);
    await refreshSounds();
  };
  const thingOf = (item: SoundItem): Thing => ({
    key: `sound:${item.file}`,
    name: soundName(item.file),
    lands: 'time',
    look: () => lookAtSound(film, item, item.from),
    put: ({ frame }) => {
      apply('Pridať zvuk', (f) => {
        // Something short happens; something long is the air of a shot.
        const kind = item.to - item.from < 9000 ? 'moment' : 'shot';
        const made = addSound(f, video, item, kind, milliseconds(frame, f.rate));
        if (made) select(made.id);
        return made?.film ?? null;
      });
      clock.seek(frame);
    },
  });
  const used = (item: SoundItem) => film.sounds.some((s) => s.file === item.file);
  const [ours, others] = [true, false].map((here) => sounds.filter((s) => here === (s.origin !== 'other_film' || used(s)))) as [SoundItem[], SoundItem[]];
  const row = (item: SoundItem) => (
    <AudioRow key={item.file} thing={thingOf(item)} file={item.file} about={secondText(item.milliseconds)} wave={item.wave} used={used(item)} />
  );
  return (
    <>
      {makesSounds(card) ? (
        <>
          <Button
            tone="ai"
            icon={<AudioLines />}
            disabled={director.busy || film.clips.length === 0}
            onClick={() => director.look('sounds', '')}
          >
            Nájsť zvuky vo filme
          </Button>
          <Progress director={director} about="sounds" />
          <Found director={director} />
          <p className="hint">
            AI si prejde malé náhľady filmu a vypíše, čo by v ňom bolo počuť. Vyrobí sa až to, čo si vyberieš.
          </p>
          <Own />
        </>
      ) : (
        <p className="hint">
          Nové zvuky, napríklad auto alebo vtáky, vyrába GPT cez Codex a ten tu nie je prihlásený. Vlastné súbory a zvuky
          strihu fungujú aj bez neho.
        </p>
      )}
      {silent.length > 0 && (
        <section className="found" aria-label="Zvuky bez záberu">
          <h3>Nepočuť, ich záber si vystrihol</h3>
          <ul>
            {silent.map((s) => (
              <li key={s.id}>
                <span>{s.name}</span>
                <IconButton name={`Odstrániť zvuk ${s.name}`} onClick={() => apply('Odstrániť zvuk', (f) => remove(f, [s.id]))}>
                  <Trash2 />
                </IconButton>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="library-row">
        <h3>Knižnica zvukov</h3>
        <Button
          tone="quiet"
          icon={<FilePlus />}
          onClick={() => void bring().catch(() => say({ text: troubleText('io'), tone: 'warn' }))}
        >
          Pridať súbor
        </Button>
      </div>
      <p className="hint">
        {ours.length === 0
          ? 'Zatiaľ prázdna. Zvuky vyrobené pre tento film a tvoje súbory budú tu.'
          : 'Klikni a zvuk si vypočuješ. Do filmu ho potiahni na časovú os.'}
      </p>
      <ul className="tracks">{ours.map(row)}</ul>
      <Others count={others.length}>
        <ul className="tracks">{others.map(row)}</ul>
      </Others>
    </>
  );
}

export function SoundsTab({ director, part }: { director: DirectorState; part: 'sounds' | 'accents' }) {
  const { openLibrary } = useFilm();
  return (
    <div className="library-body">
      <Segment
        label="Druh zvukov"
        value={part}
        onChange={openLibrary}
        options={[
          { value: 'sounds', text: 'Podľa videa' },
          { value: 'accents', text: 'Zvuky strihu' },
        ]}
      />
      {part === 'accents' ? <Accents /> : <VideoSounds director={director} />}
    </div>
  );
}
