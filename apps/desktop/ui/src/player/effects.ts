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
/** A digital move inside the frame. */
export type Motion = (typeof MOTIONS)[number];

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
] as const;
/** Something that happens to the picture for the whole clip. */
export type Effect = (typeof EFFECTS)[number];

/** Part of the picture a slow move cuts off. */
const MOTION_CUT = 8 / 108;
/** How far the horizon tilts, in radians. */
const ROLL = 0.0611;

export interface Camera {
  motion: Motion;
  effect: Effect;
  /** How much of the clip has been shown, 0 to 1. */
  part: number;
  /** Seconds since the clip started. */
  seconds: number;
  /** Seconds since the last beat in the clip, null before the first. */
  beat: number | null;
}

export interface View {
  /** The visible part of the picture: left, top, width, height. */
  window: [number, number, number, number];
  /** How far the picture is turned, in radians. */
  turn: number;
}

/** What the digital camera sees. A preview the size of a stamp needs a
 * stronger move than the film: `times` says how much. */
export function view({ motion, effect, part, seconds, beat }: Camera, times = 1): View {
  const p = Math.min(1, Math.max(0, part));
  let cut = MOTION_CUT * times;
  let x = 0.5;
  let y = 0.5;
  let turn = 0;
  if (motion === 'none') cut = 0;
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
