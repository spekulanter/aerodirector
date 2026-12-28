import { useMemo, useState } from 'react';
import { Check, Plus, TriangleAlert } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Shot } from '../film/model.ts';
import { clipOf, insert } from '../film/edit.ts';
import { clipAt } from '../film/model.ts';
import { secondsText } from '../player/clock.ts';
import { Segment, Stars } from '../ui/parts.tsx';
import { moves, problems, shotsText, t, videosText } from '../i18n/sk.ts';

type Filter = 'best' | 'film' | 'all';

export const SHOT_DRAG = 'application/x-aerodirector-shot';

/** Rated shots first, then the measured quality. */
function byWorth(a: Shot, b: Shot): number {
  return b.rating - a.rating || b.quality - a.quality || a.video - b.video || a.from - b.from;
}

export function ShotTile({ shot, used, onAdd }: { shot: Shot; used: boolean; onAdd: () => void }) {
  const { rate, video } = useFilm();
  const [at, setAt] = useState(1);
  const own = video(shot.video);
  const about = shot.subject || moves[shot.move];
  return (
    <article
      className={`shot ${used ? 'used' : ''} ${shot.rating === 1 ? 'out' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(SHOT_DRAG, shot.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onMouseMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const part = (e.clientX - box.left) / box.width;
        setAt(Math.min(shot.pictures.length - 1, Math.max(0, Math.floor(part * shot.pictures.length))));
      }}
      onMouseLeave={() => setAt(1)}
    >
      <div className="shot-picture">
        {shot.pictures[at] && <img src={shot.pictures[at]} alt="" loading="lazy" draggable={false} />}
        {used && (
          <span className="shot-used">
            <Check /> vo filme
          </span>
        )}
        {shot.problems.length > 0 && (
          <span className="shot-problem" title={shot.problems.map((p) => problems[p] ?? p).join(', ')}>
            <TriangleAlert />
          </span>
        )}
        <span className="shot-length">{own && secondsText(shot.frames, own.rate)}</span>
        <button type="button" className="shot-add" onClick={onAdd} aria-label={`Pridať do filmu: ${about}`}>
          <Plus />
        </button>
      </div>
      <p title={about}>{about}</p>
      <Stars value={shot.rating} onChange={(stars) => rate(shot.id, stars)} />
    </article>
  );
}

export function ShotList() {
  const { shots, film, videos, video, apply, clock, select } = useFilm();
  const [filter, setFilter] = useState<Filter>('best');
  const used = useMemo(() => new Set(film.clips.map((c) => c.shot)), [film.clips]);
  const listed = useMemo(() => {
    const sorted = [...shots].sort(byWorth);
    if (filter === 'film') return sorted.filter((s) => used.has(s.id));
    if (filter === 'all') return shots;
    return sorted.filter((s) => s.rating !== 1 && s.quality >= 80).slice(0, 40);
  }, [shots, filter, used]);

  const add = (shot: Shot) => {
    const source = video(shot.video);
    if (!source) return;
    const here = clipAt(film, clock.frame);
    apply('Pridať záber', (f) => {
      const clip = clipOf(f, shot, source, Math.round((4 * f.rate.num) / f.rate.den));
      select(clip.id);
      return insert(f, clip, here ? here.index + 1 : 0);
    });
  };

  return (
    <section className="shots" aria-label={t.shots}>
      <header>
        <h2>{t.shots}</h2>
        <span>
          {shotsText(shots.length)}, {videosText(videos.length)}
        </span>
      </header>
      <Segment
        label="Ktoré zábery"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'best', text: t.best },
          { value: 'film', text: t.inFilm },
          { value: 'all', text: t.all },
        ]}
      />
      <div className="shots-grid">
        {listed.map((s) => (
          <ShotTile key={s.id} shot={s} used={used.has(s.id)} onAdd={() => add(s)} />
        ))}
      </div>
    </section>
  );
}
