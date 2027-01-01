// The film as the interface sees it. Positions and lengths on the timeline are
// whole frames of the film; positions in a video are whole frames of that
// video. Seconds appear only in texts.

import type { MusicFollow } from '../bindings.ts';
import type { ColorAdjust, Look } from '../player/grade.ts';
import type { Effect, Motion, Transition } from '../player/stage.ts';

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
  /** The day it was filmed, `YYYY-MM-DD`, when the drone knew. */
  filmed: string | null;
  /** The model of the drone, when the video says it. */
  drone?: string | null;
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

export const RAMPS = ['none', 'speed_up', 'slow_down', 'dip', 'surge', 'freeze'] as const;
/** The ready-made ways the speed changes inside a clip. */
export type ReadyRamp = (typeof RAMPS)[number];
/** Drawn by hand: how fast the clip is at nine evenly spaced moments, compared
 * with each other. Its percent stays the average. */
export interface OwnRamp {
  own: number[];
}
export type Ramp = ReadyRamp | OwnRamp;
export const isOwnRamp = (ramp: Ramp): ramp is OwnRamp => typeof ramp !== 'string';

/** A part of a clip, in frames of the film. */
export interface ClipStretch {
  from: number;
  frames: number;
}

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
  effect: Effect;
  /** The part of the clip with the effect, from its start; null for all of it. */
  effectPart: ClipStretch | null;
  transition: Transition;
  transitionFrames: number;
  look: Look;
  adjust: ColorAdjust;
  /** The person's own work; nothing automatic may change it. */
  protected: boolean;
}

/** The settings of a clip come in three parts. */
/** What the left side of the Studio offers. */
export type LibraryPart = 'shots' | 'styles' | 'music' | 'sounds' | 'accents' | 'titles' | 'graphics' | 'effects' | 'intros';

export type ClipPart = 'clip' | 'colour' | 'cut';

export type TitleStyle = 'cinematic' | 'elegant' | 'bold' | 'caption';
/** How the letters arrive; `own` is the quiet way of the style. */
export type TitleAnimation = 'own' | 'typing' | 'letters' | 'words' | 'rise' | 'focus' | 'slam' | 'wipe';
export type TitleColor = 'white' | 'gold' | 'coral' | 'sky' | 'mint' | 'red';
export type TitlePlace = 'center' | 'lower_center' | 'lower_left' | 'upper_left';

/** What is drawn around a title. */
export type TitleDecor = 'none' | 'lines' | 'frame' | 'ridge' | 'stamp' | 'calendar' | 'diary' | 'tag' | 'credits';
/** One row of closing credits. */
export interface TitleRow {
  name: string;
  value: string;
}

export interface Title {
  id: string;
  text: string;
  subtitle: string;
  style: TitleStyle;
  place: TitlePlace;
  /** Where somebody moved it, in ten-thousandths of the picture. */
  spot: Spot | null;
  decor: TitleDecor;
  /** A third short text, usually the day of filming. Only decorations have a
   * place for it. */
  note: string;
  /** Rows of the credits. */
  rows: TitleRow[];
  animation: TitleAnimation;
  /** Quiet keys are heard while `typing` writes the letters. */
  keys: boolean;
  /** Family name of a font on this computer; empty is the font of the style. */
  font: string;
  /** Percent of the usual size. */
  size: number;
  color: TitleColor;
  at: number;
  frames: number;
  /** The person's own work. */
  protected: boolean;
}

/** A title the person saved for every film, known by its text. */
export interface OwnTitle extends Omit<Title, 'id' | 'at' | 'frames' | 'protected'> {
  ms: number;
}

/** Brought by the person, or made for this or for another film. */
export type Origin = 'own' | 'this_film' | 'other_film';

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
  origin: Origin;
  /** When it came into the library, in seconds since 1970. */
  came: number;
}

export interface FilmMusic {
  file: string;
  /** Where in the track the film starts. */
  start: number;
  volume: number;
  shape: MusicShape;
}

