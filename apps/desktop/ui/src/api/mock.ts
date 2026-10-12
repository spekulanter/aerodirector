import { EditRequest, MediaDescriptor, Rev, RevisionState, TimelineView, TimelineClip } from './types';

let revision = 0;
let clips: TimelineClip[] = [];

export function resetDemo(): void {
  revision = 0;
  clips = [];
}

export const mockMedia: MediaDescriptor[] = Array.from({ length: 6 }).map((_, i) => ({
  id: String(i + 1),
  original_path: `DJI_${String(i + 1).padStart(4, '0')}.MP4`,
  frame_rate: { num: 30000, den: 1001 },
  time_base: { num: 1, den: 30000 },
  frame_count: 1800,
  duration: { ticks: "1800000", time_base: { num: 1, den: 30000 } },
  resolution: { width: 3840, height: 2160 },
  has_audio: false,
}));

export async function listMedia(): Promise<MediaDescriptor[]> {
  await new Promise(r => setTimeout(r, 200));
  return mockMedia;
}

export async function importFiles(): Promise<void> {
  await new Promise(r => setTimeout(r, 500));
}

export async function getTimeline(): Promise<TimelineView> {
  return { clips };
}

export async function applyEdit(_expectedRevision: Rev, request: EditRequest): Promise<RevisionState> {
  await new Promise(r => setTimeout(r, 50));
  revision++;
  
  if (request.type === 'append') {
    clips.push({
      clip_id: request.clip_id,
      media_id: request.media_id,
      sequence_start: 0, // will be recomputed below
      duration: 1000000000,
      source_in: request.source_in,
      source_out: request.source_out,
    });
  } else if (request.type === 'delete') {
    clips = clips.filter(c => c.clip_id !== request.clip_id);
  } else if (request.type === 'split') {
    const clipIndex = clips.findIndex(c => c.clip_id === request.clip_id);
    if (clipIndex !== -1) {
        const clip = clips[clipIndex];
        const newClip = { ...clip, clip_id: request.right_clip_id };
        clips.splice(clipIndex + 1, 0, newClip);
    }
  } else if (request.type === 'ripple_delete') {
    // Basic mock implementation of ripple delete
    clips = clips.filter(c => !(c.sequence_start >= request.range.start && c.sequence_start < request.range.end));
  } else if (request.type === 'reorder') {
    // Positional reorder: move the clip to the target index in the ordered list.
    const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
    const fromIndex = ordered.findIndex(c => c.clip_id === request.clip_id);
    if (fromIndex !== -1 && request.to_index < ordered.length) {
      const [moving] = ordered.splice(fromIndex, 1);
      ordered.splice(request.to_index, 0, moving);
      clips = ordered;
    }
  }

  // Recompute sequence_start to keep contiguous
  let currentStart = 0;
  for (const clip of clips) {
    clip.sequence_start = currentStart;
    currentStart += clip.duration;
  }

  return { revision: String(revision), can_undo: true, can_redo: false };
}

export async function undo(): Promise<RevisionState> {
  revision++;
  return { revision: String(revision), can_undo: false, can_redo: true };
}

export async function redo(): Promise<RevisionState> {
  revision++;
  return { revision: String(revision), can_undo: true, can_redo: false };
}

export async function renderPreview(): Promise<string> {
  await new Promise(r => setTimeout(r, 1000));
  return 'ready';
}

export async function exportVideo(cb: (progress: number) => void): Promise<void> {
  for (let i = 0; i <= 100; i += 10) {
    cb(i);
    await new Promise(r => setTimeout(r, 100));
  }
}
