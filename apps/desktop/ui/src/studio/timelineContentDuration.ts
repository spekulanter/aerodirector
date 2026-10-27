import type { TimelineClip } from '../bindings';

/** Sum of all clip durations on the timeline (content time, excluding gaps). */
export function timelineContentDuration(clips: readonly TimelineClip[]): number {
  let total = 0;
  for (const clip of clips) {
    total += clip.duration;
  }
  return total;
}
