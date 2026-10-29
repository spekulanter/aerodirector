// Pure project statistics: summarises a ProjectState into user-visible counts
// and durations for display in the Studio toolbar or Inspector. Framework-free
// so it can be unit tested with `node --experimental-strip-types` (same
// convention as ./exportModel.ts and ./pinModel.ts).
import type { ProjectState, TimelineClip } from '../bindings';

export interface ProjectStats {
  clipCount: number;
  totalDurationFlicks: number;
  uniqueMediaCount: number;
  protectedClipCount: number;
  hasAudio: boolean;
}

const EMPTY: ProjectStats = {
  clipCount: 0,
  totalDurationFlicks: 0,
  uniqueMediaCount: 0,
  protectedClipCount: 0,
  hasAudio: false,
};

// Compute user-visible statistics from a project snapshot.
//
// totalDurationFlicks is the timeline span from the earliest clip start to the
// latest clip end — the wall-clock length the user sees on the timeline ruler,
// not the sum of individual clip durations (which would double-count gaps and
// overlaps). Returns zero when the timeline is empty.
//
// uniqueMediaCount counts distinct media_id values referenced by clips, so the
// user can see "5 clips from 3 source files" at a glance.
//
// hasAudio is true when any clip's source media has an audio track, letting the
// UI show an audio indicator without scanning the media list itself.
export function computeProjectStats(
  project: Pick<ProjectState, 'timeline' | 'media'> | null | undefined,
): ProjectStats {
  if (!project) return EMPTY;
  const clips = project.timeline.clips;
  if (clips.length === 0) return EMPTY;

  let minStart = Infinity;
  let maxEnd = -Infinity;
  const mediaIds = new Set<string>();
  let protectedCount = 0;
  let hasAudio = false;

  const mediaHasAudio = new Map<string, boolean>();
  for (const m of project.media) {
    mediaHasAudio.set(m.id, m.has_audio);
  }

  for (const clip of clips) {
    if (clip.sequence_start < minStart) minStart = clip.sequence_start;
    const end = clip.sequence_start + clip.duration;
    if (end > maxEnd) maxEnd = end;
    mediaIds.add(clip.media_id);
    if (clip.protected) protectedCount++;
    if (!hasAudio && mediaHasAudio.get(clip.media_id) === true) hasAudio = true;
  }

  return {
    clipCount: clips.length,
    totalDurationFlicks: maxEnd > minStart ? maxEnd - minStart : 0,
    uniqueMediaCount: mediaIds.size,
    protectedClipCount: protectedCount,
    hasAudio,
  };
}

// Format a clip count for display, e.g. "3 clips" or "1 clip".
export function formatClipCount(count: number): string {
  return count === 1 ? '1 clip' : `${count} clips`;
}

// Format a media reference count, e.g. "2 sources" or "1 source".
export function formatMediaCount(count: number): string {
  return count === 1 ? '1 source' : `${count} sources`;
}

// Build a one-line project summary, e.g. "5 clips · 2 sources · 00:00:10:00".
// Omits sections with zero values so an empty timeline renders as "".
export function formatProjectSummary(stats: ProjectStats, formatDuration: (flicks: number) => string): string {
  if (stats.clipCount === 0) return '';
  const parts: string[] = [formatClipCount(stats.clipCount)];
  if (stats.uniqueMediaCount > 0) parts.push(formatMediaCount(stats.uniqueMediaCount));
  if (stats.totalDurationFlicks > 0) parts.push(formatDuration(stats.totalDurationFlicks));
  return parts.join(' · ');
}
