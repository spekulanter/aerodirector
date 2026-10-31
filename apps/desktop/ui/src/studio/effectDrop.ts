// Drag and drop of looks and transitions from the Effects panel onto the timeline.
import type { CreativeLook, TransitionKind } from '../bindings.ts';

export const MIME_LOOK = 'application/x-aero-look';
export const MIME_TRANSITION = 'application/x-aero-transition';

export type EffectPayload =
  | { kind: 'look'; value: CreativeLook }
  | { kind: 'transition'; value: TransitionKind };

export interface DropBox {
  clipId: string;
  left: number;
  width: number;
}

/** What is being dragged, from the type list alone (the data is hidden until drop). */
export function dragKind(types: readonly string[]): 'look' | 'transition' | null {
  if (types.includes(MIME_TRANSITION)) return 'transition';
  if (types.includes(MIME_LOOK)) return 'look';
  return null;
}

export function readPayload(getData: (type: string) => string): EffectPayload | null {
  const transition = getData(MIME_TRANSITION);
  if (transition) return { kind: 'transition', value: transition as TransitionKind };
  const look = getData(MIME_LOOK);
  if (look) return { kind: 'look', value: look as CreativeLook };
  return null;
}

/** The clip under the pointer, for a look. */
export function lookTarget(boxes: DropBox[], x: number): string | null {
  const hit = boxes.find((b) => x >= b.left && x < b.left + b.width);
  return hit?.clipId ?? null;
}

/**
 * The cut nearest to the pointer, for a transition: the transition belongs to
 * the clip after the cut. The start of the first clip is not a cut.
 */
export function transitionTarget(boxes: DropBox[], x: number): { clipId: string; boundaryX: number } | null {
  let best: { clipId: string; boundaryX: number; distance: number } | null = null;
  for (let i = 1; i < boxes.length; i++) {
    const boundaryX = boxes[i].left;
    const distance = Math.abs(x - boundaryX);
    if (best === null || distance < best.distance) best = { clipId: boxes[i].clipId, boundaryX, distance };
  }
  return best ? { clipId: best.clipId, boundaryX: best.boundaryX } : null;
}
