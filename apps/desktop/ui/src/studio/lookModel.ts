// Decisions for the Inspector video look preset controls.
// Pure: generates set_video_look EditRequests from the clip as the host last
// reported it; nothing is mutated here.
import type { EditRequest, TimelineClip, VideoLook } from '../bindings.ts';

export type LookPresetKey = 'NONE' | 'WARM_CINEMATIC' | 'BLACK_AND_WHITE' | 'VINTAGE';

export type LookPresetAction =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; description: string; look: VideoLook; request: EditRequest };

export interface LookPresetInput {
  clip: TimelineClip | null;
  preset: LookPresetKey;
  mode: 'native' | 'demo';
  busy: boolean;
}

const PRESET_LABELS: Record<LookPresetKey, string> = {
  NONE: 'None',
  WARM_CINEMATIC: 'Warm Cinematic',
  BLACK_AND_WHITE: 'Black & White',
  VINTAGE: 'Vintage',
};

const PRESET_DESCRIPTIONS: Record<LookPresetKey, string> = {
  NONE: 'No color grading — use the original source look.',
  WARM_CINEMATIC: 'Restrained warm grade: lifted blacks, soft saturation, warm gamma.',
  BLACK_AND_WHITE: 'Classic monochrome — full desaturation to black and white.',
  VINTAGE: 'Faded sepia tone — muted saturation, warm gamma, aged film look.',
};

const PRESET_LOOKS: Record<LookPresetKey, VideoLook> = {
  NONE: 'none',
  WARM_CINEMATIC: 'warm_cinematic',
  BLACK_AND_WHITE: 'black_and_white',
  VINTAGE: 'vintage',
};

export function lookPresetAction({ clip, preset, mode, busy }: LookPresetInput): LookPresetAction {
  const label = PRESET_LABELS[preset];
  if (mode === 'demo') {
    return { kind: 'disabled', label, reason: 'Video looks need the native app; the browser demo cannot render them.' };
  }
  if (!clip) {
    return { kind: 'disabled', label, reason: 'Select a clip to apply a video look.' };
  }
  if (busy) {
    return { kind: 'disabled', label, reason: 'Another edit is in progress.' };
  }
  const look = PRESET_LOOKS[preset];
  return {
    kind: 'ready',
    label,
    description: PRESET_DESCRIPTIONS[preset],
    look,
    request: { type: 'set_video_look', clip_id: clip.clip_id, look },
  };
}

export function isLookActive(clip: TimelineClip | null, preset: LookPresetKey): boolean {
  if (!clip) return false;
  return clip.video_look === PRESET_LOOKS[preset];
}
