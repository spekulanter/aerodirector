// The digital camera of a clip and what the beats of the music do to it. The
// numbers are those of the export (`crates/aero-render/src/effects.rs`).

import type { Rate } from '../film/model.ts';

export const MOTIONS = [
  'none',
  'push_in',
  'pull_out',
  'snap_in',
  'drift_left',
  'drift_right',
  'drift_up',
  'drift_down',
  'roll_left',
  'roll_right',
] as const;
/** The ready-made moves inside the frame. */
export type ReadyMotion = (typeof MOTIONS)[number];

export const WAYS = ['in', 'out', 'return', 'stay'] as const;
/** The camera goes to a place of the picture that somebody marked. */
export interface Closer {
  /** The middle of the marked part, 10000 is the whole picture. */
  spot: { x: number; y: number };
  /** How large the picture gets, in percent. */
  zoom: number;
  way: (typeof WAYS)[number];
  /** In a blink, not over the whole clip. */
  quick: boolean;
}
export const LEAST_ZOOM = 105;
export const MOST_ZOOM = 300;
export type Motion = ReadyMotion | { to: Closer };
export const closerOf = (motion: Motion): Closer | null => (typeof motion === 'string' ? null : motion.to);

const share = (v: number) => Math.min(1, Math.max(0, v));

/** The marked part: left, top and size, in shares of the picture. */
export function markedPart({ spot, zoom }: Closer): [number, number, number] {
  const wide = 100 / zoom;
  const start = (v: number) => share((v / 10_000 - wide / 2) / (1 - wide)) * (1 - wide);
  return [start(spot.x), start(spot.y), wide];
}

/** What both parts of a divided clip do, so that a marked place is reached once
 * and not twice. */
export function halves(motion: Motion): [Motion, Motion] {
  const to = closerOf(motion);
  if (!to || to.way === 'stay') return [motion, motion];
  const way = (name: Closer['way']): Motion => ({ to: { ...to, way: name } });
  if (to.way === 'in') return [motion, way('stay')];
  return to.way === 'out' ? [way('stay'), motion] : [way('in'), way('out')];
}

export const EFFECTS = [
  'none',
  'pulse',
  'shake',
  'color_returns',
  'window',
  'photo',
  'only_warm',
  'only_green',
  'only_blue',
  'miniature',
  'dream',
  'sunlight',
  'blackout',
] as const;
/** Something that happens to the picture, for the whole clip or a part of it. */
export type Effect = (typeof EFFECTS)[number];

/** Effects that make the picture jump on every beat look like a fault. Films
 * that have one still play, but nobody is offered them. */
export const JOLTS: Effect[] = ['pulse', 'shake'];
/** Whether it can be seen in a part of a clip only. */
export const hasPart = (effect: Effect) => effect !== 'none' && !JOLTS.includes(effect);

export interface EffectNow {
  /** How much of the effect is over, 0 to 1, and for how many seconds it runs. */
  part: number;
  seconds: number;
  /** 0 is the plain picture. */
  strength: number;
}

/** Frames in which an effect comes, or goes, inside a clip. The export has the
 * same in `Part`. */
export const softFrames = (frames: number, rate: Rate) =>
  Math.max(1, Math.min(Math.floor((rate.num * 2) / (rate.den * 5)), Math.floor(frames / 3)));

/** The effect in frame `local` of a clip that has `frames` and is seen for
 * `all`, with those under the next transition. */
export function effectNow(stretch: { from: number; frames: number } | null, local: number, frames: number, all: number, rate: Rate): EffectNow {
  const from = stretch?.from ?? 0;
  const end = from + (stretch?.frames ?? frames);
  const to = end < frames ? end : all;
  const soft = softFrames(to - from, rate);
  const since = local - from;
  const comes = from > 0 ? share(since / soft) : 1;
  const goes = to < all ? share((to - local) / soft) : 1;
  const shown = Math.min(to - from - 1, Math.max(0, since));
  return { part: shown / Math.max(1, to - from - 1), seconds: (shown * rate.den) / rate.num, strength: Math.min(comes, goes) };
}

/** Part of the picture a slow move cuts off. */
const MOTION_CUT = 8 / 108;
/** How far the horizon tilts, in radians. */
const ROLL = 0.0611;

