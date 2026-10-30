// Quick Adjust "amount of transitions": turns a chosen amount into ordinary
// set_transition edits for the unprotected clips, so it is one undoable batch
// and never touches a clip the user made or protected.
import type { EditRequest, TimelineClip, TransitionKind } from '../bindings.ts';

export type TransitionAmount = 'none' | 'some' | 'all';

export const TRANSITION_FRAMES = 24;

export const TRANSITION_AMOUNT_OPTIONS: { amount: TransitionAmount; label: string }[] = [
  { amount: 'none', label: 'None (hard cuts)' },
  { amount: 'some', label: 'Some (every second cut)' },
  { amount: 'all', label: 'All cuts' },
];

function targetFrames(amount: TransitionAmount, cutIndex: number, frames: number): number {
  if (amount === 'none') return 0;
  if (amount === 'all') return frames;
  return cutIndex % 2 === 1 ? frames : 0;
}

/** Style of the transitions to set; the default is the plain 24-frame dissolve. */
export interface TransitionStyle {
  kind: TransitionKind;
  frames: number;
}

// `cutIndex` counts the cuts in timeline order (the first clip has no cut).
// Only unprotected clips whose transition differs from the target are edited.
export function transitionRequests(
  clips: readonly TimelineClip[],
  amount: TransitionAmount,
  style: TransitionStyle = { kind: 'fade', frames: TRANSITION_FRAMES },
): EditRequest[] {
  const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
  const requests: EditRequest[] = [];
  ordered.forEach((clip, index) => {
    if (index === 0 || clip.protected) return;
    const frames = targetFrames(amount, index, style.frames);
    if (clip.transition_in_frames === frames && (frames === 0 || clip.transition_kind === style.kind)) return;
    requests.push({
      type: 'set_transition',
      clip_id: clip.clip_id,
      frames,
      kind: frames === 0 ? clip.transition_kind : style.kind,
    });
  });
  return requests;
}
