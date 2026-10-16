// Focused checks for export destination decisions: picker adoption, picker
// cancellation and the path Start Export actually uses.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/exportModel.test.ts
import {
  defaultExportName,
  applyPickerResult,
  resolveStartExport,
  canShowInFolder,
} from './exportModel.ts';
import type { JobStatus } from '../bindings.ts';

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

// canShowInFolder: visible only for Done jobs with a non-empty completion path.
function makeJob(overrides: Partial<JobStatus>): JobStatus {
  return {
    id: 1,
    kind: 'Export',
    state: 'Done',
    percent: 100,
    frames_done: 300,
    total_frames: 300,
    completion: { path: '/videos/out.mp4', revision: 'abc', wall_time_ms: 1000, imported: [], thumbnails: [], one_tap: null, regeneration: null },
    error: null,
    ...overrides,
  } as JobStatus;
}

assert(canShowInFolder(null) === false, 'null job hides the action');
assert(canShowInFolder(undefined) === false, 'undefined job hides the action');
assert(canShowInFolder(makeJob({ state: 'Running' })) === false, 'Running hides the action');
assert(canShowInFolder(makeJob({ state: 'Failed' })) === false, 'Failed hides the action');
assert(canShowInFolder(makeJob({ state: 'Cancelled' })) === false, 'Cancelled hides the action');
assert(canShowInFolder(makeJob({ state: 'Queued' })) === false, 'Queued hides the action');
assert(canShowInFolder(makeJob({ completion: null })) === false, 'null completion hides the action');
assert(canShowInFolder(makeJob({ completion: { path: '', revision: null, wall_time_ms: 0, imported: [], thumbnails: [], one_tap: null, regeneration: null } })) === false, 'empty path hides the action');
assert(canShowInFolder(makeJob({ state: 'Done' })) === true, 'Done with path shows the action');

console.log('exportModel.test.ts: all checks passed');
