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
  | { kind: 'ready'; request: EditRequest; insertAt: number };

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
  // The insertAt is the visual gap position (insert-before index).
  // The core reorder command does remove-then-insert, so we need to compute
  // the final index after the remove operation.
  let insertAt: number;

  if (pointerX <= boxes[0].left) {
    // Before the first clip.
    insertAt = 0;
  } else if (pointerX >= boxes[boxes.length - 1].left + boxes[boxes.length - 1].width) {
    // After the last clip.
    insertAt = boxes.length;
  } else {
    // Find the clip whose horizontal range contains the pointer.
    let found = false;
    insertAt = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (pointerX >= b.left && pointerX <= b.left + b.width) {
        // Inside this clip — left half → insert before (at i),
        // right half → insert after (at i+1).
        const midpoint = b.left + b.width / 2;
        insertAt = pointerX < midpoint ? i : i + 1;
        found = true;
        break;
      }
      // In the gap between clip i and clip i+1.
      if (i < boxes.length - 1 && pointerX > b.left + b.width && pointerX < boxes[i + 1].left) {
        insertAt = i + 1;
        found = true;
        break;
      }
    }
    if (!found) {
      // Fallback: should not happen if the above logic covers all ranges,
      // but guard against floating-point edge cases.
      insertAt = boxes.length;
    }
  }

  // The core reorder command does remove-then-insert. If we're moving rightward
  // (insertAt > currentIndex), the remove operation shifts all clips after
  // currentIndex left by one, so we need to subtract 1 from insertAt to get
  // the final position. If moving leftward or staying in place, insertAt is
  // already the final position.
  const finalIndex = insertAt > currentIndex ? insertAt - 1 : insertAt;

  // No-op: dropping a clip at its own position.
  if (finalIndex === currentIndex) {
    return { kind: 'noop', reason: 'Clip is already at this position.' };
  }

  return {
    kind: 'ready',
    request: { type: 'reorder', clip_id: dragClipId, to_index: finalIndex },
    insertAt,
  };
}
