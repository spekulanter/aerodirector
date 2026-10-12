// Mouse edge-drag trim model for the single-lane Studio timeline.
// Pure: maps a grabbed clip edge (an In/Out hit zone) plus the pointer's pixel
// delta to a frame/flick trim EditRequest. Nothing is mutated here; the caller
// sends the one revision-checked, undoable request on pointer-up, so undo
// granularity is one drag.
//
// Sibling of dragReorderModel.ts. The keyboard ±1-frame path is trimModel.ts;
// this model shares its sign convention, minimum-duration rule and grid, and
// adds pointer mapping plus source-duration bounds.
import type { EditRequest, ExactTime, MediaDescriptor, SrcTime, TimelineClip } from '../bindings.ts';
import { FLICKS_PER_SECOND, snapToFlicks } from '../api/time.ts';

export type DragTrimEdge = 'in' | 'out';

export type DragTrimAction =
  | { kind: 'disabled'; edge: DragTrimEdge; reason: string }
  | { kind: 'noop'; edge: DragTrimEdge; reason: string }
  | { kind: 'ready'; edge: DragTrimEdge; request: EditRequest };

export interface ClipBox {
  clip: TimelineClip;
  left: number;
  width: number;
}

/// Width in pixels of each edge's hit zone. A pointer within this distance of a
/// clip's left or right border grabs that edge for trimming.
export const TRIM_HANDLE_PX = 8;

/// Which edge (if any) a pointer grabs inside a rendered clip box. The In zone
/// hugs the left border and the Out zone the right border; the middle selects
/// nothing. A pointer outside the box selects nothing. For a clip narrower than
/// two handles the nearer edge wins.
export function trimEdgeAtX(box: ClipBox, pointerX: number, handlePx = TRIM_HANDLE_PX): DragTrimEdge | null {
  const { left, width } = box;
  if (pointerX < left || pointerX > left + width) return null;
  const distLeft = pointerX - left;
  const distRight = left + width - pointerX;
  const inZone = distLeft <= handlePx;
  const outZone = distRight <= handlePx;
  if (inZone && outZone) return distLeft <= distRight ? 'in' : 'out';
  if (inZone) return 'in';
  if (outZone) return 'out';
  return null;
}

export interface DragTrimInput {
  box: ClipBox;
  /// The edge grabbed at pointer-down; fixed for the gesture.
  edge: DragTrimEdge;
  /// Pointer X in container space (relative to the timeline container's left
  /// edge, accounting for scroll) when the drag began.
  startPointerX: number;
  /// Current pointer X in the same space.
  pointerX: number;
  /// The one-frame grid, or null while the sequence rate is not known.
  grid: bigint | null;
  /// Whether another edit is in progress.
  busy: boolean;
  /// Total media source length in sequence flicks, when the caller knows it
  /// (from the media descriptor). With it the Out-edge grow is bounded by the
  /// source; without it Out grow is left to the backend, exactly as the
  /// keyboard trim is. The In-edge grow is always bounded by the clip's own
  /// source_in.
  mediaSourceFlicks: bigint | null;
}

/// Exact rational source time (seconds) to integer sequence flicks.
function sourceFlicks(t: ExactTime): bigint {
  const den = BigInt(t.den);
  if (den === 0n) return 0n;
  return (BigInt(t.num) * FLICKS_PER_SECOND) / den;
}

/// Compute the trim request for dragging the grabbed edge to the current
/// pointer X. The pixel delta is scaled by the box's pixels-per-flick ratio,
/// rounded, then snapped to the frame grid.
///
/// Sign convention (matches the core TrimClip handler and trimModel.ts):
///   Edge::In  positive delta → shrink (advance in-point, drag left edge right)
///   Edge::In  negative delta → grow  (retreat in-point, drag left edge left)
///   Edge::Out positive delta → grow  (extend out-point, drag right edge right)
///   Edge::Out negative delta → shrink (retreat out-point, drag right edge left)
/// Both edges therefore move with the pointer: rightward always maps to a
/// positive delta.
///
/// Bounds: the clip never shrinks below one frame; In grow is capped by the
/// source before the in-point; Out grow is capped by the source after the
/// out-point when mediaSourceFlicks is known. A clamped-to-zero drag is a noop;
/// a drag against an exhausted bound is disabled with the reason.
export function dragTrimAction(input: DragTrimInput): DragTrimAction {
  const { box, edge, startPointerX, pointerX, grid, busy, mediaSourceFlicks } = input;
  const clip = box.clip;

  if (busy) return { kind: 'disabled', edge, reason: 'Another edit is in progress.' };
  if (grid === null) return { kind: 'disabled', edge, reason: 'Timeline grid is not ready yet.' };
  if (clip.protected) {
    return { kind: 'disabled', edge, reason: 'Protected clips cannot be trimmed by dragging.' };
  }

  const duration = clip.duration;
  if (!Number.isSafeInteger(duration) || duration <= 0) {
    return { kind: 'disabled', edge, reason: 'Clip duration is not available.' };
  }
  const step = Number(grid);

  // Pixels → flicks. The box shows the whole clip, so the ratio is
  // duration/width; round to integer flicks, then snap to the frame grid.
  const pixelDelta = pointerX - startPointerX;
  const rawFlicks = Math.round(pixelDelta * (duration / Math.max(1, box.width)));
  if (!Number.isSafeInteger(rawFlicks)) {
    return { kind: 'disabled', edge, reason: 'Clip duration is not available.' };
  }
  let delta = Number(snapToFlicks(BigInt(rawFlicks), grid));

  if (delta === 0) {
    return { kind: 'noop', edge, reason: 'Drag does not span a whole frame.' };
  }

  // Shrink bound: never below one frame, for either edge.
  if (edge === 'in' && delta > 0) {
    const room = duration - step;
    if (room <= 0) return { kind: 'disabled', edge, reason: 'Clip is already at minimum duration.' };
    if (delta > room) delta = room;
  } else if (edge === 'out' && delta < 0) {
    const room = duration - step;
    if (room <= 0) return { kind: 'disabled', edge, reason: 'Clip is already at minimum duration.' };
    if (-delta > room) delta = -room;
  }

  // Grow bound: the source media the trim would reveal.
  if (edge === 'in' && delta < 0) {
    const room = Number(sourceFlicks(clip.source_in));
    if (room <= 0) return { kind: 'disabled', edge, reason: 'No source media before the in-point.' };
    if (-delta > room) delta = -room;
  } else if (edge === 'out' && delta > 0 && mediaSourceFlicks !== null) {
    const room = Number(mediaSourceFlicks - sourceFlicks(clip.source_out));
    if (room <= 0) return { kind: 'disabled', edge, reason: 'No source media after the out-point.' };
    if (delta > room) delta = room;
  }

  if (delta === 0) {
    return { kind: 'noop', edge, reason: 'Drag does not span a whole frame.' };
  }

  return {
    kind: 'ready',
    edge,
    request: { type: 'trim', clip_id: clip.clip_id, edge, delta },
  };
}

