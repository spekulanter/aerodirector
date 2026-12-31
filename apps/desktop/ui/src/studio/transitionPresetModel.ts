// Decisions for the Inspector transition preset controls.
// Pure: generates set_transition EditRequests from the clip as the host last
// reported it; nothing is mutated here.
import type { EditRequest, TimelineClip, TransitionKind } from '../bindings.ts';
import { TRANSITION_PRESETS } from './fadeTransitionTemplate.ts';

export type TransitionPresetKey = 'NONE' | 'FADE_SHORT' | 'FADE_MEDIUM' | 'FADE_LONG';

export type { TransitionKind };

/** Closed set of kinds; mirrors aero_core::model::TransitionKind (renderer maps each to a fixed xfade name). */
export const TRANSITION_KINDS: readonly TransitionKind[] = [
  'fade',
  'wipeleft',
  'wiperight',
  'wipeup',
  'wipedown',
  'slideleft',
  'slideright',
  'slideup',
  'slidedown',
  'fadeblack',
  'fadewhite',
  'dissolve',
  'circleopen',
  'circleclose',
  'radial',
  'zoomin',
  'pixelize',
  'smoothleft',
  'smoothright',
];

export const TRANSITION_KIND_LABELS: Record<TransitionKind, string> = {
  fade: 'Dissolve',
  wipeleft: 'Wipe Left',
  wiperight: 'Wipe Right',
  wipeup: 'Wipe Up',
  wipedown: 'Wipe Down',
  slideleft: 'Slide Left',
  slideright: 'Slide Right',
  slideup: 'Slide Up',
  slidedown: 'Slide Down',
  fadeblack: 'Dip to Black',
  fadewhite: 'Dip to White',
  dissolve: 'Grainy Dissolve',
  circleopen: 'Iris Open',
  circleclose: 'Iris Close',
  radial: 'Radial Wipe',
  zoomin: 'Zoom In',
  pixelize: 'Pixelate',
  smoothleft: 'Soft Wipe Left',
  smoothright: 'Soft Wipe Right',
  whipleft: 'Whip left',
  whipright: 'Whip right',
  whipup: 'Whip up',
  whipdown: 'Whip down',
  zoomthrough: 'Zoom through',
  spin: 'Spin',
  blur: 'Blur',
  lightleak: 'Light leak',
  glitch: 'Glitch',
  beatzoom: 'Beat zoom',
  portal: 'Portal',
  zoomblend: 'Zoom blend',
  zoompunch: 'Zoom punch',
  lens: 'Lens',
  lensclose: 'Lens closing',
  negative: 'Negative',
  slices: 'Slices',
  tornpaper: 'Torn paper',
  mist: 'Mist',
  snapshot: 'Snapshot',
};

export type TransitionPresetAction =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; description: string; frames: number; request: EditRequest };

export interface TransitionPresetInput {
  clip: TimelineClip | null;
  preset: TransitionPresetKey;
  fps: number;
  mode: 'native' | 'demo';
  busy: boolean;
}

export interface TransitionDurationInput {
  clip: TimelineClip | null;
  seconds: number;
  fps: number;
  mode: 'native' | 'demo';
  busy: boolean;
}

const PRESET_LABELS: Record<TransitionPresetKey, string> = {
  NONE: 'None',
  FADE_SHORT: 'Dissolve (0.5s)',
  FADE_MEDIUM: 'Dissolve (1s)',
  FADE_LONG: 'Dissolve (2s)',
};

const PRESET_DESCRIPTIONS: Record<TransitionPresetKey, string> = {
  NONE: 'Remove the transition — hard cut between clips.',
  FADE_SHORT: 'Apply a 0.5-second transition between the previous clip and this one.',
  FADE_MEDIUM: 'Apply a 1-second transition between the previous clip and this one.',
  FADE_LONG: 'Apply a 2-second transition between the previous clip and this one.',
};

