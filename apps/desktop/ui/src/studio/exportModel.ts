// Pure Export dialog destination decisions, kept framework-free so they can be
// unit tested with `node --experimental-strip-types` (same convention as
// ./pinModel.ts). The backend stays the authority on overwrite and job outcome;
// this only decides which path the dialog shows and which path Start Export
// hands to the existing export command.
import type { ExportPreset, JobState, JobStatus } from '../bindings';

// The OS save dialog's suggested file name for a preset.
export function defaultExportName(preset: ExportPreset): string {
  switch (preset) {
    case 'ExportSource': return 'export-source.mp4';
    case 'Export720p': return 'export-720p.mp4';
    case 'Export1080p': return 'export-1080p.mp4';
    case 'Export4K30': return 'export-4k.mp4';
    case 'Export1080pVertical': return 'export-1080p-vertical.mp4';
    case 'Export4KVertical': return 'export-4k-vertical.mp4';
  }
}

// Result of the Choose Output picker: a picked path becomes the visible
// destination; cancelling the picker (null) keeps whatever was chosen before,
// including "nothing chosen yet". Cancellation never clears or fabricates a
// path.
export function applyPickerResult(
  currentPath: string | null,
  pickedPath: string | null,
): string | null {
  return pickedPath ?? currentPath;
}

export type StartExportResolution =
  | { kind: 'export'; path: string }
  | { kind: 'cancelled' };

// The path Start Export uses. A destination chosen via Choose Output is used
// directly; without one the dialog falls back to the pre-existing inline
// picker, whose result then decides export vs cancellation.
export function resolveStartExport(
  chosenPath: string | null,
  pickedPath: string | null,
): StartExportResolution {
  if (chosenPath !== null) return { kind: 'export', path: chosenPath };
  if (pickedPath === null) return { kind: 'cancelled' };
  return { kind: 'export', path: pickedPath };
}

// Whether the ExportDialog should expose the Start Export button for a retry.
// Only Failed and Cancelled jobs are retryable; a Done job is a completed
// export and must not silently re-enter the export flow.
export function canRetryExport(state: JobState | null | undefined): boolean {
  return state === 'Failed' || state === 'Cancelled';
}

// Whether the ExportDialog should show the output-settings form. The form is
// shown before any export starts and again after a retryable (Failed or
// Cancelled) job so the user can change options before Start Export re-runs —
// a retry always uses the currently visible form state, never the failed
// job's original options. Editing is safe: the form only mutates dialog
// state, overwrite stays explicitly consented, and the backend remains the
// authority on overwrite and job outcome. Locked to canRetryExport so the
// form is visible exactly when the retry button is (a missing job state also
// shows both, matching the dialog's !activeJob button branch).
export function canEditExportSettings(state: JobState | null | undefined): boolean {
  return state === null || state === undefined || canRetryExport(state);
}

// The "Show in folder" action is visible only when the export has completed
// and the backend reported a non-empty output path. Running, queued, failed
// and cancelled jobs never show the action.
export function canShowInFolder(job: JobStatus | null | undefined): boolean {
  return (
    job !== null &&
    job !== undefined &&
    job.state === 'Done' &&
    job.completion !== null &&
    job.completion !== undefined &&
    typeof job.completion.path === 'string' &&
    job.completion.path.length > 0
  );
}

// Export progress as a percentage (0-100). Prefers the backend's overall
// percent when available; otherwise falls back to the frame ratio. Returns
// null when no progress data is available (job not started, no frames, or
// zero total frames). Pure — no side effects, safe for useMemo.
export interface ExportProgressInput {
  readonly percent: number | null;
  readonly frames_done: number | null;
  readonly total_frames: number | null;
}

export function computeExportProgress(job: ExportProgressInput): number | null {
  if (job.percent !== null) return job.percent;
  if (job.frames_done !== null && job.total_frames !== null && job.total_frames > 0) {
    return (job.frames_done / job.total_frames) * 100;
  }
  return null;
}

// Output-resolution choices map to explicit backend presets. `Source` retains
// the project's dimensions; fixed-size choices have their own render targets.
export type ExportResolutionPreset =
  | 'Source'
  | '720p'
  | '1080p'
  | '4K'
  | '1080pVertical'
  | '4KVertical';

export interface ResolutionPresetInfo {
  readonly label: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly aspectRatio: string;
  readonly backendPreset: ExportPreset;
}

export const RESOLUTION_PRESETS: Readonly<Record<ExportResolutionPreset, ResolutionPresetInfo>> = {
  Source: { label: 'Source (Project Resolution)', width: null, height: null, aspectRatio: '—', backendPreset: 'ExportSource' },
  '720p': { label: '720p (1280×720)', width: 1280, height: 720, aspectRatio: '16:9', backendPreset: 'Export720p' },
  '1080p': { label: '1080p (1920×1080)', width: 1920, height: 1080, aspectRatio: '16:9', backendPreset: 'Export1080p' },
  '4K': { label: '4K (3840×2160)', width: 3840, height: 2160, aspectRatio: '16:9', backendPreset: 'Export4K30' },
  '1080pVertical': { label: '1080p Vertical (1080×1920)', width: 1080, height: 1920, aspectRatio: '9:16', backendPreset: 'Export1080pVertical' },
  '4KVertical': { label: '4K Vertical (2160×3840)', width: 2160, height: 3840, aspectRatio: '9:16', backendPreset: 'Export4KVertical' },
};

export function resolutionPresetToBackend(preset: ExportResolutionPreset): ExportPreset {
  return RESOLUTION_PRESETS[preset].backendPreset;
}

export function isVerticalPreset(preset: ExportResolutionPreset): boolean {
  return preset === '1080pVertical' || preset === '4KVertical';
}

export function formatResolutionDimensions(preset: ExportResolutionPreset): string {
  const { width, height } = RESOLUTION_PRESETS[preset];
  return width === null || height === null ? 'Source' : `${width}×${height}`;
}
