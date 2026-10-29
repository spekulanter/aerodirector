// Decisions for sequence-range pins on V1. Pure: requests are built from the
// state the host last reported; nothing is mutated here and no pin state is
// guessed (the next state always comes back from the host after the
// revision-checked edit, undo or redo).
//
// Host semantics (aero-core `with_pin`): pin=true adds the exact range, pin=false
// removes only a pin equal to that exact range. Overlapping pins are kept as-is.
import type { EditRequest, PinnedRange, SeqRange, TimelineClip } from '../bindings.ts';
import { TRACK_V1 } from '../api/ids.ts';
import { frameFlicks, parseFrameRate } from '../api/time.ts';

export const PIN_EXPLAINER =
  'A pinned range keeps its content and timeline position through automatic edits. You can still edit it by hand.';

export const PIN_PARTIAL_NOTE =
  'Automatic edits freeze every clip a pinned range touches, so a partial pin holds the whole clip in place.';

const SUPPORTED_RATES: ReadonlySet<string> = new Set([
  '24000/1001', '24/1', '25/1', '30000/1001', '30/1', '48/1', '50/1',
  '60000/1001', '60/1', '100/1', '120000/1001', '120/1', '240/1',
]);

export const FRAME_GRID_UNKNOWN =
  'The project frame rate is not available; pin a whole clip instead.';

// Why frame inputs are disabled, by loader status; null when they are usable.
export function frameGridNotice(status: 'none' | 'loading' | 'known' | 'failed', error: string | null): string | null {
  if (status === 'known') return null;
  if (status === 'loading') return 'Reading the project frame rate\u2026 frame pins are unavailable until it loads; you can pin a whole clip meanwhile.';
  if (status === 'failed') return `Could not read the project frame rate${error ? ` (${error})` : ''}. Frame pins are unavailable; you can pin a whole clip or retry.`;
  return FRAME_GRID_UNKNOWN;
}

// Exact frame size in flicks for an authoritative sequence rate such as
// "30000/1001". Null for a missing, malformed or unsupported rate: never a guess.
export function gridForRate(rate: string | null): bigint | null {
  if (rate === null || !SUPPORTED_RATES.has(rate)) return null;
  const r = parseFrameRate(rate);
  if (!r) return null;
  try {
    return frameFlicks(r);
  } catch {
    return null;
  }
}

export function isKnownFrameGrid(grid: bigint | null): grid is bigint {
  return grid !== null && grid > 0n;
}

export type SetPinnedRangeRequest = Extract<EditRequest, { type: 'set_pinned_range' }>;

export function setPinnedRangeRequest(range: SeqRange, pinned: boolean): SetPinnedRangeRequest {
  return { type: 'set_pinned_range', track_id: TRACK_V1, range: { start: range.start, end: range.end }, pinned };
}

export function rangesEqual(a: SeqRange, b: SeqRange): boolean {
  return a.start === b.start && a.end === b.end;
}

export function clipRange(clip: TimelineClip): SeqRange | null {
  const end = clip.sequence_start + clip.duration;
  if (!Number.isSafeInteger(clip.sequence_start) || !Number.isSafeInteger(clip.duration) || !Number.isSafeInteger(end)) {
    return null;
  }
  return { start: clip.sequence_start, end };
}

export type FrameParse = { ok: true; frames: bigint } | { ok: false; reason: string };

// Exact non-negative integer frame count; no floats, signs, exponents or blanks.
export function parseFrames(text: string, label: string): FrameParse {
  const t = text.trim();
  if (t === '') return { ok: false, reason: `Enter the ${label} frame.` };
  if (!/^\d+$/.test(t)) return { ok: false, reason: `The ${label} frame must be a whole number of 0 or more.` };
  return { ok: true, frames: BigInt(t) };
}

export type FrameRangeResult = { ok: true; range: SeqRange } | { ok: false; reason: string };