function framesForPreset(preset: TransitionPresetKey, fps: number): number {
  switch (preset) {
    case 'NONE':
      return TRANSITION_PRESETS.NONE;
    case 'FADE_SHORT':
      return fps <= 24 ? TRANSITION_PRESETS.FADE_SHORT_24 : TRANSITION_PRESETS.FADE_SHORT_30;
    case 'FADE_MEDIUM':
      return fps <= 24 ? TRANSITION_PRESETS.FADE_MEDIUM_24 : TRANSITION_PRESETS.FADE_MEDIUM_30;
    case 'FADE_LONG':
      return fps <= 24 ? TRANSITION_PRESETS.FADE_LONG_24 : TRANSITION_PRESETS.FADE_LONG_30;
  }
}

/** Resolve the transition kind from the clip, defaulting to "fade" for legacy clips. */
export function resolveTransitionKind(clip: TimelineClip): TransitionKind {
  const k = clip.transition_kind;
  return (TRANSITION_KINDS as readonly string[]).includes(k) ? k : 'fade';
}

export function transitionPresetAction({ clip, preset, fps, mode, busy }: TransitionPresetInput): TransitionPresetAction {
  const label = PRESET_LABELS[preset];
  if (mode === 'demo') {
    return { kind: 'disabled', label, reason: 'Transitions need the native app; the browser demo cannot render them.' };
  }
  if (!clip) {
    return { kind: 'disabled', label, reason: 'Select a clip to apply a transition.' };
  }
  if (busy) {
    return { kind: 'disabled', label, reason: 'Another edit is in progress.' };
  }
  const frames = framesForPreset(preset, fps);
  const transitionKind = resolveTransitionKind(clip);
  return {
    kind: 'ready',
    label,
    description: PRESET_DESCRIPTIONS[preset],
    frames,
    request: { type: 'set_transition', clip_id: clip.clip_id, frames, kind: transitionKind },
  };
}

/** Convert a seconds value from the Inspector into the renderer's frame-based edit. */
export function transitionDurationAction({ clip, seconds, fps, mode, busy }: TransitionDurationInput): TransitionPresetAction {
  const label = 'Custom duration';
  if (mode === 'demo') {
    return { kind: 'disabled', label, reason: 'Transitions need the native app; the browser demo cannot render them.' };
  }
  if (!clip) {
    return { kind: 'disabled', label, reason: 'Select a clip to apply a transition.' };
  }
  if (busy) {
    return { kind: 'disabled', label, reason: 'Another edit is in progress.' };
  }
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(fps) || fps <= 0) {
    return { kind: 'disabled', label, reason: 'Enter a valid duration of zero seconds or more.' };
  }
  const frames = Math.round(seconds * fps);
  if (!Number.isSafeInteger(frames)) {
    return { kind: 'disabled', label, reason: 'Duration is too large to convert to renderer frames.' };
  }
  const transitionKind = resolveTransitionKind(clip);
  const kindLabel = TRANSITION_KIND_LABELS[transitionKind];
  return {
    kind: 'ready',
    label,
    description: frames === 0
      ? 'Remove the transition — hard cut between clips.'
      : `Apply a ${frames / fps}-second ${kindLabel.toLowerCase()} between the previous clip and this one.`,
    frames,
    request: { type: 'set_transition', clip_id: clip.clip_id, frames, kind: transitionKind },
  };
}

/** Build a set_transition request for a kind change, preserving current duration. */
export function transitionKindAction({ clip, kind, fps, mode, busy }: {
  clip: TimelineClip | null;
  kind: TransitionKind;
  fps: number;
  mode: 'native' | 'demo';
  busy: boolean;
}): TransitionPresetAction {
  const label = TRANSITION_KIND_LABELS[kind];
  if (mode === 'demo') {
    return { kind: 'disabled', label, reason: 'Transitions need the native app; the browser demo cannot render them.' };
  }
  if (!clip) {
    return { kind: 'disabled', label, reason: 'Select a clip to apply a transition.' };
  }
  if (busy) {
    return { kind: 'disabled', label, reason: 'Another edit is in progress.' };
  }
  const frames = clip.transition_in_frames;
  return {
    kind: 'ready',
    label,
    description: frames === 0
      ? `Set ${label.toLowerCase()} style (takes effect when a duration is applied).`
      : `Apply a ${frames / fps}-second ${label.toLowerCase()} between the previous clip and this one.`,
    frames,
    request: { type: 'set_transition', clip_id: clip.clip_id, frames, kind },
  };
}
