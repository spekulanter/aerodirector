// The manual timeline's single "one frame": the step the `,`/`.` playhead keys,
// the `[`/`]` trims, mouse snapping and every timecode readout share. It comes
// from the project's sequence rate via the same authoritative helper the pin
// panel uses (gridForRate), never from the clip boundaries: the gcd of starts and
// durations is always a whole multiple of the frame grid, so ±1f could move the
// playhead by the entire clip and trims/splits would reject as empty/off-boundary.
// With no authoritative rate the frame-quantised actions are gated with a clear
// reason instead of a guessed value; non-frame actions (select, delete, undo) stay
// available. The browser demo has no host rate, so its model-derived grid is the
// intentional, coherent fallback there only.
import type { FrameRate, TimelineClip } from '../bindings.ts';
import { deriveGridFlicks } from '../api/time.ts';
import { FRAME_GRID_UNKNOWN, frameGridNotice, gridForRate, isKnownFrameGrid } from './pinModel.ts';

// An empty demo timeline has no lattice yet to derive a coherent grid from.
const DEMO_GRID_UNAVAILABLE =
  'Add clips to the timeline before stepping, trimming or splitting by frame.';

export type ManualGrid =
  // Native, authoritative rate known: the true one-frame size in flicks.
  | { readonly kind: 'authoritative'; readonly grid: bigint; readonly notice: null }
  // Browser demo with clips: model-derived grid, coherent with the mock timeline.
  | { readonly kind: 'demo'; readonly grid: bigint; readonly notice: null }
  // Rate unknown/loading/failed, or an empty demo timeline: no grid, so
  // frame-dependent editing is gated with the reason. Never a guessed value.
  | { readonly kind: 'unavailable'; readonly grid: null; readonly notice: string };

export interface ManualGridInput {
  readonly mode: 'native' | 'demo';
  readonly sequenceRate: FrameRate | null;
  readonly sequenceRateStatus: 'none' | 'loading' | 'known' | 'failed';
  readonly sequenceRateError: string | null;
  readonly clips: readonly TimelineClip[];
}

// Resolves the one authoritative frame grid for the manual timeline, reusing the
// pin panel's rate helpers so there is a single source of "one frame" per screen.
export function resolveManualGrid(input: ManualGridInput): ManualGrid {
  if (input.mode === 'demo') {
    const grid = deriveGridFlicks(input.clips);
    return isKnownFrameGrid(grid)
      ? { kind: 'demo', grid, notice: null }
      : { kind: 'unavailable', grid: null, notice: DEMO_GRID_UNAVAILABLE };
  }
  const grid = gridForRate(input.sequenceRate);
  return isKnownFrameGrid(grid)
    ? { kind: 'authoritative', grid, notice: null }
    : { kind: 'unavailable', grid: null, notice: frameGridNotice(input.sequenceRateStatus, input.sequenceRateError) ?? FRAME_GRID_UNKNOWN };
}