// Sequence frames [start, end) -> exact flicks. Rejects instead of rounding or
// clamping, including values that JSON cannot carry exactly as a bare number.
export function frameRangeToFlicks(
  startText: string,
  endText: string,
  grid: bigint | null,
  sequenceEnd: number,
): FrameRangeResult {
  if (!isKnownFrameGrid(grid)) {
    return { ok: false, reason: FRAME_GRID_UNKNOWN };
  }
  const s = parseFrames(startText, 'start');
  if (!s.ok) return s;
  const e = parseFrames(endText, 'end');
  if (!e.ok) return e;
  if (e.frames <= s.frames) return { ok: false, reason: 'The end frame must be after the start frame.' };
  const start = s.frames * grid;
  const end = e.frames * grid;
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (start > max || end > max) return { ok: false, reason: 'That position is too large to pin exactly.' };
  if (end > BigInt(sequenceEnd)) return { ok: false, reason: 'The range extends past the end of the timeline.' };
  return { ok: true, range: { start: Number(start), end: Number(end) } };
}

export function formatFrames(flicks: number, grid: bigint | null): string | null {
  if (!isKnownFrameGrid(grid)) return null;
  const f = BigInt(flicks);
  return f % grid === 0n ? (f / grid).toString() : null;
}

export function describePin(pin: PinnedRange, grid: bigint | null): string {
  const a = formatFrames(pin.seq.start, grid);
  const b = formatFrames(pin.seq.end, grid);
  return a !== null && b !== null
    ? `frames ${a}–${b}`
    : `${pin.seq.start}–${pin.seq.end} flicks`;
}

export function overlappingPins(pins: readonly PinnedRange[]): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < pins.length; i++) {
    for (let j = i + 1; j < pins.length; j++) {
      const a = pins[i];
      const b = pins[j];
      if (a.track === b.track && a.seq.start < b.seq.end && b.seq.start < a.seq.end) {
        out.add(i);
        out.add(j);
      }
    }
  }
  return out;
}

// A pin touches a clip partially if it overlaps the clip without covering it.
export function partialPinClips(pins: readonly PinnedRange[], clips: readonly TimelineClip[]): string[] {
  const ids: string[] = [];
  for (const c of clips) {
    const r = clipRange(c);
    if (!r) continue;
    const partial = pins.some(
      (p) => p.track === TRACK_V1 && p.seq.start < r.end && r.start < p.seq.end && !(p.seq.start <= r.start && p.seq.end >= r.end),
    );
    if (partial) ids.push(c.clip_id);
  }
  return ids;
}

export interface PinGate {
  mode: 'native' | 'demo';
  busy: boolean;
  hasProject: boolean;
}

export function pinBlockedReason({ mode, busy, hasProject }: PinGate): string | null {
  if (mode === 'demo') return 'Pinning needs the native app; the browser demo cannot save it.';
  if (!hasProject) return 'Open a project to pin ranges.';
  if (busy) return 'Another edit is in progress.';
  return null;
}

export type ClipPinAction =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; description: string; request: EditRequest };

// Pin / unpin the selected clip's exact whole sequence range. Unpin is offered
// only when a pin equals that range exactly, and removes only that pin.
export function clipPinAction(
  gate: PinGate,
  clips: readonly TimelineClip[],
  pins: readonly PinnedRange[],
  selectedId: string | null,
): ClipPinAction {
  const blocked = pinBlockedReason(gate);
  const clip = selectedId === null ? undefined : clips.find((c) => c.clip_id === selectedId);
  const range = clip ? clipRange(clip) : null;
  const exact = range !== null && pins.some((p) => p.track === TRACK_V1 && rangesEqual(p.seq, range));
  const label = exact ? 'Unpin clip range' : 'Pin clip range';
  if (blocked !== null) return { kind: 'disabled', label, reason: blocked };
  if (!clip) return { kind: 'disabled', label, reason: 'Select a clip to pin its range.' };
  if (range === null) return { kind: 'disabled', label, reason: 'This clip position is too large to pin exactly.' };
  return {
    kind: 'ready',
    label,
    description: exact
      ? `Remove the pin that exactly matches the selected clip. Other pins stay. ${PIN_EXPLAINER}`
      : `Pin the selected clip's whole range. ${PIN_EXPLAINER}`,
    request: setPinnedRangeRequest(range, !exact),
  };
}

