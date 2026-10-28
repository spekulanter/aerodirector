// One Tap video look preset selection and application.
// Supports basic visual treatments: None, Natural, Warm Cinematic, Black & White, Vintage.
import type { EditRequest, TimelineClip } from '../bindings';

export type VideoLook = 'none' | 'natural' | 'warm_cinematic' | 'black_and_white' | 'vintage';

export const VIDEO_LOOKS: VideoLook[] = ['none', 'natural', 'warm_cinematic', 'black_and_white', 'vintage'];

export const VIDEO_LOOK_LABELS: Record<VideoLook, string> = {
  none: 'None',
  natural: 'Natural',
  warm_cinematic: 'Warm Cinematic',
  black_and_white: 'Black & White',
  vintage: 'Vintage',
};

// Validate that a look is supported.
export function isValidVideoLook(look: string): look is VideoLook {
  return VIDEO_LOOKS.includes(look as VideoLook);
}

// Resolve the look from a clip, defaulting to "none" if missing/invalid.
export function resolveVideoLook(clip: TimelineClip): VideoLook {
  const look = clip.video_look;
  if (!look) return 'none';
  if (look === 'none') return 'none';
  if (isValidVideoLook(look)) return look;
  return 'none';
}

// Generate EditRequests to apply a video look to all clips.
export function applyVideoLook(
  clips: TimelineClip[],
  look: VideoLook,
): EditRequest[] {
  return clips.map((clip) => ({
    type: 'set_video_look' as const,
    clip_id: clip.clip_id,
    look,
  }));
}

// Check if a video look update is needed.
export function needsVideoLookUpdate(
  clips: TimelineClip[],
  look: VideoLook,
): boolean {
  return clips.some((clip) => {
    const currentLook = resolveVideoLook(clip);
    return currentLook !== look;
  });
}
