import type { TimelineClip } from '../bindings';

export type NavDirection = 'up' | 'down';

export interface NavigateClipResult {
  clipId: string;
  playhead: number;
}

// Keyboard clip navigation: Up/Down arrows jump the playhead to the start of
// the previous/next clip relative to the current playhead position and select
// that clip. Wraps around at timeline boundaries so repeated presses cycle
// through all clips without dead-ending.
export function navigateClip(
  clips: TimelineClip[],
  playhead: number,
  direction: NavDirection,
): NavigateClipResult | null {
  if (clips.length === 0) return null;
  const sorted = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
  // Find the clip containing the playhead (if any).
  const currentIndex = sorted.findIndex(
    (c) => playhead >= c.sequence_start && playhead < c.sequence_start + c.duration,
  );
  if (direction === 'up') {
    const targetIndex = currentIndex >= 0
      ? (currentIndex - 1 + sorted.length) % sorted.length
      : sorted.length - 1;
    return { clipId: sorted[targetIndex].clip_id, playhead: sorted[targetIndex].sequence_start };
  }
  if (currentIndex >= 0) {
    const targetIndex = (currentIndex + 1) % sorted.length;
    return { clipId: sorted[targetIndex].clip_id, playhead: sorted[targetIndex].sequence_start };
  }
  // Playhead is before all clips: wrap to first clip.
  return { clipId: sorted[0].clip_id, playhead: sorted[0].sequence_start };
}
