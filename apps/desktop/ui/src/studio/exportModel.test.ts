// Focused checks for export destination decisions: picker adoption, picker
// cancellation and the path Start Export actually uses.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/exportModel.test.ts
import {
  defaultExportName,
  applyPickerResult,
  resolveStartExport,
  canRetryExport,
  canEditExportSettings,
  canShowInFolder,
  computeExportProgress,
  resolutionPresetToBackend,
  isVerticalPreset,
  formatResolutionDimensions,
  RESOLUTION_PRESETS,
} from './exportModel.ts';
import type { JobStatus } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Default save-dialog names follow the preset.
assert(defaultExportName('Export1080p') === 'export-1080p.mp4', '1080p default name');
assert(defaultExportName('Export4K30') === 'export-4k.mp4', '4K default name');
assert(defaultExportName('ExportSource') === 'export-source.mp4', 'source default name');
assert(defaultExportName('Export720p') === 'export-720p.mp4', '720p default name');
assert(defaultExportName('Export1080pVertical') === 'export-1080p-vertical.mp4', 'vertical 1080p default name');
assert(defaultExportName('Export4KVertical') === 'export-4k-vertical.mp4', 'vertical 4K default name');

assert(resolutionPresetToBackend('Source') === 'ExportSource', 'Source maps to source rendering');
assert(resolutionPresetToBackend('720p') === 'Export720p', '720p maps to 720p rendering');
assert(resolutionPresetToBackend('1080p') === 'Export1080p', '1080p maps to 1080p rendering');
assert(resolutionPresetToBackend('4K') === 'Export4K30', '4K maps to 4K rendering');
assert(resolutionPresetToBackend('1080pVertical') === 'Export1080pVertical', 'vertical 1080p maps correctly');
assert(resolutionPresetToBackend('4KVertical') === 'Export4KVertical', 'vertical 4K maps correctly');
assert(RESOLUTION_PRESETS.Source.width === null, 'Source does not hard-code output dimensions');
assert(formatResolutionDimensions('4KVertical') === '2160×3840', 'vertical dimensions are explicit');
assert(isVerticalPreset('1080pVertical') && isVerticalPreset('4KVertical'), 'vertical formats are identified');
assert(!isVerticalPreset('Source') && !isVerticalPreset('4K'), 'landscape/source formats are not vertical');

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

// Settings form visibility is locked to the retry button: whenever Start
// Export is offered, the output settings must be editable so the retry can
// use freshly chosen options instead of silently reusing the previous ones.
assert(canEditExportSettings('Failed') === true, 'settings editable after Failed');
assert(canEditExportSettings('Cancelled') === true, 'settings editable after Cancelled');
assert(canEditExportSettings('Done') === false, 'settings hidden after Done');
assert(canEditExportSettings('Running') === false, 'settings hidden while Running');
assert(canEditExportSettings('Queued') === false, 'settings hidden while Queued');
assert(canEditExportSettings(null) === true, 'settings shown before any job');
assert(canEditExportSettings(undefined) === true, 'settings shown with no job');
for (const state of ['Queued', 'Running', 'Done', 'Failed', 'Cancelled'] as const) {
  assert(
    canEditExportSettings(state) === canRetryExport(state),
    `form visibility matches retry button for ${state}`,
  );
}

// Regression (PR #138 follow-up): after a Failed job the user changes a
// setting (here the destination) and retries — the retry must resolve
// against the current form state, not the failed job's original options.
assert(canEditExportSettings('Failed') === true, 'gate open to edit before retry');
const editedDestination = applyPickerResult(null, '/videos/fixed.mp4');
const retryAfterEdit = resolveStartExport(editedDestination, null);
assert(
  retryAfterEdit.kind === 'export' && retryAfterEdit.path === '/videos/fixed.mp4',
  'retry after editing uses the newly chosen destination',
);

// Done stays terminal: no retry button and no settings form.
assert(
  canRetryExport('Done') === false && canEditExportSettings('Done') === false,
  'Done remains non-retryable with settings hidden',
);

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
