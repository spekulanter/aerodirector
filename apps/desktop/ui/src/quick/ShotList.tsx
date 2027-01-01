import { useMemo, useState } from 'react';
import { Check, FileVideo, FolderOpen, TriangleAlert } from 'lucide-react';
import { runningJobs, useFilm } from '../film/FilmProvider.tsx';
import type { Shot } from '../film/model.ts';
import { clipOf, insert } from '../film/edit.ts';
import { placed, toFrames } from '../film/model.ts';
import { lookAtShot } from '../film/trial.ts';
import type { Thing } from '../film/trial.ts';
import { secondsText } from '../player/clock.ts';
import { useThing } from '../ui/drag.tsx';
import { IconButton, Segment, Stars } from '../ui/parts.tsx';
import { moves, problems, shotsText, t, videosText } from '../i18n/sk.ts';

type Filter = 'best' | 'film' | 'all';
/** What the chosen filter shows. */
const SHOWS: Record<Filter, string> = {
  best: 'Najviac 40 najkrajších záberov z tvojich videí.',
  film: 'Zábery, ktoré už v tomto filme sú.',
  all: 'Všetky zábery z tvojich videí.',
};

/** Rated shots first, then the measured quality. */
function byWorth(a: Shot, b: Shot): number {
  return b.rating - a.rating || b.quality - a.quality || a.video - b.video || a.from - b.from;
}

/** Seconds of a shot that go into the film. */
const PART = 4;

function ShotTile({ shot, used }: { shot: Shot; used: boolean }) {
  const { film, desk, clock, rate, video, apply, select } = useFilm();
  const handle = useThing();
  const [at, setAt] = useState(1);
  const own = video(shot.video);
  const about = shot.subject || moves[shot.move];
  const thing: Thing = {
    key: `shot:${shot.id}`,
    name: about,
    picture: shot.pictures[at],
    lands: 'gap',
    look: () => (own ? lookAtShot(film, shot, own) : null),
    put: ({ gap }) => {
      if (!own) return;
      apply('Pridať záber', (f) => {
        const clip = clipOf(f, shot, own, toFrames(PART, f.rate));
        select(clip.id);
        return insert(f, clip, gap);
      });
      const there = placed(desk.film)[gap];
      if (there) clock.seek(there.at + Math.floor(there.clip.frames / 3));
    },
  };
  return (
    <article
      className={`shot ${used ? 'used' : ''} ${shot.rating === 1 ? 'out' : ''}`}
      onMouseMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const part = (e.clientX - box.left) / box.width;
        setAt(Math.min(shot.pictures.length - 1, Math.max(0, Math.floor(part * shot.pictures.length))));
      }}
      onMouseLeave={() => setAt(1)}
    >
      <button type="button" className="shot-picture" aria-label={`Záber: ${about}`} {...handle(thing)}>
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
      </button>
      <p title={about}>{about}</p>
      <Stars value={shot.rating} onChange={(stars) => rate(shot.id, stars)} />
    </article>
  );
}

export function ShotList({ onBring }: { onBring: (paths: string[]) => void }) {
  const { engine, shots, film, videos: all, analysing, jobs } = useFilm();
  const videos = all.filter((v) => v.role === 'footage');
  const bringing = runningJobs(jobs).some((job) => job.kind === 'Import');
  const [filter, setFilter] = useState<Filter>('best');
  const used = useMemo(() => new Set(film.clips.map((c) => c.shot)), [film.clips]);
  const listed = useMemo(() => {
    const sorted = [...shots].sort(byWorth);
    if (filter === 'film') return sorted.filter((s) => used.has(s.id));
    if (filter === 'all') return shots;
    return sorted.filter((s) => s.rating !== 1 && s.quality >= 80).slice(0, 40);
  }, [shots, filter, used]);

  return (
    <section className="shots" aria-label={t.shots} data-help="shots">
      <header>
        <h2>{t.shots}</h2>
        <span>
          {shotsText(shots.length)}, {videosText(videos.length)}
        </span>
        <IconButton name="Pridať videá" onClick={() => void engine.pickVideos().then(onBring)}>
          <FileVideo />
        </IconButton>
        <IconButton
          name="Pridať priečinok"
          onClick={() => void engine.pickFolder().then((folder) => onBring(folder ? [folder] : []))}
        >
          <FolderOpen />
        </IconButton>
      </header>
      <Segment
        label="Ktoré zábery"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'best', text: t.best, title: SHOWS.best },
          { value: 'film', text: t.inFilm, title: SHOWS.film },
          { value: 'all', text: t.all, title: SHOWS.all },
        ]}
      />
      {(bringing || analysing > 0) && (
        <p className="hint shots-news">
          {analysing > 0 ? `Hľadá zábery, ešte ${videosText(analysing)}.` : 'Pripravuje videá, zábery pribudnú samy.'}
        </p>
      )}
      {!bringing && analysing === 0 && videos.length === 0 && (
        <p className="hint shots-news">Potiahni sem videá alebo priečinok z dronu.</p>
      )}
      {shots.length > 0 && (
        <p className="hint shots-news">
          {filter === 'film' && listed.length === 0
            ? 'Vo filme zatiaľ nie je žiadny záber.'
            : `${SHOWS[filter]} Klikni a záber sa prehrá, do filmu ho potiahni myšou.`}
        </p>
      )}
      <div className="shots-grid">
        {listed.map((s) => (
          <ShotTile key={s.id} shot={s} used={used.has(s.id)} />
        ))}
      </div>
    </section>
  );
}
