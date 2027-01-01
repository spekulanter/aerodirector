import { useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, Film as FilmIcon, Music, Palette, Replace, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { CrewCard, WishedAccents } from '../bindings.ts';
import { byDrone } from '../film/drones.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds, musicSpan } from '../film/model.ts';
import type { Genre, TitleDecor, Track } from '../film/model.ts';
import { allDays } from '../film/titles.ts';
import { playingIn, shelvesOf, trackName, withTrack } from '../film/tracks.ts';
import { composer, roleText, useCrew } from '../ai/crew.tsx';
import { Button, Segment } from '../ui/parts.tsx';
import { NO_EDGE, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import { shotsText, t, whoNames } from '../i18n/sk.ts';
import { clockText } from '../player/clock.ts';
import { FilmStrip } from './FilmStrip.tsx';
import { Styles } from './Styles.tsx';
import { ACCENTS, DECORATED, EFFECTS, keepMoreShown, LENGTHS, lengthText, moreShown, PACES, setText } from './wish.ts';
import type { Wish } from './wish.ts';

const GENRE = 'genre:';
/** New music of a kind that suits the style and was not heard lately. */
export const ANY_GENRE = GENRE;

/** The kind of new music somebody wished for. */
export const genreOf = (wish: Wish, genres: Genre[]) => genres.find((g) => GENRE + g.id === wish.music);

/** The wish as it can be met: without an AI for music the app composes. */
export const possible = (wish: Wish, card: CrewCard | null): Wish =>
  card && wish.music.startsWith(GENRE) && !composer(card) ? { ...wish, music: 'compose' } : wish;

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
        {byDrone(own).map(({ drone, items }) => (
          <optgroup key={drone} label={drone}>
            {items.map((r) => (
              <option key={r.id} value={r.id} title={r.about}>
                {r.own || r.sizes.some((s) => s.here) ? r.name : `${r.name} (stiahne sa)`}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** One row under the picture, with its name in front so that nobody takes one
 * for another. */
function Row({ help, icon, name, about, children }: { help: string; icon: ReactNode; name: string; about: string; children: ReactNode }) {
  return (
    <div className="make-row" data-help={help}>
      <header>
        <h2>
          {icon}
          {name}
        </h2>
        <p>{about}</p>
      </header>
      {children}
    </div>
  );
}

/** Everything below the picture in the quick mode: the film, its style and the
 * one button. */
export function MakePanel({
  wish,
  onWish,
  onMake,
  onMusic,
  onTeach,
  busy,
  waiting,
}: {
  wish: Wish;
  onWish: (wish: Wish) => void;
  onMake: () => void;
  onMusic: () => void;
  /** Show the app films to learn the person's style from. */
  onTeach: () => void;
  busy: boolean;
  /** Whether the film waits for its music. */
  waiting: boolean;
}) {
  const { film, video, apply, length: frames, videos, tracks, shots, shelfReady, genres, hero, cutToBeats, say } = useFilm();
  const shelves = shelvesOf(tracks, [...playingIn(film.music), wish.music]);
  const span = musicSpan(film, video);
  // A track that was chosen can take the place of the music alone.
  const swap = film.clips.length > 0 && film.music?.file !== wish.music ? tracks.find((t) => t.file === wish.music) : undefined;
  const day = allDays(videos);
  const { card } = useCrew();
  const maker = composer(card);
  const [own, setOwn] = useState(false);
  const edges = useEdges();
  const edgeSet = (edge: Edge) => (wish[edge] ?? edges[edge]) !== NO_EDGE;
  const [more, setMore] = useState(moreShown);
  const swapMusic = (track: Track) => {
    apply('Vymeniť hudbu', (f) => withTrack(f, track, milliseconds(span.to - span.from, film.rate), hero));
    say({ text: 'Hudba je vymenená. Strihy môžu sadnúť na jej údery.', action: { text: 'Zladiť strihy', run: cutToBeats } });
  };
  const showMore = (shown: boolean) => {
    setMore(shown);
    keepMoreShown(shown);
  };
  const length = String(wish.seconds) as (typeof LENGTHS)[number];
  const byAi = wish.template === null;
  const genre = genreOf(wish, genres);
  const chooseMusic = (music: string) => {
    // The style follows the music, unless it suits it already.
    const suits = genres.find((g) => GENRE + g.id === music)?.templates;
    const template = suits && wish.template !== null && !suits.includes(wish.template) ? suits[0]! : wish.template;
    onWish({ ...wish, music, template });
  };
  return (
    <section className="make" aria-label="Rýchly strih">
      <Row
        help="strip"
        icon={<FilmIcon />}
        name="Film"
        about={film.clips.length > 0 ? `${shotsText(film.clips.length)}, ${clockText(frames, film.rate)}` : 'Zatiaľ prázdny'}
      >
        <FilmStrip />
      </Row>
      <Row help="styles" icon={<Palette />} name="Štýl" about="Ako sa film postrihá">
        <Styles value={wish.template} suits={genre?.templates ?? []} onChange={(template) => onWish({ ...wish, template })} onTeach={onTeach} />
      </Row>
      <Row help="wishes" icon={<SlidersHorizontal />} name="Možnosti" about={more ? 'Meniť ich nemusíš' : setText(wish, edgeSet('intro'), edgeSet('outro'))}>
        <div className="make-bars">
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
                  ...LENGTHS.map((l) => ({ value: l as string, text: lengthText(l) })),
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
                    <option value={ANY_GENRE}>Zakaždým iná</option>
                    {genres.map((g) => (
                      <option key={g.id} value={GENRE + g.id} title={g.about}>
                        {g.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {[
                  { label: 'Hudba tohto filmu', list: shelves.made },
                  { label: 'Tvoje skladby', list: shelves.own },
                ].map(
                  ({ label, list }) =>
                    list.length > 0 && (
                      <optgroup key={label} label={label}>
                        {list.map(({ file }) => (
                          <option key={file} value={file}>
                            {trackName(file)}
                          </option>
                        ))}
                      </optgroup>
                    ),
                )}
              </select>
            </label>
            {swap ? (
              <Button className="new-music" aria-label="Vymeniť len hudbu" icon={<Replace />} onClick={() => swapMusic(swap)} title="Zábery ostanú, zmení sa len hudba. Strihy potom jedným klikom sadnú na jej údery.">
                Len vymeniť
              </Button>
            ) : (
              <Button className="new-music" aria-label="Zložiť hudbu" icon={<Music />} onClick={onMusic} title="Žáner, nálada, tempo, nástroje aj vlastné slová. Doterajšia hudba ostane v zozname.">
                Zložiť novú
              </Button>
            )}
            <button type="button" className="more" aria-expanded={more} aria-controls="more-wishes" onClick={() => showMore(!more)}>
              Viac možností
              <ChevronDown />
            </button>
            <Button
              tone={byAi ? 'ai' : 'main'}
              data-help="make"
              icon={<Sparkles />}
              onClick={onMake}
              disabled={busy || shots.length === 0 || !(wish.seconds >= 5 && wish.seconds <= 600)}
              title={byAi ? `Film zloží ${roleText(card, card?.crew.director) || 'AI'}` : undefined}
            >
              {waiting ? 'Čaká na hudbu…' : busy ? 'Skladá film…' : film.clips.length > 0 ? t.remakeFilm : t.makeFilm}
            </Button>
          </div>
          {more && (
            <div className="make-bar" id="more-wishes" role="group" aria-label="Viac možností">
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
              {wish.title.trim() !== '' && (
                <label className="field row" title="Čo sa okolo názvu nakreslí. Ukážky sú v Štúdiu pod Nápisy.">
                  <span>Vzhľad titulku</span>
                  <select value={wish.decor ?? ''} onChange={(e) => onWish({ ...wish, decor: (e.target.value || null) as TitleDecor | null })}>
                    <option value="">Podľa štýlu</option>
                    {DECORATED.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.text}
                      </option>
                    ))}
                  </select>
                </label>
              )}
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
            </div>
          )}
        </div>
      </Row>
    </section>
  );
}
