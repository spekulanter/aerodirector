// Changes of the film, each from one whole film to the next. The film has no
// gaps: what comes after a clip follows it.

import { NO_ADJUST } from '../player/grade.ts';
import { filmFrames, placed } from './model.ts';
import type { Clip, Film, Shot, Title, Video } from './model.ts';

/** Shortest clip that can still be grabbed and seen. */
export const SHORTEST = 6;

function withClip(film: Film, id: string, change: (clip: Clip) => Clip): Film {
  return { ...film, clips: film.clips.map((c) => (c.id === id ? tidy(change(c)) : c)) };
}

/** A transition cannot be longer than its clip. */
function tidy(clip: Clip): Clip {
  const most = Math.floor(clip.frames / 2);
  return clip.transitionFrames > most ? { ...clip, transitionFrames: most } : clip;
}

/** Frames of the video that `frames` of the film use at this speed. */
export function usedFrames(film: Film, video: Video, frames: number, percent: number): number {
  return Math.ceil(
    (frames * percent * video.rate.num * film.rate.den) / (100 * film.rate.num * video.rate.den),
  );
}

/** Longest the clip can be when it starts where it starts now. */
export function longest(film: Film, clip: Clip, video: Video): number {
  return Math.floor(
    ((video.frames - clip.from) * 100 * film.rate.num * video.rate.den) /
      (clip.percent * video.rate.num * film.rate.den),
  );
}

export function nextId(film: Film): string {
  const numbers = [...film.clips, ...film.titles].map((c) => Number(c.id.slice(1)));
  return `c${Math.max(0, ...numbers) + 1}`;
}

/** Drag one edge by `by` frames of the film. */
export function trim(film: Film, id: string, edge: 'start' | 'end', by: number, video: Video): Film {
  return withClip(film, id, (clip) => {
    if (edge === 'end') {
      const frames = Math.min(longest(film, clip, video), Math.max(SHORTEST, clip.frames + by));
      return { ...clip, frames };
    }
    // The start moves in the video and the clip gets shorter or longer.
    const step = (film: Film, n: number) => usedFrames(film, video, Math.abs(n), clip.percent) * Math.sign(n);
    const least = -Math.floor(
      (clip.from * 100 * film.rate.num * video.rate.den) / (clip.percent * video.rate.num * film.rate.den),
    );
    const moved = Math.min(clip.frames - SHORTEST, Math.max(least, by));
    return { ...clip, from: Math.max(0, clip.from + step(film, moved)), frames: clip.frames - moved };
  });
}

/** Show another part of the video without changing the length. */
export function slip(film: Film, id: string, by: number, video: Video): Film {
  return withClip(film, id, (clip) => {
    const used = usedFrames(film, video, clip.frames, clip.percent);
    return { ...clip, from: Math.min(video.frames - used, Math.max(0, clip.from + by)) };
  });
}

export function move(film: Film, id: string, to: number): Film {
  const clip = film.clips.find((c) => c.id === id);
  if (!clip) return film;
  const rest = film.clips.filter((c) => c.id !== id);
  rest.splice(Math.min(rest.length, Math.max(0, to)), 0, clip);
  return { ...film, clips: firstWithoutTransition(rest) };
}

function firstWithoutTransition(clips: Clip[]): Clip[] {
  const [first, ...rest] = clips;
  if (!first || first.transitionFrames === 0) return clips;
  return [{ ...first, transition: 'none', transitionFrames: 0 }, ...rest];
}

export function remove(film: Film, ids: string[]): Film {
  return {
    ...film,
    clips: firstWithoutTransition(film.clips.filter((c) => !ids.includes(c.id))),
    titles: film.titles.filter((t) => !ids.includes(t.id)),
  };
}

