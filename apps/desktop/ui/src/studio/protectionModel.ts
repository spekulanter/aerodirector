// Decisions for the selected-clip Protect/Unprotect control. Pure: the request
// is built from the clip as the host last reported it; nothing is mutated here
// and no protected state is guessed (the next state always comes back from the
// host after the revision-checked edit, undo or redo).
import type { EditRequest, TimelineClip } from '../bindings.ts';

export type ProtectionToggle =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; description: string; request: EditRequest };

export interface ProtectionToggleInput {
  clips: readonly TimelineClip[];
  selectedId: string | null;
  mode: 'native' | 'demo';
  busy: boolean;
}

export const PROTECTION_EXPLAINER =
  'Protected clips are kept by automatic edits and regeneration. You can still edit them by hand.';

export function setProtectedRequest(clip: TimelineClip, protectedValue: boolean): EditRequest {
  return { type: 'set_protected', clip_id: clip.clip_id, protected: protectedValue };
}

export function protectionToggle({ clips, selectedId, mode, busy }: ProtectionToggleInput): ProtectionToggle {
  if (mode === 'demo') {
    return {
      kind: 'disabled',
      label: 'Protect',
      reason: 'Protection needs the native app; the browser demo cannot save it.',
    };
  }
  const clip = selectedId === null ? undefined : clips.find((c) => c.clip_id === selectedId);
  if (!clip) {
    return { kind: 'disabled', label: 'Protect', reason: 'Select a clip to protect or unprotect it.' };
  }
  if (busy) {
    return {
      kind: 'disabled',
      label: clip.protected ? 'Unprotect' : 'Protect',
      reason: 'Another edit is in progress.',
    };
  }
  return clip.protected
    ? {
        kind: 'ready',
        label: 'Unprotect',
        description: `Unprotect the selected clip so automatic edits may change it. ${PROTECTION_EXPLAINER}`,
        request: setProtectedRequest(clip, false),
      }
    : {
        kind: 'ready',
        label: 'Protect',
        description: `Protect the selected clip from automatic edits and regeneration. ${PROTECTION_EXPLAINER}`,
        request: setProtectedRequest(clip, true),
      };
}
