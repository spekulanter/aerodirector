// Ready-made effects. Each is only several settings of a clip at once, so
// everything it did can be seen and changed in the panel afterwards.

import { change, jumpCut, setSpeed } from './edit.ts';
import { edgesOf, placed, toFrames } from './model.ts';
import type { Clip, Film, Ramp, Video } from './model.ts';
import { EFFECTS, JOLTS } from '../player/effects.ts';
import type { Effect, Motion } from '../player/effects.ts';
import type { Transition } from '../player/transitions.ts';

export type RecipeId =
  | 'ramp'
  | 'throw'
  | 'punch'
  | 'through'
  | 'beat'
  | 'fly'
  | 'melt'
  | 'model'
  | 'sunny'
  | 'memory'
  | 'action'
  | 'turn'
  | 'stop'
  | 'calm'
  | 'reveal'
  | 'rush'
  | 'arrive'
  | 'flash'
  | 'chapter'
  | 'colour'
  | 'frame'
  | 'album'
  | 'inverse'
  | 'strips'
  | 'clouds'
  | 'page'
  | 'jump';

export interface Recipe {
  transition?: Transition;
  /** Length of the transition in seconds. */
  seconds?: number;
  motion?: Motion;
  effect?: Effect;
  percent?: number;
  ramp?: Ramp;
  /** The shot jumps ahead in its own video. */
  jumps?: boolean;
}

export const OFFERED_EFFECTS = EFFECTS.filter((effect) => !JOLTS.includes(effect));

export const RECIPES: Record<RecipeId, Recipe> = {
  ramp: { percent: 250, ramp: 'dip' },
  throw: { transition: 'whip_left', seconds: 0.5, percent: 150, ramp: 'slow_down' },
  punch: { transition: 'zoom_punch', seconds: 0.33 },
  through: { transition: 'zoom_through', seconds: 0.5, motion: 'push_in', percent: 150, ramp: 'speed_up' },
  beat: { transition: 'beat_zoom', seconds: 0.7 },
  fly: { transition: 'portal', seconds: 0.9, motion: 'push_in' },
  melt: { transition: 'zoom_blend', seconds: 1.1, motion: 'push_in', percent: 100, ramp: 'none' },
  model: { effect: 'miniature', percent: 200, ramp: 'none' },
  sunny: { transition: 'light_leak', seconds: 0.9, effect: 'sunlight' },
  memory: { transition: 'blur', seconds: 0.9, effect: 'dream', motion: 'push_in', percent: 100, ramp: 'none' },
  action: { transition: 'glitch', seconds: 0.4, percent: 150 },
  turn: { transition: 'spin', seconds: 0.5, motion: 'roll_right' },
  stop: { motion: 'push_in', ramp: 'freeze' },
  calm: { transition: 'dissolve', seconds: 1, motion: 'push_in', percent: 100, ramp: 'none' },
  reveal: { transition: 'fade_black', seconds: 1.2, motion: 'pull_out', percent: 100, ramp: 'none' },
  rush: { motion: 'push_in', percent: 200, ramp: 'speed_up' },
  arrive: { motion: 'none', percent: 200, ramp: 'slow_down' },
  flash: { transition: 'fade_white', seconds: 0.3, motion: 'push_in' },
  chapter: { transition: 'circle_open', seconds: 0.8, motion: 'pull_out' },
  colour: { effect: 'color_returns', motion: 'push_in', percent: 100, ramp: 'none' },
  frame: { effect: 'window', percent: 100, ramp: 'none' },
  album: { transition: 'snapshot', seconds: 0.9, motion: 'pull_out' },
  inverse: { transition: 'negative', seconds: 0.5, percent: 150, ramp: 'slow_down' },
  strips: { transition: 'slices', seconds: 0.7, percent: 150 },
  clouds: { transition: 'mist', seconds: 1.5, motion: 'push_in', percent: 100, ramp: 'none' },
  page: { transition: 'torn_paper', seconds: 0.8 },
  jump: { motion: 'none', ramp: 'none', jumps: true },
};

/** How long a transition takes when nobody said it, in seconds. */
const USUAL = 0.6;
const NATURAL: Partial<Record<Transition, number>> = {
  zoom_punch: 0.33,
  beat_zoom: 0.7,
  portal: 0.9,
  lens: 1.4,
  lens_close: 1.4,
  zoom_blend: 1,
  dissolve: 0.9,
  blur: 0.8,
  light_leak: 0.9,
  fade_black: 1,
  mist: 1.4,
  negative: 0.5,
  slices: 0.7,
  snapshot: 0.9,
  torn_paper: 0.8,
};
const naturally = (transition: Transition, film: Film) => toFrames(NATURAL[transition] ?? USUAL, film.rate);

/** How long a clip is black at its end, in seconds: a blink of nothing, and the
 * next cut hits. */
const BLACK = 0.64;

/** Give clips a recipe. The first clip of the film has nothing to come from,
 * so it gets everything but the transition. `beats` are the frames of the film
 * on which its music beats. */
export function applyRecipe(
  film: Film,
  ids: string[],
  recipe: Recipe,
  video: (id: number) => Video | undefined,
  beats: readonly number[] = [],
): Film {
  return ids.reduce((now, id) => {
    const clip = now.clips.find((c) => c.id === id);
    const source = clip && video(clip.video);
    if (!clip) return now;
    let next = now;
    if (recipe.percent !== undefined && source) next = setSpeed(next, id, recipe.percent, source);
    const values: Partial<Clip> = {};
    if (recipe.ramp !== undefined) values.ramp = recipe.ramp;
    if (recipe.motion !== undefined) values.motion = recipe.motion;
    if (recipe.effect !== undefined) values.effect = recipe.effect;
    if (recipe.effect === 'blackout') {
      const black = toFrames(BLACK, film.rate);
      values.effectPart = clip.frames > black ? { from: clip.frames - black, frames: black } : null;
    }
    if (recipe.transition !== undefined && next.clips[0]?.id !== id) {
      values.transition = recipe.transition;
      values.transitionFrames =
        recipe.transition === 'none'
          ? 0
          : recipe.seconds !== undefined
            ? toFrames(recipe.seconds, film.rate)
            : // A length the person chose stays, the usual one follows the kind.
              clip.transitionFrames > 0 && clip.transitionFrames !== naturally(clip.transition, film)
              ? clip.transitionFrames
              : naturally(recipe.transition, film);
    }
    next = change(next, id, values);
    return recipe.jumps && source ? jumpCut(next, id, source, beats) : next;
  }, film);
}

/** How long the transition into a clip may be, in frames: up to half of the
 * shorter clip. Null for the flight through the lens of a ready-made opening
 * or closing, whose picture goes with it. */
export function joinRange(film: Film, id: string, video: (id: number) => Video | undefined): { min: number; max: number } | null {
  const index = film.clips.findIndex((c) => c.id === id);
  const clip = film.clips[index];
  const before = film.clips[index - 1];
  if (!clip || !before) return null;
  const { intro, outro } = edgesOf(film, video);
  if (clip.transition.startsWith('lens') && [...intro, ...outro].some((c) => c.id === before.id || c.id === id)) return null;
  const min = 4;
  return { min, max: Math.max(min + 1, Math.floor(Math.min(clip.frames, before.frames) / 2)) };
}

/** The clip whose start is the cut nearest to `frame`. */
export function nearestCut(film: Film, frame: number): string | null {
  const cuts = placed(film).slice(1);
  if (cuts.length === 0) return null;
  return cuts.reduce((a, b) => (Math.abs(b.at - frame) < Math.abs(a.at - frame) ? b : a)).clip.id;
}

