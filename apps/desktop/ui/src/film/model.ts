// The film as the interface sees it. Positions and lengths on the timeline are
// whole frames of the film; positions in a video are whole frames of that
// video. Seconds appear only in texts.

import type { ColorAdjust, Look } from '../player/grade.ts';
import type { Motion, Transition } from '../player/stage.ts';

export interface Rate {
  num: number;
  den: number;
}

export type Role = 'opening' | 'build' | 'hero' | 'detail' | 'closing' | 'skip';

export type Move =
  | 'still'
  | 'pan_left'
  | 'pan_right'
  | 'tilt_up'
  | 'tilt_down'
  | 'push_in'
  | 'pull_out'
  | 'forward'
  | 'backward'
  | 'spin'
  | 'rise'
  | 'sink'
  | 'restless';

/** Filmed by the person, or a ready-made opening or closing with its own sound. */
export type VideoRole = 'footage' | 'intro' | 'outro';

export interface Video {
  id: number;
  name: string;
  role: VideoRole;
  rate: Rate;
  frames: number;
  width: number;
  height: number;
  /** Where the player gets it; null when only pictures exist. */
  url: string | null;
}

/** One usable part of a video. */
export interface Shot {
  id: string;
  video: number;
  from: number;
  frames: number;
  move: Move;
  /** 0 to 100, measured. */
  quality: number;
  problems: string[];
  /** 1 to 5 from the AI or the person, 0 when nobody rated it. */
  rating: number;
  role: Role | null;
  subject: string;
  /** From its start to its end. */
  pictures: string[];
}

export type Ramp = 'none' | 'speed_up' | 'slow_down';

export interface Clip {
  id: string;
  video: number;
  /** The shot it was taken from, when known. */
  shot: string | null;
  /** First frame in the video. */
  from: number;
  /** Length in the film. */
  frames: number;
  percent: number;
  ramp: Ramp;
  motion: Motion;
  transition: Transition;
  transitionFrames: number;
  look: Look;
  adjust: ColorAdjust;
  /** The person's own work; nothing automatic may change it. */
  protected: boolean;
}

export type TitleStyle = 'cinematic' | 'elegant' | 'bold' | 'caption';
/** How the letters arrive; `own` is the quiet way of the style. */
export type TitleAnimation = 'own' | 'typing' | 'letters' | 'words' | 'rise' | 'focus' | 'slam' | 'wipe';
export type TitlePlace = 'center' | 'lower_center' | 'lower_left' | 'upper_left';

export interface Title {
  id: string;
  text: string;
  subtitle: string;
  style: TitleStyle;
  place: TitlePlace;
  animation: TitleAnimation;
  at: number;
  frames: number;
  /** The person's own work. */
  protected: boolean;
}

export interface Track {
  file: string;
  url: string | null;
  bpm: number;
  milliseconds: number;
  /** Beats and bar starts in milliseconds of the track. */
  beats: number[];
  firstBar: number;
  /** The high point. */
  peak: number;
  /** Loudness from 0 to 100, evenly spread over the track. */
  wave: number[];
}

export interface FilmMusic {
  file: string;
  /** Where in the track the film starts. */
  start: number;
  volume: number;
}

export type Bars = 'none' | 'wide' | 'cinema';

export interface FilmStyle {
  look: Look;
  strength: number;
  adjust: ColorAdjust;
  grain: number;
  vignette: number;
  bars: Bars;
  fadeIn: number;
  fadeOut: number;
}

/** A ready-made opening or closing that can be put around the film. */
export interface Ready {
  id: string;
  name: string;
  about: string;
  role: 'intro' | 'outro';
  /** One the person added: addresses of its pictures and small video. */
  own: { pictures: string[]; preview: string; milliseconds: number; title: ReadyTitle | null } | null;
}

/** Where and when the film's name stands in an opening. */
export interface ReadyTitle {
  from_ms: number;
  place: TitlePlace;
}

export interface Film {
  name: string;
  rate: Rate;
  clips: Clip[];
  titles: Title[];
  music: FilmMusic | null;
  style: FilmStyle;
}

export interface TemplateAct {
  name: string;
  share: number;
  beats: number[];
  peak?: boolean;
}

export interface Template {
  id: string;
  name: string;
  about: string;
  look: Look;
  strength: number;
  bars: Bars;
  tempo: [number, number];
  acts: TemplateAct[];
}

export function filmFrames(film: Film): number {
  return film.clips.reduce((sum, c) => sum + c.frames, 0);
}

export interface Placed {
  clip: Clip;
  index: number;
  at: number;
}

export function placed(film: Film): Placed[] {
  let at = 0;
  return film.clips.map((clip, index) => {
    const here = { clip, index, at };
    at += clip.frames;
    return here;
  });
}

export interface Span {
  from: number;
  to: number;
}

/** Which clips at the edges are a ready-made opening and closing. */
export function edgesOf(film: Film, video: (id: number) => Video | undefined): { intro: Clip[]; outro: Clip[] } {
  const role = (c: Clip) => video(c.video)?.role ?? 'footage';
  const first = film.clips.findIndex((c) => role(c) !== 'intro');
  const intro = first < 0 ? film.clips : film.clips.slice(0, first);
  const last = film.clips.findLastIndex((c) => role(c) !== 'outro');
  return { intro, outro: film.clips.slice(Math.max(last + 1, intro.length)) };
}

/** Frames of the film with music under them: the opening and the closing have
 * their own sound. */
export function musicSpan(film: Film, video: (id: number) => Video | undefined): Span {
  const { intro, outro } = edgesOf(film, video);
  const long = (clips: Clip[]) => clips.reduce((sum, c) => sum + c.frames, 0);
  return { from: long(intro), to: filmFrames(film) - long(outro) };
}

/** The clip on screen at a frame of the film. */
export function clipAt(film: Film, frame: number): Placed | null {
  return placed(film).findLast((p) => p.at <= frame) ?? null;
}

/** Frame of the video shown `local` frames into the clip (may be fractional
 * while a ramp runs; the player seeks by time). */
export function sourceFrame(clip: Clip, local: number, film: Rate, video: Rate): number {
  const span = (clip.frames * clip.percent * video.num * film.den) / (100 * film.num * video.den);
  const u = clip.frames > 0 ? local / clip.frames : 0;
  if (clip.ramp === 'none' || u <= 0) return clip.from + span * Math.max(0, u);
  const k = clip.ramp === 'speed_up' ? 0.5 : -0.5;
  // After the out point a clip keeps its final speed.
  if (u > 1) return clip.from + span * (1 + (u - 1) * (1 + k));
  return clip.from + span * ((1 - k) * u + k * u * u);
}

/** Playback speed at that moment, 1 for normal. */
export function speedAt(clip: Clip, local: number): number {
  const k = clip.ramp === 'none' ? 0 : clip.ramp === 'speed_up' ? 0.5 : -0.5;
  const u = Math.min(1, Math.max(0, clip.frames > 0 ? local / clip.frames : 0));
  return (clip.percent / 100) * (1 - k + 2 * k * u);
}

export const seconds = (frames: number, rate: Rate) => (frames * rate.den) / rate.num;
export const toFrames = (value: number, rate: Rate) => Math.round((value * rate.num) / rate.den);
export const milliseconds = (frames: number, rate: Rate) => (frames * 1000 * rate.den) / rate.num;
