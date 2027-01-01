import type { ReactNode } from 'react';
import { Film as FilmIcon, Palette, SlidersHorizontal } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { NO_EDGE, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import { shotsText } from '../i18n/sk.ts';
import { clockText } from '../player/clock.ts';
import { FilmStrip } from './FilmStrip.tsx';
import { Styles } from './Styles.tsx';
import { setText } from './wish.ts';
import { genreOf, useMoreWishes, Wishes } from './Wishes.tsx';
import type { Making } from './Wishes.tsx';

/** One row under the picture, with its name in front so that nobody takes one
 * for another. */
function Row({ help, icon, name, about, children }: { help: string; icon: ReactNode; name: string; about: ReactNode; children: ReactNode }) {
  return (
    <div className="make-row" data-help={help}>
      <header>
        <h2>
          {icon}
          {name}
        </h2>
        <div className="row-about">{about}</div>
      </header>
      {children}
    </div>
  );
}

/** Everything below the picture in the quick mode: the style, the film it makes
 * and the one button. `onStyles` shows all styles large; without it they are
 * there already. */
export function MakePanel({ onStyles, ...making }: Making & { onStyles: (() => void) | null }) {
  const { film, length: frames, genres } = useFilm();
  const { wish, onWish, onTeach } = making;
  const edges = useEdges();
  const edgeSet = (edge: Edge) => (wish[edge] ?? edges[edge]) !== NO_EDGE;
  const [more, showMore] = useMoreWishes();
  return (
    <section className="make" aria-label="Rýchly strih">
      {onStyles && (
        <Row
          help="styles"
          icon={<Palette />}
          name="Štýl"
          about={
            <button type="button" className="link" onClick={onStyles}>
              Ukázať všetky
            </button>
          }
        >
          <Styles value={wish.template} suits={genreOf(wish, genres)?.templates ?? []} onChange={(template) => onWish({ ...wish, template })} onTeach={onTeach} />
        </Row>
      )}
      <Row
        help="strip"
        icon={<FilmIcon />}
        name="Film"
        about={film.clips.length > 0 ? `${shotsText(film.clips.length)}, ${clockText(frames, film.rate)}` : 'Zatiaľ prázdny'}
      >
        <FilmStrip />
      </Row>
      <Row help="wishes" icon={<SlidersHorizontal />} name="Možnosti" about={more ? 'Meniť ich nemusíš' : setText(wish, edgeSet('intro'), edgeSet('outro'))}>
        <Wishes {...making} more={more} onMore={showMore} />
      </Row>
    </section>
  );
}
