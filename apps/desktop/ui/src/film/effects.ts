// Ready-made effects. Each is only several settings of a clip at once, so
// everything it did can be seen and changed in the panel afterwards.

import { change, setSpeed } from './edit.ts';
import { placed, toFrames } from './model.ts';
import type { Clip, Film, Ramp, Video } from './model.ts';
import type { Motion } from '../player/stage.ts';
import type { Transition } from '../player/transitions.ts';

export type RecipeId = 'calm' | 'reveal' | 'rush' | 'arrive' | 'through' | 'flash' | 'sideways' | 'chapter';

export interface Recipe {
  transition?: Transition;
  /** Length of the transition in seconds. */
  seconds?: number;
  motion?: Motion;
  percent?: number;
  ramp?: Ramp;
}

export const RECIPES: Record<RecipeId, Recipe> = {
  calm: { transition: 'dissolve', seconds: 1, motion: 'push_in', percent: 100, ramp: 'none' },
  reveal: { transition: 'fade_black', seconds: 1.2, motion: 'pull_out', percent: 100, ramp: 'none' },
  rush: { motion: 'push_in', percent: 200, ramp: 'speed_up' },
  arrive: { motion: 'none', percent: 200, ramp: 'slow_down' },
  through: { transition: 'zoom_in', seconds: 0.5, motion: 'push_in', percent: 150, ramp: 'speed_up' },
  flash: { transition: 'fade_white', seconds: 0.3, motion: 'push_in' },
  sideways: { transition: 'smooth_left', seconds: 0.7, motion: 'drift_left' },
  chapter: { transition: 'circle_open', seconds: 0.8, motion: 'pull_out' },
};

/** Length a transition gets when it had none, in seconds. */
const USUAL = 0.6;

/** Give clips a recipe. The first clip of the film has nothing to come from,
 * so it gets everything but the transition. */
export function applyRecipe(
  film: Film,
  ids: string[],
  recipe: Recipe,
  video: (id: number) => Video | undefined,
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
    if (recipe.transition !== undefined && next.clips[0]?.id !== id) {
      values.transition = recipe.transition;
      values.transitionFrames =
        recipe.transition === 'none'
          ? 0
          : recipe.seconds !== undefined
            ? toFrames(recipe.seconds, film.rate)
            : clip.transitionFrames || toFrames(USUAL, film.rate);
    }
    return change(next, id, values);
  }, film);
}

/** The clip whose start is the cut nearest to `frame`. */
export function nearestCut(film: Film, frame: number): string | null {
  const cuts = placed(film).slice(1);
  if (cuts.length === 0) return null;
  return cuts.reduce((a, b) => (Math.abs(b.at - frame) < Math.abs(a.at - frame) ? b : a)).clip.id;
}