/** Cut the clip under `frame` in two. Null when the cut is too near an edge. */
export function split(film: Film, frame: number, video: (id: number) => Video | undefined): Film | null {
  const here = placed(film).findLast((p) => p.at <= frame);
  if (!here) return null;
  const { clip, at, index } = here;
  const local = frame - at;
  const source = video(clip.video);
  if (!source || local < SHORTEST || clip.frames - local < SHORTEST) return null;
  const first = tidy({ ...clip, frames: local });
  const second: Clip = {
    ...clip,
    id: nextId(film),
    from: clip.from + usedFrames(film, source, local, clip.percent),
    frames: clip.frames - local,
    transition: 'none',
    transitionFrames: 0,
  };
  const clips = [...film.clips];
  clips.splice(index, 1, first, second);
  return { ...film, clips };
}

/** The middle of a shot as a clip of at most `most` frames. */
export function clipOf(film: Film, shot: Shot, video: Video, most: number): Clip {
  const room = Math.floor((shot.frames * film.rate.num * video.rate.den) / (video.rate.num * film.rate.den));
  const frames = Math.max(SHORTEST, Math.min(most, room));
  const spare = Math.max(0, shot.frames - usedFrames(film, video, frames, 100));
  return {
    id: nextId(film),
    video: shot.video,
    shot: shot.id,
    from: shot.from + Math.floor(spare / 2),
    frames,
    percent: 100,
    ramp: 'none',
    motion: 'none',
    transition: 'none',
    transitionFrames: 0,
    look: 'none',
    adjust: NO_ADJUST,
    protected: true,
  };
}

export function insert(film: Film, clip: Clip, at: number): Film {
  const clips = [...film.clips];
  clips.splice(Math.min(clips.length, Math.max(0, at)), 0, clip);
  return { ...film, clips };
}

/** Put another shot in place of a clip and keep its length where possible. */
export function replace(film: Film, id: string, shot: Shot, video: Video): Film {
  return withClip(film, id, (clip) => {
    const next = clipOf(film, shot, video, clip.frames);
    return {
      ...clip,
      video: next.video,
      shot: next.shot,
      from: next.from,
      frames: next.frames,
      percent: 100,
      ramp: 'none',
    };
  });
}

/** Another speed keeps the start and the part of the video, so the length changes. */
export function setSpeed(film: Film, id: string, percent: number, video: Video): Film {
  return withClip(film, id, (clip) => {
    const used = usedFrames(film, video, clip.frames, clip.percent);
    const frames = Math.floor(
      (used * 100 * film.rate.num * video.rate.den) / (percent * video.rate.num * film.rate.den),
    );
    return { ...clip, percent, frames: Math.max(SHORTEST, frames) };
  });
}

/** Slowest speed that still has a new picture for every frame of the film. */
export function slowest(film: Film, video: Video): number {
  return Math.min(
    100,
    Math.ceil((100 * film.rate.num * video.rate.den) / (video.rate.num * film.rate.den) / 5) * 5,
  );
}

export function change(film: Film, id: string, values: Partial<Clip>): Film {
  return withClip(film, id, (clip) => ({ ...clip, ...values }));
}

export function changeTitle(film: Film, id: string, values: Partial<Title>): Film {
  const end = filmFrames(film);
  return {
    ...film,
    titles: film.titles.map((t) => {
      if (t.id !== id) return t;
      const next = { ...t, ...values };
      const frames = Math.min(end, Math.max(15, next.frames));
      return { ...next, frames, at: Math.min(end - frames, Math.max(0, next.at)) };
    }),
  };
}

export function addTitle(film: Film, at: number): { film: Film; id: string } {
  const id = nextId(film);
  const frames = Math.min(filmFrames(film), Math.round((3.5 * film.rate.num) / film.rate.den));
  const title: Title = {
    id,
    text: 'Nový titulok',
    subtitle: '',
    style: 'cinematic',
    place: 'center',
    at: Math.max(0, Math.min(at, filmFrames(film) - frames)),
    frames,
  };
  return { film: { ...film, titles: [...film.titles, title] }, id };
}
