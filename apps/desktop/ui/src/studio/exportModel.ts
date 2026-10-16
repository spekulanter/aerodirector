// Pure Export dialog destination decisions, kept framework-free so they can be
// unit tested with `node --experimental-strip-types` (same convention as
// ./pinModel.ts). The backend stays the authority on overwrite and job outcome;
// this only decides which path the dialog shows and which path Start Export
// hands to the existing export command.
import type { ExportPreset, JobStatus } from '../bindings';

// The OS save dialog's suggested file name for a preset.
export function defaultExportName(preset: ExportPreset): string {
  return preset === 'Export4K30' ? 'export-4k.mp4' : 'export-1080p.mp4';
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
