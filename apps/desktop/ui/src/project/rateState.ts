// Pure authoritative sequence-rate state for the open project session. The host
// settings getter carries no project identity, so every lifecycle change (new,
// open, adopt, close, loss) takes a fresh generation and a response is applied
// only if it still belongs to the latest generation. Framework-free so races
// can be unit tested with `node --test`.
import type { FrameRate } from '../bindings.ts';

export type RateStatus = 'none' | 'loading' | 'known' | 'failed';

export interface RateState {
  gen: number; // generation of the latest applied event; older events are dropped
  status: RateStatus;
  rate: FrameRate | null; // non-null only while status === 'known'
  error: string | null; // non-null only while status === 'failed'
}

export const initialRate: RateState = { gen: 0, status: 'none', rate: null, error: null };

export type RateEvent =
  // Lifecycle change: no rate, or the real rate of a just-created project.
  | { type: 'reset'; gen: number; rate: FrameRate | null }
  // A getter read was issued for this generation.
  | { type: 'loading'; gen: number }
  | { type: 'loaded'; gen: number; rate: FrameRate }
  | { type: 'failed'; gen: number; error: string };

// Gens only ever increase at issue time, so state.gen is the newest generation
// seen. Anything older (a superseded session, a retry that lost the race) is a
// no-op: a late failure can never wipe a newer rate, a late success never
// resurrects an old session's rate.
export function rateReducer(state: RateState, event: RateEvent): RateState {
  if (event.gen < state.gen) return state;
  switch (event.type) {
    case 'reset':
      return event.rate === null
        ? { gen: event.gen, status: 'none', rate: null, error: null }
        : { gen: event.gen, status: 'known', rate: event.rate, error: null };
    case 'loading':
      return { gen: event.gen, status: 'loading', rate: null, error: null };
    case 'loaded':
      // Only a read that is still the pending one for its generation.
      return event.gen === state.gen && state.status === 'loading'
        ? { gen: event.gen, status: 'known', rate: event.rate, error: null }
        : state;
    case 'failed':
      return event.gen === state.gen && state.status === 'loading'
        ? { gen: event.gen, status: 'failed', rate: null, error: event.error }
        : state;
  }
}

// A retry is offered only after a failed read; never over a known/loading rate.
export function canRetry(state: RateState): boolean {
  return state.status === 'failed';
}

// Build a loading event that retries a failed rate read with a fresh generation
// counter. Returns null when the state is not retryable (not failed), so callers
// can forward the result directly to the reducer without a separate canRetry
// check. The generation is always state.gen + 1, which the reducer accepts
// because gens only ever increase at issue time.
export function retryRate(state: RateState): RateEvent | null {
  if (!canRetry(state)) return null;
  return { type: 'loading', gen: state.gen + 1 };
}
