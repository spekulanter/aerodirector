// Shared playhead between the Timeline (sequence time) and the Preview player
// (rendered video time). Times are integer flicks. The rendered preview is
// shorter than the sequence by the length of each transition, because a
// transition overlaps the end of one clip with the start of the next, so the
// two clocks differ by the transition frames passed so far.

export type PlayheadSource = 'timeline' | 'player';
type Listener = (flicks: number, source: PlayheadSource) => void;

const listeners = new Set<Listener>();
let last = 0;

export function currentPlayhead(): number {
  return last;
}

export function publishPlayhead(flicks: number, source: PlayheadSource): void {
  last = flicks;
  for (const l of [...listeners]) l(flicks, source);
}

export function subscribePlayhead(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface ClipSpan {
  sequence_start: number;
  duration: number;
  transition_in_frames: number;
}

interface Boundary {
  /** Sequence time the clip starts at. */
  start: number;
  /** Transition length in flicks, already limited like the renderer does. */
  overlap: number;
}

/** Boundaries that shorten the rendered video, with their cumulative overlap. */
export function overlapBoundaries(clips: ClipSpan[], frameFlicks: number): Array<Boundary & { total: number }> {
  const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
  const out: Array<Boundary & { total: number }> = [];
  let total = 0;
  ordered.forEach((clip, i) => {
    if (i === 0 || clip.transition_in_frames <= 0) return;
    const prev = ordered[i - 1];
    const limit = Math.min(prev.duration, clip.duration);
    const overlap = Math.min(clip.transition_in_frames * frameFlicks, limit);
    total += overlap;
    out.push({ start: clip.sequence_start, overlap, total });
  });
  return out;
}

/** Sequence time to the time in the rendered (shorter) video. */
export function sequenceToVideo(seq: number, clips: ClipSpan[], frameFlicks: number): number {
  let cut = 0;
  for (const b of overlapBoundaries(clips, frameFlicks)) {
    if (b.start <= seq) cut = b.total;
  }
  return Math.max(0, seq - cut);
}

/**
 * Time in the rendered video back to sequence time. While two clips blend, the
 * video shows both at once; the playhead stays on the earlier clip until the
 * blend is over, then continues on the later one.
 */
export function videoToSequence(video: number, clips: ClipSpan[], frameFlicks: number): number {
  let add = 0;
  for (const b of overlapBoundaries(clips, frameFlicks)) {
    if (video >= b.start - b.total + b.overlap) add = b.total;
  }
  return video + add;
}
