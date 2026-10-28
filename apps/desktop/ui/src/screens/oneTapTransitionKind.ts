// One Tap transition kind selection and application.
// Supports basic transition presets: Cut (hard cut) and Fade/Dissolve variants.
import type { EditRequest, TimelineClip } from '../bindings';

export type TransitionKind = 'cut' | 'fade' | 'wipeleft' | 'wiperight' | 'slideleft' | 'slideright';

export const TRANSITION_KINDS: TransitionKind[] = ['cut', 'fade', 'wipeleft', 'wiperight', 'slideleft', 'slideright'];

export const TRANSITION_KIND_LABELS: Record<TransitionKind, string> = {
  cut: 'Cut',
  fade: 'Fade',
  wipeleft: 'Wipe Left',
  wiperight: 'Wipe Right',
  slideleft: 'Slide Left',
  slideright: 'Slide Right',
};

// Default transition duration for non-cut transitions (24 frames = 1s at 24fps).
const DEFAULT_TRANSITION_FRAMES = 24;

// Validate that a transition kind is supported.
export function isValidTransitionKind(kind: string): kind is TransitionKind {
  return TRANSITION_KINDS.includes(kind as TransitionKind);
}

// Resolve the transition kind from a clip, defaulting to "fade" if missing/invalid.
export function resolveTransitionKind(clip: TimelineClip): TransitionKind {
  const kind = clip.transition_kind;
  if (!kind) return 'fade';
  if (kind === 'cut') return 'cut';
  if (isValidTransitionKind(kind)) return kind;
  return 'fade';
}

// Generate EditRequests to apply a transition kind to all clips.
// Cut = 0 frames (hard cut), others = DEFAULT_TRANSITION_FRAMES with the specified kind.
export function applyTransitionKind(
  clips: TimelineClip[],
  kind: TransitionKind,
): EditRequest[] {
  const frames = kind === 'cut' ? 0 : DEFAULT_TRANSITION_FRAMES;
  const ffmpegKind = kind === 'cut' ? 'fade' : kind; // cut uses 0 frames, kind doesn't matter
  return clips.map((clip) => ({
    type: 'set_transition' as const,
    clip_id: clip.clip_id,
    frames,
    kind: ffmpegKind,
  }));
}

// Check if a transition kind update is needed.
export function needsTransitionKindUpdate(
  clips: TimelineClip[],
  kind: TransitionKind,
): boolean {
  const targetFrames = kind === 'cut' ? 0 : DEFAULT_TRANSITION_FRAMES;
  return clips.some((clip) => {
    // For cut, only check frames (kind doesn't matter when frames=0)
    if (kind === 'cut') {
      return clip.transition_in_frames !== 0;
    }
    // For non-cut, check both frames and kind
    const currentKind = resolveTransitionKind(clip);
    return clip.transition_in_frames !== targetFrames || currentKind !== kind;
  });
}
