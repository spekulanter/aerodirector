// Positional reorder of the selected clip within the single magnetic lane (V1).
// Pure: computes the EditRequest from the current timeline state; never mutates.
import type { EditRequest, TimelineClip } from '../bindings.ts';

export type ReorderDirection = 'left' | 'right';

export type ReorderAction =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; request: EditRequest };

export interface ReorderInput {
  clips: readonly TimelineClip[];
  selectedId: string | null;
  direction: ReorderDirection;
  busy: boolean;
  hasGrid: boolean;
}

/// Compute the reorder request for moving the selected clip one position.
/// Returns `disabled` when the operation cannot proceed (no selection, busy,
/// no grid, boundary reached). The request is an absolute-index `reorder`
/// EditRequest — the core command repacks V1 and preserves all metadata.
export function reorderAction({ clips, selectedId, direction, busy, hasGrid }: ReorderInput): ReorderAction {
  if (!hasGrid) {
    return {
      kind: 'disabled',
      label: direction === 'left' ? 'Move left' : 'Move right',
      reason: 'Timeline grid is not ready yet.',
    };
  }
  if (busy) {
    return {
      kind: 'disabled',
      label: direction === 'left' ? 'Move left' : 'Move right',
      reason: 'Another edit is in progress.',
    };
  }
  if (selectedId === null) {
    return {
      kind: 'disabled',
      label: direction === 'left' ? 'Move left' : 'Move right',
      reason: 'Select a clip first.',
    };
  }
  // Ordered by sequence_start — V1 is magnetic so clips are contiguous.
  const ordered = [...clips].sort((a, b) => a.sequence_start - b.sequence_start);
  const index = ordered.findIndex((c) => c.clip_id === selectedId);
  if (index === -1) {
    return {
      kind: 'disabled',
      label: direction === 'left' ? 'Move left' : 'Move right',
      reason: 'Selected clip is not on the timeline.',
    };
  }
  const targetIndex = direction === 'left' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= ordered.length) {
    return {
      kind: 'disabled',
      label: direction === 'left' ? 'Move left' : 'Move right',
      reason: 'Already at the timeline boundary.',
    };
  }
  return {
    kind: 'ready',
    label: direction === 'left' ? 'Move left' : 'Move right',
    request: { type: 'reorder', clip_id: ordered[index].clip_id, to_index: targetIndex },
  };
}
