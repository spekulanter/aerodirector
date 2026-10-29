// Decisions for the Inspector transition preset controls.
// Pure: generates set_transition EditRequests from the clip as the host last
// reported it; nothing is mutated here.
import type { EditRequest, TimelineClip } from '../bindings.ts';
import { TRANSITION_PRESETS } from './fadeTransitionTemplate.ts';

export type TransitionPresetKey = 'NONE' | 'FADE_SHORT' | 'FADE_MEDIUM' | 'FADE_LONG';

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

const PRESET_LABELS: Record<TransitionPresetKey, string> = {
  NONE: 'None',
  FADE_SHORT: 'Short (0.5s)',
  FADE_MEDIUM: 'Medium (1s)',
  FADE_LONG: 'Long (2s)',
};

const PRESET_DESCRIPTIONS: Record<TransitionPresetKey, string> = {
  NONE: 'Remove the fade transition — hard cut between clips.',
  FADE_SHORT: 'Apply a 0.5-second crossfade between the previous clip and this one.',
  FADE_MEDIUM: 'Apply a 1-second crossfade between the previous clip and this one.',
  FADE_LONG: 'Apply a 2-second crossfade between the previous clip and this one.',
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
  return {
    kind: 'ready',
    label,
    description: PRESET_DESCRIPTIONS[preset],
    frames,
    request: { type: 'set_transition', clip_id: clip.clip_id, frames },
  };
}
