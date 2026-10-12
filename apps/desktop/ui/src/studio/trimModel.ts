// Trim decision: compute the EditRequest for a frame-precision trim of the
// selected clip's In or Out edge. Pure — no side effects, no React.
// Same pattern as reorderModel.ts.
import type { EditRequest, TimelineClip } from '../bindings.ts';

export type TrimEdge = 'in' | 'out';

export type TrimAction =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; request: EditRequest };

export interface TrimInput {
  clips: readonly TimelineClip[];
  selectedId: string | null;
  edge: TrimEdge;
  extend: boolean;
  busy: boolean;
  grid: bigint | null;
}

/// Map a physical keyboard event to a trim edge + extend flag.
/// Uses `e.code` (physical key) rather than `e.key` (produced character) so
/// that Shift+[ / Shift+] work on US layouts where they produce `{` / `}`.
/// Returns null for non-trim keys.
export function trimFromKeyEvent(code: string, shiftKey: boolean): { edge: TrimEdge; extend: boolean } | null {
  if (code === 'BracketLeft') return { edge: 'in', extend: shiftKey };
  if (code === 'BracketRight') return { edge: 'out', extend: shiftKey };
  return null;
}

/// Compute the trim request for ±1 frame at the selected clip's edge.
/// Shift (extend) reverses the direction: instead of trimming 1 frame away,
/// it adds 1 frame back. The delta is clamped so the clip never shrinks
/// below one frame. Grow bounds are validated by the backend (source media).
export function trimAction({ clips, selectedId, edge, extend, busy, grid }: TrimInput): TrimAction {
  const label = edge === 'in' ? 'Trim in' : 'Trim out';

  if (grid === null) {
    return { kind: 'disabled', label, reason: 'Timeline grid is not ready yet.' };
  }
  if (busy) {
    return { kind: 'disabled', label, reason: 'Another edit is in progress.' };
  }
  if (selectedId === null) {
    return { kind: 'disabled', label, reason: 'Select a clip first.' };
  }

  const selectedClip = clips.find((c) => c.clip_id === selectedId);
  if (!selectedClip) {
    return { kind: 'disabled', label, reason: 'Selected clip is not on the timeline.' };
  }

  // ±1 frame in sequence flicks.
  const step = Number(grid);

  // Plain: trim 1 frame away at that edge.
  // Shift (extend): reverse — add 1 frame back.
  //
  // Delta sign convention (matches the Rust Command::TrimClip handler):
  //   Edge::In  positive delta → shrink (advance in-point)
  //   Edge::In  negative delta → grow  (retreat in-point)
  //   Edge::Out positive delta → grow  (extend out-point)
  //   Edge::Out negative delta → shrink (retreat out-point)
  const shrink = edge === 'in' ? step : -step;
  let delta = extend ? -shrink : shrink;

  // Clamp shrink so the clip never goes below one frame (grid) duration.
  const minDuration = step;
  if (delta > 0 && edge === 'in') {
    // In-edge shrink: new duration = duration - delta
    const maxDelta = selectedClip.duration - minDuration;
    if (maxDelta <= 0) {
      return { kind: 'disabled', label, reason: 'Clip is already at minimum duration.' };
    }
    if (delta > maxDelta) delta = maxDelta;
  } else if (delta < 0 && edge === 'out') {
    // Out-edge shrink: new duration = duration + delta (delta is negative)
    const maxShrink = selectedClip.duration - minDuration;
    if (maxShrink <= 0) {
      return { kind: 'disabled', label, reason: 'Clip is already at minimum duration.' };
    }
    if (-delta > maxShrink) delta = -maxShrink;
  }

  return {
    kind: 'ready',
    label,
    request: { type: 'trim', clip_id: selectedClip.clip_id, edge, delta },
  };
}