/** From `at` on the music is this one, or silence. Milliseconds from where the
 * music of the film begins. */
export interface MusicPart {
  at: number;
  file: string | null;
  start: number;
  /** How long both are heard together. */
  blend: number;
  /** The app made this cut so that the music lasts as long as the film. It
   * belongs to the part before it. */
  joined?: boolean;
}

export interface VolumePoint {
  at: number;
  /** Tenths of a decibel, added to the volume of the music. */
  tenths: number;
}

/** What happens to the music in the course of the film. */
export interface MusicShape {
  parts: MusicPart[];
  volume: VolumePoint[];
  /** Where the music sounds as if from behind a wall. */
  muffled: Span[];
  /** Null leaves it to the app. */
  fadeIn: number | null;
  fadeOut: number | null;
  /** The music stays as it is when the film gets longer or shorter. */
  fixed?: boolean;
  /** What the engine goes by when it fits the music; handed back untouched. */
  follow?: MusicFollow | null;
}

/** Something that happens at a frame of a video, the air of a shot, or a
 * fixed time of the film. */
export type SoundPlace =
  | { kind: 'moment'; video: number; frame: number }
  | { kind: 'shot'; video: number; from: number; to: number }
  | { kind: 'film'; at: number; length: number }
  /** An accent on the cut at which this clip begins. */
  | { kind: 'cut'; clip: string; offset: number };

/** A sound under the film. Milliseconds, tenths of a decibel. */
export interface FilmSound {
  id: string;
  name: string;
  file: string;
  /** Length of the file. */
  whole: number;
  start: number;
  length: number;
  /** Where in the used part its moment is. */
  cue: number;
  place: SoundPlace;
  tenths: number;
  /** -100 left, 100 right. */
  side: number;
  fadeIn: number;
  fadeOut: number;
  /** How much quieter the music is under it. */
  duck: number;
  protected: boolean;
}

export const GRAPHICS = [
  'label',
  'pin',
  'beacon',
  'bubble',
  'arrow',
  'circle',
  'target',
  'box',
  'spotlight',
  'route',
  'area',
  'distance',
  'height',
  'bar',
  'counter',
  'viewfinder',
  'frame',
  'confetti',
  'progress',
] as const;
/** A moving graphic: marks in the picture first, then what stands on the
 * screen. */
export type GraphicKind = (typeof GRAPHICS)[number];

/** A place in the picture, in ten-thousandths of its width and height. */
export interface Spot {
  x: number;
  y: number;
}

/** Where the places are in one frame of the video. */
export interface GraphicKey {
  frame: number;
  spots: Spot[];
  /** How much bigger the place looks, in thousandths. */
  zoom: number;
}

/** With a part of a video, so it follows its shot, or at a fixed time of the
 * film in milliseconds. Without keys it stands still on the screen. */
export type GraphicPlace =
  | { kind: 'shot'; video: number; from: number; to: number; keys: GraphicKey[] }
  | { kind: 'film'; at: number; length: number };

export interface Graphic {
  id: string;
  kind: GraphicKind;
  text: string;
  subtitle: string;
  style: TitleStyle;
  font: string;
  /** Percent of the usual size. */
  size: number;
  color: TitleColor;
  /** Half the width of a circle or a light, in ten-thousandths of the picture. */
  reach: number;
  spots: Spot[];
  place: GraphicPlace;
  /** The person's own work. */
  protected: boolean;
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
  /** The one it shows; null for those the person added. */
  drone: Drone | null;
  /** The sizes a built-in one can be had in, the smaller one first. */
  sizes: ReadySize[];
  /** One the person added: addresses of its pictures and small video. */
  own: { pictures: string[]; preview: string; milliseconds: number; quality: Quality; title: ReadyTitle | null } | null;
  /** Its whole video, when it is on this computer. */
  file: string | null;
}

export type Drone = 'any' | 'mini3' | 'mini4' | 'mini5' | 'fimimini' | 'fimix8';

