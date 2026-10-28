// Integration helper for applying video look presets to One Tap generated timelines.
// Pure helper: generates EditRequests from the timeline clips; nothing is mutated here.
import type { EditRequest, TimelineClip, VideoLook } from '../bindings';

export type OneTapLookPreset = 'NONE' | 'WARM_CINEMATIC' | 'BLACK_AND_WHITE' | 'VINTAGE';

const PRESET_LOOKS: Record<OneTapLookPreset, VideoLook> = {
  NONE: 'none',
  WARM_CINEMATIC: 'warm_cinematic',
  BLACK_AND_WHITE: 'black_and_white',
  VINTAGE: 'vintage',
};

export const LOOK_PRESET_LABELS: Record<OneTapLookPreset, string> = {
  NONE: 'None',
  WARM_CINEMATIC: 'Warm Cinematic',
  BLACK_AND_WHITE: 'Black & White',
  VINTAGE: 'Vintage',
};

/**
 * Generates EditRequests to apply a video look preset to all clips.
 * Skips clips that already have the target look (no-op detection).
 */
export function applyOneTapLook(
  clips: TimelineClip[],
  preset: OneTapLookPreset,
): EditRequest[] {
  if (preset === 'NONE') {
    // NONE means no look applied — skip generating requests
    return [];
  }

  const targetLook = PRESET_LOOKS[preset];
  const requests: EditRequest[] = [];

  for (const clip of clips) {
    // Skip if clip already has the target look
    if (clip.video_look === targetLook) {
      continue;
    }
    requests.push({
      type: 'set_video_look',
      clip_id: clip.clip_id,
      look: targetLook,
    });
  }

  return requests;
}

/**
 * Checks if the timeline needs a look update.
 * Returns true if any clip differs from the target look.
 */
export function needsLookUpdate(
  clips: TimelineClip[],
  preset: OneTapLookPreset,
): boolean {
  if (preset === 'NONE') {
    // NONE means no look — check if any clip has a look applied
    return clips.some((clip) => clip.video_look !== 'none');
  }

  const targetLook = PRESET_LOOKS[preset];
  return clips.some((clip) => clip.video_look !== targetLook);
}
