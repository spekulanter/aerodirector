// Pure decision: after a successful Source Monitor append, where should the
// playhead land? Returns the appended clip's sequence_start, or null when the
// clip is not present (stale event, race with delete, etc.).

export function computeAppendPlayhead(
  clips: readonly { clip_id: string; sequence_start: number }[],
  appendedClipId: string,
): number | null {
  const target = clips.find((c) => c.clip_id === appendedClipId);
  return target ? target.sequence_start : null;
}
