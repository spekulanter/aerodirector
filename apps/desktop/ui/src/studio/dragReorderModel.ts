// Drag-and-drop reorder model for the single-lane Studio timeline.
// Pure: computes the drop target index from pointer position relative to
// rendered clip boxes. Returns an EditRequest of type 'reorder' or a
// disabled/no-op state. Uses the same core reorder command as keyboard
// reorder (PR #108), so the operation is undoable/redoable and preserves
// all clip metadata.
import type { EditRequest, TimelineClip } from '../bindings.ts';

export type DragReorderAction =
  | { kind: 'disabled'; reason: string }
  | { kind: 'noop'; reason: string }
  | { kind: 'ready'; request: EditRequest };

export interface ClipBox {
  clip: TimelineClip;
  left: number;
  width: number;
}

export interface DragReorderInput {
  /// Ordered clip boxes (sorted by sequence_start, left to right).
  boxes: readonly ClipBox[];
  /// The clip being dragged.
  dragClipId: string | null;
  /// Pointer X in container space (relative to timeline container left edge,
  /// accounting for scroll).
  pointerX: number;
  /// Whether another edit is in progress.
  busy: boolean;
}

/// Compute the reorder request for dropping a clip at the given pointer X.
/// The drop target is determined by which gap between clips the pointer is in:
/// - Before the first clip's left edge → index 0
/// - After the last clip's right edge → last index
/// - Between two clips → the gap index
/// - Inside a clip → left half → insert before, right half → insert after
/// Returns 'noop' when the drop would place the clip at its current position.
export function dragReorderAction({ boxes, dragClipId, pointerX, busy }: DragReorderInput): DragReorderAction {
  if (busy) {
    return { kind: 'disabled', reason: 'Another edit is in progress.' };
  }
  if (dragClipId === null) {
    return { kind: 'disabled', reason: 'No clip is being dragged.' };
  }
  if (boxes.length === 0) {
    return { kind: 'disabled', reason: 'Timeline is empty.' };
  }

  // Find the dragged clip's current index.
  const currentIndex = boxes.findIndex((b) => b.clip.clip_id === dragClipId);
  if (currentIndex === -1) {
    return { kind: 'disabled', reason: 'Dragged clip is not on the timeline.' };
  }

  // Determine the drop target index by finding which gap the pointer is in.
  // The target index is the position in the ordered list where the clip
  // would be inserted if dropped at this X position.
  let targetIndex: number;

  if (pointerX <= boxes[0].left) {
    // Before the first clip.
    targetIndex = 0;
  } else if (pointerX >= boxes[boxes.length - 1].left + boxes[boxes.length - 1].width) {
    // After the last clip.
    targetIndex = boxes.length - 1;
  } else {
    // Find the clip whose horizontal range contains the pointer.
    let found = false;
    targetIndex = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (pointerX >= b.left && pointerX <= b.left + b.width) {
        // Inside this clip — left half → insert before (at i),
        // right half → insert after (at i+1, clamped to length-1).
        const midpoint = b.left + b.width / 2;
        targetIndex = pointerX < midpoint ? i : Math.min(i + 1, boxes.length - 1);
        found = true;
        break;
      }
      // In the gap between clip i and clip i+1.
      if (i < boxes.length - 1 && pointerX > b.left + b.width && pointerX < boxes[i + 1].left) {
        targetIndex = i + 1;
        found = true;
        break;
      }
    }
    if (!found) {
      // Fallback: should not happen if the above logic covers all ranges,
      // but guard against floating-point edge cases.
      targetIndex = boxes.length - 1;
    }
  }

  // No-op: dropping a clip at its own position.
  if (targetIndex === currentIndex) {
    return { kind: 'noop', reason: 'Clip is already at this position.' };
  }

  return {
    kind: 'ready',
    request: { type: 'reorder', clip_id: dragClipId, to_index: targetIndex },
  };
}
