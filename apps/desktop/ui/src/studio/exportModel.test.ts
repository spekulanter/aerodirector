// Focused checks for export destination decisions: picker adoption, picker
// cancellation and the path Start Export actually uses.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/exportModel.test.ts
import {
  defaultExportName,
  applyPickerResult,
  resolveStartExport,
  canRetryExport,
  computeExportProgress,
} from './exportModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Default save-dialog names follow the preset.
assert(defaultExportName('Export1080p') === 'export-1080p.mp4', '1080p default name');
assert(defaultExportName('Export4K30') === 'export-4k.mp4', '4K default name');

// Choose Output: a picked path becomes the visible destination.
assert(applyPickerResult(null, '/videos/out.mp4') === '/videos/out.mp4', 'first pick adopts the path');
assert(applyPickerResult('/videos/old.mp4', '/videos/new.mp4') === '/videos/new.mp4', 're-pick replaces the destination');

// Choose Output cancelled: the previous destination (or none) is kept —
// cancellation never clears or fabricates a path.
assert(applyPickerResult(null, null) === null, 'cancel with nothing chosen stays unchosen');
assert(applyPickerResult('/videos/old.mp4', null) === '/videos/old.mp4', 'cancel keeps the previous destination');

// Start Export with a chosen destination uses it directly (no picker needed).
const chosen = resolveStartExport('/videos/chosen.mp4', null);
assert(chosen.kind === 'export' && chosen.path === '/videos/chosen.mp4', 'chosen destination is exported to');

// Start Export without a chosen destination falls back to the inline picker.
const fallback = resolveStartExport(null, '/videos/picked.mp4');
assert(fallback.kind === 'export' && fallback.path === '/videos/picked.mp4', 'inline picker result is exported to');

// Inline picker cancelled with nothing chosen: no export (current semantics).
const cancelled = resolveStartExport(null, null);
assert(cancelled.kind === 'cancelled', 'cancelled inline picker aborts the export');

// The chosen destination wins over a stale picker result (defensive: the
// dialog only opens the picker when nothing is chosen).
const both = resolveStartExport('/videos/chosen.mp4', '/videos/stale.mp4');
assert(both.kind === 'export' && both.path === '/videos/chosen.mp4', 'chosen destination outranks a picker result');

// Retry after failure: only Failed and Cancelled are retryable.
assert(canRetryExport('Failed') === true, 'Failed is retryable');
assert(canRetryExport('Cancelled') === true, 'Cancelled is retryable');
assert(canRetryExport('Done') === false, 'Done is not retryable (completed export)');
assert(canRetryExport('Running') === false, 'Running is not retryable');
assert(canRetryExport('Queued') === false, 'Queued is not retryable');
assert(canRetryExport(null) === false, 'null state is not retryable');
assert(canRetryExport(undefined) === false, 'undefined state is not retryable');

// computeExportProgress: backend percent is preferred over frame ratio.
assert(computeExportProgress({ percent: 42, frames_done: 100, total_frames: 1000 }) === 42, 'backend percent takes priority');
assert(computeExportProgress({ percent: 0, frames_done: 500, total_frames: 1000 }) === 0, 'zero percent is returned even with frames');

// Frame ratio fallback when percent is null.
assert(computeExportProgress({ percent: null, frames_done: 500, total_frames: 1000 }) === 50, 'frame ratio fallback: 50%');
assert(computeExportProgress({ percent: null, frames_done: 0, total_frames: 1000 }) === 0, 'frame ratio fallback: 0%');
assert(computeExportProgress({ percent: null, frames_done: 1000, total_frames: 1000 }) === 100, 'frame ratio fallback: 100%');

// Null when no progress data is available.
assert(computeExportProgress({ percent: null, frames_done: null, total_frames: null }) === null, 'all null returns null');
assert(computeExportProgress({ percent: null, frames_done: 100, total_frames: null }) === null, 'missing total returns null');
assert(computeExportProgress({ percent: null, frames_done: null, total_frames: 1000 }) === null, 'missing done returns null');

// Zero total frames returns null (avoid division by zero).
assert(computeExportProgress({ percent: null, frames_done: 0, total_frames: 0 }) === null, 'zero total returns null');
assert(computeExportProgress({ percent: null, frames_done: 100, total_frames: 0 }) === null, 'nonzero done with zero total returns null');

console.log('exportModel.test.ts: all checks passed');
