// Browser demo adapter: keeps the legacy mock data explicitly separated from
// native execution. Nothing here is presented as a saved real project: file
// dialogs and disk persistence fail with a visible typed error.
import {
  applyEdit as mockApplyEdit,
  getTimeline,
  mockMedia,
  redo as mockRedo,
  resetDemo,
  undo as mockUndo,
} from './mock';
import type { EditRequest, FrameRate, MediaDescriptor, ProjectState, RevisionState } from '../bindings';
import { CommandError } from './adapter';

const demoMedia: MediaDescriptor[] = mockMedia.map((m) => ({
  id: m.id,
  original_path: m.original_path,
  proxy_path: m.proxy_path ?? null,
  frame_rate: m.frame_rate,
  time_base: m.time_base,
  frame_count: m.frame_count,
  duration: m.duration,
  resolution: m.resolution,
  has_audio: m.has_audio,
  dji_summary: (m.dji_summary as never) ?? null,
  srt_path: m.srt_path ?? null,
}));

let lastRevision: RevisionState = { revision: '0', can_undo: false, can_redo: false };

function demoState(): ProjectState {
  return {
    revision: lastRevision,
    timeline: { clips: [], pinned_ranges: [], source_rules: [] },
    media: demoMedia,
    project_path: 'demo://browser-only',
    dirty: true,
    thumbnails: [],
    background_music: null,
    look: 'none',
    missing_media: [],
  };
}

function notSimulated(action: string): never {
  throw new CommandError('demo_unsupported', `Browser demo: ${action} needs the native host (A0.4b+/A0.5b2).`);
}

export const demoApi = {
  mode: 'demo' as const,
  newProject: async (_frameRate: FrameRate, _width: number, _height: number): Promise<ProjectState> => {
    resetDemo();
    lastRevision = { revision: '0', can_undo: false, can_redo: false };
    return demoState();
  },
  openProject: (): Promise<ProjectState | null> => notSimulated('open project'),
  save: (): Promise<void> => notSimulated('save'),
  saveAs: (_defaultName: string): Promise<void> => notSimulated('save as'),
  closeProject: async (): Promise<void> => {},
  getState: async (): Promise<ProjectState> => ({
    ...demoState(),
    timeline: {
      clips: (await getTimeline()).clips.map((c) => ({ ...c, protected: false, muted: false, audio_gain_db: 0, audio_fade_in: 0, audio_fade_out: 0, transition_in_frames: 0, transition_kind: 'fade', speed_pct: 100 })),
      pinned_ranges: [],
      source_rules: [],
    },
  }),
  applyEdit: async (expectedRevision: string, request: EditRequest): Promise<string> => {
    if (
      request.type === 'trim' ||
      request.type === 'move' ||
      request.type === 'reorder' ||
      request.type === 'insert' ||
      request.type === 'set_protected' ||
      request.type === 'set_muted' ||
      request.type === 'set_pinned_range' ||
      request.type === 'set_source_rule' ||
      request.type === 'replace_source' ||
      request.type === 'set_speed' ||
      request.type === 'set_look' ||
      request.type === 'set_clip_look' ||
      request.type === 'set_audio_gain' ||
      request.type === 'set_audio_fade_in' ||
      request.type === 'set_audio_fade_out' ||
      request.type === 'set_background_music' ||
      request.type === 'set_transition'
    ) {
      notSimulated(`${request.type} edit`);
    }
    lastRevision = await mockApplyEdit(expectedRevision, request);
    return lastRevision.revision;
  },
  applyBatch: async (expectedRevision: string, requests: EditRequest[]): Promise<string> => {
    let revision = expectedRevision;
    for (const request of requests) {
      revision = await demoApi.applyEdit(revision, request);
    }
    return revision;
  },
  undo: async (_expectedRevision: string): Promise<string> => {
    lastRevision = await mockUndo();
    return lastRevision.revision;
  },
  redo: async (_expectedRevision: string): Promise<string> => {
    lastRevision = await mockRedo();
    return lastRevision.revision;
  },
};
