// Pure timing model of the live preview. Times are flicks from the start of the
// film. A transition runs over the first frames of its clip while the clip
// before plays on past its own end, as in the rendered film.
import type { CreativeLook, TransitionKind } from '../bindings.ts';

export const FLICKS_PER_SECOND = 705_600_000;

export interface LiveClipInput {
  clip_id: string;
  media_id: string;
  sequence_start: number;
  duration: number;
  source_in: { num: string; den: string };
  speed_pct: number;
  transition_in_frames: number;
  transition_kind: TransitionKind;
  look?: CreativeLook;
}

export interface LiveEntry {
  index: number;
  clipId: string;
  mediaId: string;
  start: number;
  duration: number;
  /** Length of the blend with the previous clip, in flicks (0 = hard cut). */
  overlap: number;
  kind: TransitionKind;
  /** Source position of the first frame, in seconds. */
  sourceIn: number;
  /** Playback speed as a factor (1 = normal). */
  speed: number;
  look: CreativeLook;
}

export function buildSchedule(clips: LiveClipInput[], frameFlicks: number): LiveEntry[] {
  const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
  return ordered.map((clip, index) => {
    let overlap = 0;
    if (index > 0 && clip.transition_in_frames > 0) {
      overlap = Math.min(clip.transition_in_frames * frameFlicks, clip.duration);
    }
    return {
      index,
      clipId: clip.clip_id,
      mediaId: clip.media_id,
      start: clip.sequence_start,
      duration: clip.duration,
      overlap,
      kind: clip.transition_kind,
      sourceIn: Number(clip.source_in.num) / Number(clip.source_in.den),
      speed: clip.speed_pct / 100,
      look: clip.look ?? 'none',
    };
  });
}

export function scheduleDuration(entries: LiveEntry[]): number {
  return entries.reduce((end, e) => Math.max(end, e.start + e.duration), 0);
}

export interface Located {
  /** The clip on top: the later one while blending. */
  current: LiveEntry;
  /** The outgoing clip and blend progress (0..1) while two clips overlap. */
  blend: { outgoing: LiveEntry; progress: number } | null;
}

export function locate(entries: LiveEntry[], t: number): Located | null {
  if (entries.length === 0) return null;
  const time = Math.max(0, Math.min(t, scheduleDuration(entries) - 1));
  let current = entries[0];
  for (const e of entries) {
    if (e.start <= time) current = e;
  }
  if (current.overlap > 0 && time < current.start + current.overlap && current.index > 0) {
    return {
      current,
      blend: { outgoing: entries[current.index - 1], progress: (time - current.start) / current.overlap },
    };
  }
  return { current, blend: null };
}

/** Where a clip's own source should be at video time `t`, in seconds. */
export function sourceTimeAt(entry: LiveEntry, t: number): number {
  const local = Math.max(0, t - entry.start);
  return entry.sourceIn + (local / FLICKS_PER_SECOND) * entry.speed;
}
