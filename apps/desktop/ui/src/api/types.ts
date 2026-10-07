export type MediaId = string;
export type ClipId = string;
export type TrackId = string;
export type ProjectId = string;
export type Rev = string;

export interface ExactTime {
  num: string;
  den: string;
}

export type SeqTime = number; // integer flicks as number

// TODO(A0.4): replace with generated bindings
export interface ExactTimeRational {
  num: number;
  den: number;
}

export interface SrcTime {
  ticks: string;
  time_base: ExactTimeRational;
}

export type FrameRate = string; // e.g. "30000/1001", "30/1"

export interface Resolution {
  width: number;
  height: number;
}

export interface MediaDescriptor {
  id: MediaId;
  original_path: string;
  proxy_path?: string;
  frame_rate: ExactTimeRational;
  time_base: ExactTimeRational;
  frame_count: number;
  duration: SrcTime;
  resolution: Resolution;
  has_audio: boolean;
  dji_summary?: unknown;
  srt_path?: string;
}

export interface TimelineClip {
  clip_id: ClipId;
  media_id: MediaId;
  sequence_start: SeqTime;
  duration: SeqTime;
  source_in: ExactTime;
  source_out: ExactTime;
}

export interface TimelineView {
  clips: TimelineClip[];
}

export interface RevisionState {
  revision: Rev;
  can_undo: boolean;
  can_redo: boolean;
}

export type Edge = 'in' | 'out';
export interface SeqRange {
  start: SeqTime;
  end: SeqTime;
}

export type EditRequest =
  | { type: 'append'; clip_id: ClipId; media_id: MediaId; source_in: ExactTime; source_out: ExactTime }
  | { type: 'insert'; clip_id: ClipId; media_id: MediaId; at: SeqTime; source_in: ExactTime; source_out: ExactTime }
  | { type: 'split'; clip_id: ClipId; at: SeqTime; right_clip_id: ClipId }
  | { type: 'trim'; clip_id: ClipId; edge: Edge; delta: SeqTime }
  | { type: 'move'; clip_id: ClipId; track_id: TrackId; at: SeqTime }
  | { type: 'reorder'; clip_id: ClipId; to_index: number }
  | { type: 'delete'; clip_id: ClipId }
  | { type: 'ripple_delete'; track_id: TrackId; range: SeqRange };
