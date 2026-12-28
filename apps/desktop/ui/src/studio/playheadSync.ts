// Shared playhead between the timeline and the preview player. Both use the
// same clock in integer flicks: a transition runs from its cut, so the film is
// exactly as long as the timeline.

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
