import { EditRequest, MediaDescriptor, Rev, RevisionState, TimelineView, TimelineClip } from './types';

let revision = 0;
let clips: TimelineClip[] = [];
let nextClipId = 1;

export const mockMedia: MediaDescriptor[] = Array.from({ length: 6 }).map((_, i) => ({
  id: i + 1,
  original_path: `DJI_${String(i + 1).padStart(4, '0')}.MP4`,
  frame_rate: { num: 30000, den: 1001 },
  time_base: { num: 1, den: 30000 },
  frame_count: 1800,
  duration: { ticks: "1800000", time_base: { num: "1", den: "30000" } },
  resolution: { width: 3840, height: 2160 },
  has_audio: false,
}));

export async function listMedia(): Promise<MediaDescriptor[]> {
  await new Promise(r => setTimeout(r, 200));
  return mockMedia;
}

export async function importFiles(files: string[]): Promise<void> {
  await new Promise(r => setTimeout(r, 500));
}

export async function getTimeline(): Promise<TimelineView> {
  return { clips };
}

export async function applyEdit(expectedRevision: Rev, request: EditRequest): Promise<RevisionState> {
  await new Promise(r => setTimeout(r, 50));
  revision++;
  
  if (request.type === 'append') {
    clips.push({
      clip_id: request.clip_id,
      media_id: request.media_id,
      sequence_start: "0",
      duration: "1000000000",
      source_in: request.source_in,
      source_out: request.source_out,
    });
  } else if (request.type === 'delete') {
    clips = clips.filter(c => c.clip_id !== request.clip_id);
  } else if (request.type === 'split') {
    const clip = clips.find(c => c.clip_id === request.clip_id);
    if (clip) {
        const newClip = { ...clip, clip_id: request.right_clip_id };
        clips.push(newClip);
    }
  }

  return { revision, can_undo: true, can_redo: false };
}

export async function undo(expectedRevision: Rev): Promise<RevisionState> {
  revision++;
  return { revision, can_undo: false, can_redo: true };
}

export async function redo(expectedRevision: Rev): Promise<RevisionState> {
  revision++;
  return { revision, can_undo: true, can_redo: false };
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
