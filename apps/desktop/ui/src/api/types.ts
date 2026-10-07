export type MediaId = number;
export type ClipId = number;
export type TrackId = number;
export type Rev = number;

export interface ExactTime {
  num: string;
  den: string;
}

export type SeqTime = string; // integer flicks as string (705,600,000 per second)

export interface SrcTime {
  ticks: string;
  time_base: ExactTime;
}

export interface ExactTimeRational {
  num: number;
  den: number;
}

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
  dji_summary?: any;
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
