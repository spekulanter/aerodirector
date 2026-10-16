// Adjacent-clip selection for Timeline keyboard navigation.
// Pure: computes the next selected clip_id from the current state; never mutates.
import type { TimelineClip } from '../bindings.ts';

export type ClipSelectDirection = 'left' | 'right';

/// Return the clip_id of the adjacent clip in the given direction, ordered by
/// sequence_start. Returns null when there are no clips or the navigation
/// reaches an edge (leftmost clip going left, rightmost going right).
///
/// - No selection + left  → first clip
/// - No selection + right → last clip
/// - Selected + left      → clip immediately before (by sequence_start), or null at edge
/// - Selected + right     → clip immediately after  (by sequence_start), or null at edge
export function selectAdjacentClip(
  clips: readonly TimelineClip[],
  selectedId: string | null,
  direction: ClipSelectDirection,
): string | null {
  if (clips.length === 0) return null;

  const sorted = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);

  if (selectedId === null) {
    return direction === 'left' ? sorted[0].clip_id : sorted[sorted.length - 1].clip_id;
  }

  const idx = sorted.findIndex((c) => c.clip_id === selectedId);
  if (idx === -1) {
    return direction === 'left' ? sorted[0].clip_id : sorted[sorted.length - 1].clip_id;
  }

  if (direction === 'left') {
    return idx > 0 ? sorted[idx - 1].clip_id : null;
  }
  return idx < sorted.length - 1 ? sorted[idx + 1].clip_id : null;
}
