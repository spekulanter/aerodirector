import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { WishedAccents, WishedEffects, WishedPace } from '../bindings.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Genre } from '../film/model.ts';
import { allDays } from '../film/titles.ts';
import { composer, roleText, useCrew } from '../ai/crew.tsx';
import { Button, Segment } from '../ui/parts.tsx';
import { NO_EDGE, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import { t, whoNames } from '../i18n/sk.ts';
import { FilmStrip } from './FilmStrip.tsx';
import { Styles } from './Styles.tsx';

export interface Wish {
  /** Null leaves everything to the director. */
  template: string | null;
  seconds: number;
  title: string;
  /** The day of filming under the name, or alone in the corner. */
  date: boolean;
  /** A track of the library, `auto`, `compose`, `none`, or `genre:` and the
   * kind of a new track. */
  music: string;
  pace: WishedPace;
  effects: WishedEffects;
  /** Whooshes, risers and hits on the cuts. */
  accents: WishedAccents;
  /** A name over the last picture. */
  signOff: string;
  /** Null keeps what the film has. */
  intro: string | null;
  outro: string | null;
}

const PACES: { value: WishedPace; text: string }[] = [
  { value: 'calm', text: 'Pokojné' },
  { value: 'style', text: 'Podľa štýlu' },
  { value: 'fast', text: 'Svižné' },
];
const EFFECTS: { value: WishedEffects; text: string }[] = [
  { value: 'none', text: 'Žiadne' },
  { value: 'style', text: 'Podľa štýlu' },
  { value: 'many', text: 'Veľa' },
];
const ACCENTS: { value: WishedAccents; text: string }[] = [
  { value: 'style', text: 'Podľa štýlu' },
  { value: 'full', text: 'Výrazné' },
  { value: 'none', text: 'Bez' },
];

const LENGTHS = ['15', '30', '60', '90', '180'] as const;
/** Opens the window for a new track instead of choosing one. */
const ORDER = '+gpt';
const GENRE = 'genre:';

/** The kind of new music somebody wished for. */
export const genreOf = (wish: Wish, genres: Genre[]) => genres.find((g) => GENRE + g.id === wish.music);

function EdgeChoice({ edge, wish, onWish }: { edge: Edge; wish: Wish; onWish: (wish: Wish) => void }) {
  const { film, ready } = useFilm();
  const edges = useEdges();
  // A film that is there gets it at once, a later one when it is made.
  const choose = (id: string) => {
    if (film.clips.length === 0) onWish({ ...wish, [edge]: id });
    else void edges.put(edge, id).then((done) => done && onWish({ ...wish, [edge]: null }));
  };
  const own = ready.filter((r) => r.role === edge);
  if (own.length === 0) return null;
  return (
    <label className="field row">
      <span>{edge === 'intro' ? 'Intro' : 'Záver'}</span>
      <select value={wish[edge] ?? edges[edge]} disabled={edges.busy !== null} onChange={(e) => choose(e.target.value)}>
        <option value={NO_EDGE}>Bez</option>
        {edges[edge] !== NO_EDGE && !own.some((r) => r.id === edges[edge]) && <option value={edges[edge]}>Ako teraz</option>}
        {own.map((r) => (
          <option key={r.id} value={r.id} title={r.about}>
            {r.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Everything below the picture in the quick mode: the film, its style and the
 * one button. */
export function MakePanel({
  wish,
  onWish,
  onMake,
  onMusic,
  busy,
  waiting,
}: {
  wish: Wish;
  onWish: (wish: Wish) => void;
  onMake: () => void;
  onMusic: () => void;
  busy: boolean;
  /** Whether the film waits for its music. */
  waiting: boolean;
}) {
  const { film, videos, tracks, shots, shelfReady, genres } = useFilm();
  const day = allDays(videos);
  const { card } = useCrew();
  const maker = composer(card);
  const [own, setOwn] = useState(false);
  const length = String(wish.seconds) as (typeof LENGTHS)[number];
  const byAi = wish.template === null;
  const genre = genreOf(wish, genres);
  const chooseMusic = (music: string) => {
    if (music === ORDER) return onMusic();
    // The style follows the music, unless it suits it already.
    const suits = genres.find((g) => GENRE + g.id === music)?.templates;
    const template = suits && wish.template !== null && !suits.includes(wish.template) ? suits[0]! : wish.template;
    onWish({ ...wish, music, template });
  };
  return (
    <section className="make" aria-label="Rýchly strih">
      <FilmStrip />
      <Styles value={wish.template} suits={genre?.templates ?? []} onChange={(template) => onWish({ ...wish, template })} />
      <div className="make-bar">
        <div className="field row">
          <span>{t.length}</span>
          <Segment
            label={t.length}
            value={own || !LENGTHS.includes(length) ? 'own' : length}
            onChange={(value) => {
              setOwn(value === 'own');
              if (value !== 'own') onWish({ ...wish, seconds: Number(value) });
            }}
            options={[
              ...LENGTHS.map((l) => ({ value: l as string, text: Number(l) < 100 ? `${l} s` : `${Number(l) / 60} min` })),
              { value: 'own', text: 'Iná' },
            ]}
          />
          {(own || !LENGTHS.includes(length)) && (
            <input
              type="number"
              min={5}
              max={600}
              value={wish.seconds}
              aria-label="Dĺžka v sekundách"
              onChange={(e) => onWish({ ...wish, seconds: Number(e.target.value) })}
            />
          )}
        </div>
        <div className="field row">
          <span>Tempo</span>
          <Segment label="Tempo" value={wish.pace} options={PACES} onChange={(pace) => onWish({ ...wish, pace })} />
        </div>
        <div className="field row">
          <span>Efekty</span>
          <Segment label="Efekty" value={wish.effects} options={EFFECTS} onChange={(effects) => onWish({ ...wish, effects })} />
        </div>
        <label className="field row" title="Švihy, nábehy a nárazy presne na strihoch">
          <span>Zvuky</span>
          <select value={wish.accents} onChange={(e) => onWish({ ...wish, accents: e.target.value as WishedAccents })}>
            {ACCENTS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.text}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="make-bar">
        <label className="field row">
          <span>{t.music}</span>
          <select
            value={wish.music}
            title={genre?.about}
            onChange={(e) => chooseMusic(e.target.value)}
          >
            <option value="auto">{shelfReady ? t.autoMusic : 'Počúva tvoju hudbu…'}</option>
            <option value="compose">{t.composeMusic}</option>
            <option value="none">{t.noMusic}</option>
            {maker && (
              <optgroup label={`Nová od ${whoNames[maker]}`}>
                {genres.map((g) => (
                  <option key={g.id} value={GENRE + g.id} title={g.about}>
                    {g.name}
                  </option>
                ))}
                <option value={ORDER}>Vlastnými slovami…</option>
              </optgroup>
            )}
            {tracks.length > 0 && (
              <optgroup label="Tvoja knižnica">
                {tracks.map((track) => (
                  <option key={track.file} value={track.file}>
                    {track.file.replace(/\.\w+$/, '')}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <EdgeChoice edge="intro" wish={wish} onWish={onWish} />
        <EdgeChoice edge="outro" wish={wish} onWish={onWish} />
        <label className="field row grow">
          <span>{t.title}</span>
          <input
            type="text"
            maxLength={60}
            placeholder={t.titleHint}
            value={wish.title}
            onChange={(e) => onWish({ ...wish, title: e.target.value })}
          />
        </label>
        {day && (
          <label className="switch" title={`${day}, pod názvom alebo sám v rohu`}>
            <input type="checkbox" checked={wish.date} onChange={(e) => onWish({ ...wish, date: e.target.checked })} />
            <span>Dátum</span>
          </label>
        )}
        <label className="field row grow">
          <span>Podpis</span>
          <input
            type="text"
            maxLength={60}
            placeholder="Na konci filmu"
            value={wish.signOff}
            onChange={(e) => onWish({ ...wish, signOff: e.target.value })}
          />
        </label>
        <Button
          tone={byAi ? 'ai' : 'main'}
          icon={<Sparkles />}
          onClick={onMake}
          disabled={busy || shots.length === 0 || !(wish.seconds >= 5 && wish.seconds <= 600)}
          title={byAi ? `Film zloží ${roleText(card, card?.crew.director) || 'AI'}` : undefined}
        >
          {waiting ? 'Čaká na hudbu…' : busy ? 'Skladá film…' : film.clips.length > 0 ? t.remakeFilm : t.makeFilm}
        </Button>
      </div>
    </section>
  );
}
