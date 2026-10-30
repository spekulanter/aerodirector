// Pure enablement logic for the "Split at Playhead" timeline toolbar button.
// Mirrors the S-keyboard shortcut conditions: a clip must be selected and the
// playhead must be strictly inside it (not on the boundary).
import type { TimelineClip } from '../bindings';

export type SplitEnablement =
  | { enabled: true; clipId: string }
  | { enabled: false; reason: string };

export function canSplitAtPlayhead(
  clips: readonly TimelineClip[],
  selectedId: string | null,
  playhead: number,
  grid: bigint | null = null,
  snapEnabled = true,
): SplitEnablement {
  if (selectedId === null) return { enabled: false, reason: 'Select a clip to split.' };
  const clip = clips.find((c) => c.clip_id === selectedId);
  if (!clip) return { enabled: false, reason: 'Select a clip to split.' };
  const end = clip.sequence_start + clip.duration;
  if (!(clip.sequence_start < playhead && playhead < end)) {
    return { enabled: false, reason: 'Playhead is outside the selected clip.' };
  }
  if (!snapEnabled && (grid === null || BigInt(playhead) % grid !== 0n)) {
    return { enabled: false, reason: 'Playhead is between frames. Enable snap or move to a frame boundary.' };
  }
  return { enabled: true, clipId: clip.clip_id };
}
