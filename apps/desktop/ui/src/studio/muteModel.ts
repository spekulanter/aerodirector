// Decisions for the selected-clip Mute/Unmute control. Pure: the request
// is built from the clip as the host last reported it; nothing is mutated here
// and no muted state is guessed (the next state always comes back from the
// host after the revision-checked edit, undo or redo).
import type { EditRequest, TimelineClip } from '../bindings.ts';

export type MuteToggle =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; description: string; request: EditRequest };

export interface MuteToggleInput {
  clips: readonly TimelineClip[];
  selectedId: string | null;
  mode: 'native' | 'demo';
  busy: boolean;
}

export function setMutedRequest(clip: TimelineClip, mutedValue: boolean): EditRequest {
  return { type: 'set_muted', clip_id: clip.clip_id, muted: mutedValue };
}

export function muteToggle({ clips, selectedId, mode, busy }: MuteToggleInput): MuteToggle {
  if (mode === 'demo') {
    return {
      kind: 'disabled',
      label: 'Mute',
      reason: 'Muting needs the native app; the browser demo cannot save it.',
    };
  }
  const clip = selectedId === null ? undefined : clips.find((c) => c.clip_id === selectedId);
  if (!clip) {
    return { kind: 'disabled', label: 'Mute', reason: 'Select a clip to mute or unmute it.' };
  }
  if (busy) {
    return {
      kind: 'disabled',
      label: clip.muted ? 'Unmute' : 'Mute',
      reason: 'Another edit is in progress.',
    };
  }
  return clip.muted
    ? {
        kind: 'ready',
        label: 'Unmute',
        description: 'Unmute the selected clip to restore audio playback.',
        request: setMutedRequest(clip, false),
      }
    : {
        kind: 'ready',
        label: 'Mute',
        description: 'Mute the selected clip to silence its audio.',
        request: setMutedRequest(clip, true),
      };
}