export interface Camera {
  motion: Motion;
  effect: Effect;
  /** How much of the clip has been shown, 0 to 1. */
  part: number;
  /** Seconds since the clip started, and how many it has. */
  seconds: number;
  length: number;
  /** Seconds since the last beat in the clip, null before the first. */
  beat: number | null;
}

export interface View {
  /** The visible part of the picture: left, top, width, height. */
  window: [number, number, number, number];
  /** How far the picture is turned, in radians. */
  turn: number;
}

/** Seconds of a quick way to a marked place. */
const QUICK = 0.7;

/** How near a marked place the camera is: 0 shows everything, 1 the place. */
function nearness({ way, quick }: Closer, p: number, length: number): number {
  const q = Math.min(0.3, QUICK / Math.max(0.01, length));
  const go = (from: number, to: number) => {
    const u = share((p - from) / (to - from));
    return u * u * (3 - 2 * u);
  };
  if (way === 'stay') return 1;
  if (way === 'in') return quick ? go(0, q) : go(0, 1);
  if (way === 'out') return 1 - (quick ? go(0.35, 0.35 + q) : go(0, 1));
  return quick ? go(0.15, 0.15 + q) * (1 - go(0.85 - q, 0.85)) : go(0, 0.4) * (1 - go(0.6, 1));
}

/** What the digital camera sees. A preview the size of a stamp needs a
 * stronger move than the film: `times` says how much. */
export function view({ motion, effect, part, seconds, length, beat }: Camera, times = 1): View {
  const p = Math.min(1, Math.max(0, part));
  let cut = MOTION_CUT * times;
  let x = 0.5;
  let y = 0.5;
  let turn = 0;
  if (typeof motion !== 'string') {
    const [left, top, wide] = markedPart(motion.to);
    cut = 1 - wide ** nearness(motion.to, p, length);
    x = left / (1 - wide);
    y = top / (1 - wide);
  } else if (motion === 'none') cut = 0;
  else if (motion === 'push_in') cut *= p;
  else if (motion === 'pull_out') cut *= 1 - p;
  else if (motion === 'drift_left') x = 1 - p;
  else if (motion === 'drift_right') x = p;
  else if (motion === 'drift_up') y = 1 - p;
  else if (motion === 'drift_down') y = p;
  else if (motion === 'snap_in') cut = Math.max(0.2, cut) * (1 - (1 - Math.min(seconds / 0.4, 1)) ** 3);
  else {
    const strong = Math.min(times, 2.4);
    cut = 0.1 * strong;
    turn = (motion === 'roll_left' ? 1 - 2 * p : 2 * p - 1) * ROLL * strong;
  }
  let aside = 0;
  let down = 0;
  if (effect === 'pulse') {
    const near = beat === null ? 0 : Math.exp(-6 * beat);
    cut = 1 - (1 - cut) / (1 + 0.07 * Math.min(times, 2) * near);
  } else if (effect === 'shake') {
    const strong = Math.min(times, 2);
    // The visible part shrinks around its own middle, so it has room on every
    // side even at the end of a move.
    const room = 0.03 * strong * (1 - cut);
    aside = room * (0.5 - x);
    down = room * (0.5 - y);
    cut += room;
    if (beat !== null) {
      const left = 0.012 * strong * Math.exp(-7 * beat);
      aside += left * Math.sin(69 * beat);
      down += left * Math.sin(50 * beat + 1);
    }
  }
  return { window: [cut * x + aside, cut * y + down, 1 - cut, 1 - cut], turn };
}

const perSecond = (tenths: number, rate: Rate) => Math.max(1, Math.ceil((tenths * rate.num) / (10 * rate.den)));

/** Frames of a clip on which something should happen: the beats of the music,
 * or every half second when there are none. */
export function hits(beats: readonly number[], first: number, frames: number, rate: Rate): number[] {
  const gap = perSecond(4, rate);
  const found: number[] = [];
  for (const beat of beats) {
    if (beat + 2 < first) continue;
    if (beat >= first + frames) break;
    const at = Math.max(0, beat - first);
    if (found.length === 0 || at >= found.at(-1)! + gap) found.push(at);
  }
  if (found.length === 0) for (let at = 0; at < frames; at += perSecond(5, rate)) found.push(at);
  return found;
}