// Pin a typed frame range (only adds; removal is per listed pin).
export function rangePinAction(
  gate: PinGate,
  startText: string,
  endText: string,
  grid: bigint | null,
  sequenceEnd: number,
): ClipPinAction {
  const label = 'Pin frames';
  const blocked = pinBlockedReason(gate);
  if (blocked !== null) return { kind: 'disabled', label, reason: blocked };
  const r = frameRangeToFlicks(startText, endText, grid, sequenceEnd);
  if (!r.ok) return { kind: 'disabled', label, reason: r.reason };
  return {
    kind: 'ready',
    label,
    description: `Pin this exact frame range. ${PIN_EXPLAINER} ${PIN_PARTIAL_NOTE}`,
    request: setPinnedRangeRequest(r.range, true),
  };
}

// Batch pin: identify clips that are not yet pinned and offer to pin them all.
// Each unpinned clip gets its own whole-range pin request; already-pinned clips
// are skipped so the operation is idempotent.
export type PinAllAction =
  | { kind: 'disabled'; label: string; reason: string }
  | { kind: 'ready'; label: string; description: string; count: number };

export function pinAllClipsAction(
  gate: PinGate,
  clips: readonly TimelineClip[],
  pins: readonly PinnedRange[],
): PinAllAction {
  const label = 'Pin All Clips';
  const blocked = pinBlockedReason(gate);
  if (blocked !== null) return { kind: 'disabled', label, reason: blocked };
  if (clips.length === 0) return { kind: 'disabled', label, reason: 'No clips to pin.' };
  const unpinned = clips.filter((c) => {
    const r = clipRange(c);
    if (!r) return false;
    return !pins.some((p) => p.track === TRACK_V1 && rangesEqual(p.seq, r));
  });
  if (unpinned.length === 0) return { kind: 'disabled', label, reason: 'All clips are already pinned.' };
  return {
    kind: 'ready',
    label,
    description: `Pin all ${unpinned.length} unpinned clip${unpinned.length === 1 ? '' : 's'}. ${PIN_EXPLAINER}`,
    count: unpinned.length,
  };
}

// Build one set_pinned_range request per unpinned clip. Pure — no side effects.
export function buildPinAllRequests(
  clips: readonly TimelineClip[],
  pins: readonly PinnedRange[],
): SetPinnedRangeRequest[] {
  const requests: SetPinnedRangeRequest[] = [];
  for (const c of clips) {
    const r = clipRange(c);
    if (!r) continue;
    if (pins.some((p) => p.track === TRACK_V1 && rangesEqual(p.seq, r))) continue;
    requests.push(setPinnedRangeRequest(r, true));
  }
  return requests;
}

// Remove exactly the listed pin (never a toggle, never a neighbour).
export function unpinAction(gate: PinGate, pins: readonly PinnedRange[], pin: PinnedRange): ClipPinAction {
  const label = 'Unpin';
  const blocked = pinBlockedReason(gate);
  if (blocked !== null) return { kind: 'disabled', label, reason: blocked };
  if (pin.track !== TRACK_V1) return { kind: 'disabled', label, reason: 'Only V1 pins can be changed here.' };
  if (!pins.some((p) => p.track === pin.track && rangesEqual(p.seq, pin.seq))) {
    return { kind: 'disabled', label, reason: 'That pin no longer exists.' };
  }
  return {
    kind: 'ready',
    label,
    description: 'Remove only this pinned range.',
    request: setPinnedRangeRequest(pin.seq, false),
  };
}

// Message to display after a pin edit attempt. A successful edit always clears
// any prior error so a stale alert from a previous failure does not linger.
export function pinEditMessage(ok: boolean): string | null {
  if (ok) return null;
  return 'Pin change was not applied; the list shows the current state.';
}
