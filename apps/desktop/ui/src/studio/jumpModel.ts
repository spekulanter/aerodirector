// Jump-to-boundary: compute the playhead target when the user presses I (in)
// or O (out) with a clip selected. Pure — no DOM, no React, no side effects.
import type { TimelineClip } from '../bindings.ts';

export type JumpEdge = 'in' | 'out';

/// Return the flicks position for the given clip edge, or null when the
/// inputs are incomplete (no clip, unknown edge). The caller decides what
/// to do with null (typically: show a status message, no-op).
export function jumpTarget(edge: JumpEdge, clip: Pick<TimelineClip, 'sequence_start' | 'duration'> | null): number | null {
  if (!clip) return null;
  if (edge === 'in') return clip.sequence_start;
  if (edge === 'out') return clip.sequence_start + clip.duration;
  return null;
}
