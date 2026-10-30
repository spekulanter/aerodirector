// Quick Adjust "amount of transitions": turns a chosen amount into ordinary
// set_transition edits for the unprotected clips, so it is one undoable batch
// and never touches a clip the user made or protected.
import type { EditRequest, TimelineClip } from '../bindings.ts';

export type TransitionAmount = 'none' | 'some' | 'all';

export const TRANSITION_FRAMES = 24;

export const TRANSITION_AMOUNT_OPTIONS: { amount: TransitionAmount; label: string }[] = [
  { amount: 'none', label: 'None (hard cuts)' },
  { amount: 'some', label: 'Some (every second cut)' },
  { amount: 'all', label: 'All cuts' },
];

function targetFrames(amount: TransitionAmount, cutIndex: number): number {
  if (amount === 'none') return 0;
  if (amount === 'all') return TRANSITION_FRAMES;
  return cutIndex % 2 === 1 ? TRANSITION_FRAMES : 0;
}

// `cutIndex` counts the cuts in timeline order (the first clip has no cut).
// Only unprotected clips whose transition differs from the target are edited.
export function transitionRequests(
  clips: readonly TimelineClip[],
  amount: TransitionAmount,
): EditRequest[] {
  const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
  const requests: EditRequest[] = [];
  ordered.forEach((clip, index) => {
    if (index === 0 || clip.protected) return;
    const frames = targetFrames(amount, index);
    const kind = clip.transition_kind;
    if (clip.transition_in_frames === frames) return;
    requests.push({
      type: 'set_transition',
      clip_id: clip.clip_id,
      frames,
      kind: frames === 0 ? kind : 'fade',
    });
  });
  return requests;
}