/// Sequence flicks represented by a native source timestamp (ticks × time_base
/// seconds → flicks). Integer-only; the exact rational time base is preserved.
export function srcTimeFlicks(t: SrcTime): bigint {
  const den = BigInt(t.time_base.den);
  if (den === 0n) return 0n;
  return (BigInt(t.ticks) * BigInt(t.time_base.num) * FLICKS_PER_SECOND) / den;
}

/// Total source length of a media descriptor in sequence flicks, or null when
/// the media is not in the project. Used to bound the Out-edge grow.
export function mediaSourceFlicks(media: readonly MediaDescriptor[], mediaId: string): bigint | null {
  const descriptor = media.find((m) => m.id === mediaId);
  return descriptor ? srcTimeFlicks(descriptor.duration) : null;
}

/// A trim gesture in progress: the grabbed edge, the pointer start, and the
/// box/grid the drag was measured against. Immutable; updateTrimDrag returns a
/// fresh action rather than mutating this.
export interface TrimDragSession {
  readonly clipId: string;
  readonly edge: DragTrimEdge;
  readonly startPointerX: number;
  readonly box: ClipBox;
  readonly grid: bigint;
  readonly mediaSourceFlicks: bigint | null;
}

/// Outcome of a pointer-down on a clip: no edge was grabbed (so the reorder
/// path is free to run), the edge was grabbed but trim is not allowed, or the
/// edge was grabbed and a trim gesture started.
export type TrimDragStart =
  | { kind: 'no-edge' }
  | { kind: 'disabled'; edge: DragTrimEdge; reason: string }
  | { kind: 'active'; session: TrimDragSession };

export interface BeginTrimDragInput {
  boxes: readonly ClipBox[];
  clipId: string;
  /// Pointer X in container space at pointer-down.
  pointerX: number;
  grid: bigint | null;
  busy: boolean;
  mediaSourceFlicks: bigint | null;
  handlePx?: number;
}

/// Decide whether pointer-down on a clip begins a trim gesture. The edge comes
/// from the hit zone; the busy/unready/protected guards come from
/// dragTrimAction, so a disabled outcome carries the model's reason.
export function beginTrimDrag(input: BeginTrimDragInput): TrimDragStart {
  const { boxes, clipId, pointerX, grid, busy, mediaSourceFlicks: source, handlePx } = input;
  const box = boxes.find((b) => b.clip.clip_id === clipId);
  if (!box) return { kind: 'no-edge' };
  const edge = trimEdgeAtX(box, pointerX, handlePx);
  if (edge === null) return { kind: 'no-edge' };
  if (grid === null) return { kind: 'disabled', edge, reason: 'Timeline grid is not ready yet.' };
  const guard = dragTrimAction({ box, edge, startPointerX: pointerX, pointerX, grid, busy, mediaSourceFlicks: source });
  if (guard.kind === 'disabled') return { kind: 'disabled', edge, reason: guard.reason };
  return {
    kind: 'active',
    session: { clipId, edge, startPointerX: pointerX, box, grid, mediaSourceFlicks: source },
  };
}

/// Recompute the live action as the pointer moves during an active gesture.
export function updateTrimDrag(session: TrimDragSession, pointerX: number): DragTrimAction {
  return dragTrimAction({
    box: session.box,
    edge: session.edge,
    startPointerX: session.startPointerX,
    pointerX,
    grid: session.grid,
    busy: false,
    mediaSourceFlicks: session.mediaSourceFlicks,
  });
}

/// Human-readable, signed frame delta (or the reason/absence of a change) for
/// the live status region during a drag. The delta lives on the trim request,
/// so this derives it rather than duplicating it on the action.
export function describeTrimAction(action: DragTrimAction, grid: bigint): string {
  const edge = action.edge === 'in' ? 'in' : 'out';
  if (action.kind === 'disabled') return action.reason;
  if (action.kind === 'noop') return `Trim ${edge}: no frame change.`;
  const delta = action.request.type === 'trim' ? action.request.delta : 0;
  const frames = Math.round(delta / Number(grid));
  return `Trim ${edge} ${frames > 0 ? '+' : ''}${frames}f`;
}
