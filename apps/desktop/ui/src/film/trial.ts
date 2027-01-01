// Things of the library: a click shows one in the big player, a drag puts it
// into the film. What is shown is a film of its own, so the real one stays as
// it is.

import type { Clock } from '../player/clock.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { clipOf } from './edit.ts';
import { nearestCut } from './effects.ts';
import type { Mix } from './engine.ts';
import { clipAt, edgesOf, filmFrames, placed, toFrames } from './model.ts';
import type { Film, FilmStyle, Rate, Shot, Video } from './model.ts';

type FindVideo = (id: number) => Video | undefined;

/** Where something is let go over the film. */
export interface Landing {
  frame: number;
  /** Before which clip a new one would lie. */
  gap: number;
  clip: string | null;
  /** The clip that begins at the nearest cut. */
  cut: string | null;
}

/** What it looks for in the film: a place between clips, a moment, a cut, a
 * clip, one of the ends, or the music. */
export type Lands = 'gap' | 'time' | 'cut' | 'clip' | 'start' | 'end' | 'music';

export interface Thing {
  /** The same thing has the same one, and no other has it. */
  key: string;
  name: string;
  picture?: string | undefined;
  lands: Lands;
  /** The clips it would change. */
  onto?: (landing: Landing) => string[];
  /** What the player shows; null when there is nothing to show it on. */
  look: () => Look | null | Promise<Look | null>;
  put: (landing: Landing) => void;
}

export interface Look {
  film: Film;
  /** The part of it that is shown, all of it when nothing is said. */
  from?: number;
  to?: number;
  /** Where it begins to play. */
  start?: number;
  /** A video the film does not have. */
  video?: Video;
  /** Something that is only heard. */
  sound?: { url: string | null; wave: number[] };
}

/** What the player shows instead of the film. */
export interface Trial extends Pick<Look, 'video'> {
  thing: Thing;
  film: Film;
  clock: Clock;
  from: number;
  to: number;
  mix: Mix | null;
  /** Loudness of something that is only heard. */
  wave: number[] | null;
}

/** Between which clips something may lie: not before the opening and not after
 * the closing. */
export function landingAt(film: Film, video: FindVideo, frame: number, gap?: number): Landing {
  const { intro, outro } = edgesOf(film, video);
  const wanted = gap ?? placed(film).filter((p) => p.at + p.clip.frames / 2 < frame).length;
  const at = Math.max(0, Math.min(filmFrames(film) - 1, Math.round(frame)));
  return {
    frame: at,
    gap: Math.max(intro.length, Math.min(film.clips.length - outro.length, wanted)),
    clip: clipAt(film, at)?.clip.id ?? null,
    cut: nearestCut(film, frame),
  };
}

/** The same for the place where the player stands: a new clip goes behind the
 * one that is seen. */
export const landingHere = (film: Film, video: FindVideo, frame: number) =>
  landingAt(film, video, frame, (clipAt(film, frame)?.index ?? -1) + 1);

/** Whether the film has a place for it at all. */
export function canLand(film: Film, { lands, onto }: Pick<Thing, 'lands' | 'onto'>, landing: Landing): boolean {
  if (lands === 'gap' || lands === 'music') return true;
  if (film.clips.length === 0) return false;
  if (lands === 'cut' && landing.cut === null) return false;
  return !onto || onto(landing).length > 0;
}

const PLAIN_STYLE: FilmStyle = {
  look: 'none',
  strength: 100,
  adjust: NO_ADJUST,
  grain: 0,
  vignette: 0,
  bars: 'none',
  fadeIn: 0,
  fadeOut: 0,
};
const nothing = (film: Film): Film => ({ ...film, clips: [], titles: [], graphics: [], sounds: [], music: null, style: PLAIN_STYLE });

/** The whole shot, as it was filmed. */
export const lookAtShot = (film: Film, shot: Shot, video: Video): Look => ({
  film: { ...nothing(film), clips: [clipOf(film, shot, video, Infinity)] },
});

const VIDEO: Rate = { num: 30, den: 1 };
/** No video of a film has this number. */
const OUTSIDE = -1;

/** A ready-made opening or closing, with its own sound. */
export function lookAtVideo(film: Film, name: string, role: Video['role'], url: string, long: number): Look {
  const frames = Math.max(1, Math.floor((long * VIDEO.num) / VIDEO.den));
  const video: Video = { id: OUTSIDE, name, role, rate: VIDEO, frames, width: 1920, height: 1080, url, filmed: null };
  const clip = clipOf(film, { id: '', video: OUTSIDE, from: 0, frames }, video, Infinity);
  return { film: { ...nothing(film), clips: [{ ...clip, shot: null }] }, video };
}

/** Music or a sound. It begins at `from` milliseconds. */
export const lookAtSound = (film: Film, item: { url: string | null; milliseconds: number; wave: number[] }, from = 0): Look => ({
  film: nothing(film),
  to: Math.max(1, toFrames(item.milliseconds / 1000, film.rate)),
  start: toFrames(Math.max(0, from) / 1000, film.rate),
  sound: { url: item.url, wave: item.wave },
});

/** Seconds of the clip before that are shown, too. */
const LEAD = 0.8;

/** A clip of a changed film: a part of it that is seen alone, or its `cut`
 * from right before the transition to a moment after it. */
export function lookAtClip(film: Film, id: string | null, cut = false): Look | null {
  const here = placed(film).find((p) => p.clip.id === id);
  if (!here) return null;
  const { clip, at } = here;
  const lead = toFrames(LEAD, film.rate);
  const alone = Math.min(clip.transitionFrames, clip.frames - 1);
  if (cut) return { film, from: Math.max(0, at - lead), to: at + Math.min(clip.frames, clip.transitionFrames + lead) };
  // Something at the end of a clip is seen with the cut it leads to.
  const part = clip.effectPart;
  if (part && part.from > 0) return { film, from: at + Math.max(alone, part.from - lead), to: Math.min(filmFrames(film), at + part.from + part.frames + lead) };
  // A shot that jumps ahead goes on in the next clips.
  const after = film.clips.slice(film.clips.indexOf(clip) + 1);
  const other = after.findIndex((c) => c.shot !== clip.shot || c.transitionFrames > 0);
  const jumps = other < 0 ? after : after.slice(0, other);
  const whole = jumps.reduce((sum, c) => sum + c.frames, clip.frames);
  return { film, from: at + alone, to: at + Math.min(whole, jumps.length > 0 ? lead * 8 : alone + lead * 4) };
}
