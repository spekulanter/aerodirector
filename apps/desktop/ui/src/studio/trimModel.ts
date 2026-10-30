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
  /// Number of frames to trim per keystroke. Defaults to 1.
  /// Ctrl+bracket shortcuts use 5 for efficient rough-cut trimming.
  stepCount?: number;
}

/// Map a keyboard event to a trim edge + extend flag.
/// Checks only the produced character (e.key) — never the physical key (e.code).
/// This ensures unrelated characters produced by physical bracket keys on exotic
/// layouts can never trigger trim. Bracket characters work across all layouts:
/// - US QWERTY: [/] and Shift+{/}
/// - German: AltGr+8/9 produces [/]
/// - French AZERTY: AltGr+5/= produces [/]
/// Returns null for non-trim keys.
export function trimFromKeyEvent(shiftKey: boolean, key: string): { edge: TrimEdge; extend: boolean } | null {
  // Only the produced character matters — physical codes are irrelevant.
  let edge: TrimEdge;
  if (key === '[' || key === '{') {
    edge = 'in';
  } else if (key === ']' || key === '}') {
    edge = 'out';
  } else {
    return null;
  }

  // Extend (grow) when Shift is held OR when the produced character is the shifted variant
  const extend = shiftKey || key === '{' || key === '}';

  return { edge, extend };
}

/// Compute the trim request for ±N frames at the selected clip's edge.
/// Shift (extend) reverses the direction: instead of trimming frames away,
/// it adds frames back. The delta is clamped so the clip never shrinks
/// below one frame. Grow bounds are validated by the backend (source media).
/// stepCount (default 1) allows multi-frame trims — e.g. Ctrl+bracket for 5 frames.
export function trimAction({ clips, selectedId, edge, extend, busy, grid, stepCount = 1 }: TrimInput): TrimAction {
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
  // Protection only keeps automatic edits (One Tap, regeneration, AI) away from a
  // clip; the person editing by hand may always trim it.

  // ±N frames in sequence flicks (default 1, Ctrl+bracket uses 5).
  const step = Number(grid) * stepCount;

  // Plain: trim N frames away at that edge.
  // Shift (extend): reverse — add N frames back.
  //
  // Delta sign convention (matches the Rust Command::TrimClip handler):
  //   Edge::In  positive delta → shrink (advance in-point)
  //   Edge::In  negative delta → grow  (retreat in-point)
  //   Edge::Out positive delta → grow  (extend out-point)
  //   Edge::Out negative delta → shrink (retreat out-point)
  const shrink = edge === 'in' ? step : -step;
  let delta = extend ? -shrink : shrink;

  // Clamp shrink so the clip never goes below one frame (grid) duration.
  // minDuration is always 1 frame regardless of stepCount — it's the minimum
  // clip length, not the step size.
  const minDuration = Number(grid);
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