/** 2560 or 3840 points wide. */
export type Quality = '2k' | '4k';

export interface ReadySize {
  quality: Quality;
  bytes: number;
  /** Its video is on this computer. */
  here: boolean;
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
  sounds: FilmSound[];
  graphics: Graphic[];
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

/** A kind of new music and the styles of film that suit it. */
export interface Genre {
  id: string;
  name: string;
  about: string;
  tempo: [number, number];
  templates: string[];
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

/** The film without its opening and closing. Their ways in and out belong to
 * them: a change of the whole film leaves them alone. */
export function bodyOf(film: Film, video: (id: number) => Video | undefined): Clip[] {
  const { intro, outro } = edgesOf(film, video);
  return film.clips.slice(intro.length, film.clips.length - outro.length);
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

/** Speeds at evenly spaced moments of a clip, compared with each other. The
 * same as `SpeedRamp::speeds`. */
const SPEEDS: Partial<Record<ReadyRamp, readonly number[]>> = {
  speed_up: [50, 150],
  slow_down: [150, 50],
  dip: [160, 40, 160],
  surge: [40, 160, 40],
};
/** How much of the clip moves before it freezes. */
const FREEZE_MOVES = 0.7;

export const speedsOf = (ramp: Ramp): readonly number[] => (isOwnRamp(ramp) ? ramp.own : (SPEEDS[ramp] ?? []));

/** Speed after the part `u` of a clip, 1 is its average. */
function paceOf(speeds: readonly number[], u: number): number {
  const parts = speeds.length - 1;
  let sum = 0;
  for (let i = 0; i < parts; i += 1) sum += (speeds[i]! + speeds[i + 1]!) / 2;
  const at = Math.min(1, Math.max(0, u)) * parts;
  const i = Math.min(parts - 1, Math.floor(at));
  return ((speeds[i]! + (speeds[i + 1]! - speeds[i]!) * (at - i)) * parts) / sum;
}

/** Which part of its video a clip shows after the part `u` of its length. */
export function progress(ramp: Ramp, u: number): number {
  if (u <= 0) return 0;
  if (ramp === 'freeze') return Math.min(1, u / FREEZE_MOVES);
  const speeds = speedsOf(ramp);
  if (speeds.length < 2) return u;
  // After the out point a clip keeps its final speed.
  if (u > 1) return 1 + (u - 1) * paceOf(speeds, 1);
  const at = u * (speeds.length - 1);
  let seen = 0;
  let sum = 0;
  for (let i = 0; i + 1 < speeds.length; i += 1) {
    const [a, b] = [speeds[i]!, speeds[i + 1]!];
    const x = Math.min(1, Math.max(0, at - i));
    seen += 2 * a * x + (b - a) * x * x;
    sum += a + b;
  }
  return seen / sum;
}

/** Frame of the video shown `local` frames into the clip (may be fractional
 * while a ramp runs; the player seeks by time). */
export function sourceFrame(clip: Clip, local: number, film: Rate, video: Rate): number {
  const span = (clip.frames * clip.percent * video.num * film.den) / (100 * film.num * video.den);
  return clip.from + span * progress(clip.ramp, clip.frames > 0 ? local / clip.frames : 0);
}

/** Playback speed at that moment, 1 for normal and 0 for a frozen picture. */
export function speedAt(clip: Clip, local: number): number {
  const average = clip.percent / 100;
  const u = Math.min(1, Math.max(0, clip.frames > 0 ? local / clip.frames : 0));
  if (clip.ramp === 'freeze') return u < FREEZE_MOVES ? average / FREEZE_MOVES : 0;
  const speeds = speedsOf(clip.ramp);
  return speeds.length < 2 ? average : average * paceOf(speeds, u);
}

export const seconds = (frames: number, rate: Rate) => (frames * rate.den) / rate.num;
export const toFrames = (value: number, rate: Rate) => Math.round((value * rate.num) / rate.den);
export const milliseconds = (frames: number, rate: Rate) => (frames * 1000 * rate.den) / rate.num;
