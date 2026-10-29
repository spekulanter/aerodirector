import type { TimelineClip } from '../bindings';

// Timeline content duration = distance from sequence origin to the furthest
// clip end. An empty timeline has zero duration.
export function timelineContentDuration(clips: TimelineClip[]): number {
  if (clips.length === 0) return 0;
  let maxEnd = 0;
  for (const clip of clips) {
    const end = clip.sequence_start + clip.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}
