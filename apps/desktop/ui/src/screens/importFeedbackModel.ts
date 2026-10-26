// Pure formatting helpers for the Import screen feedback UI. Kept
// framework-free so the logic can be unit tested without a React runtime.

// Format milliseconds as a human-readable elapsed time string.
// Used for both import and export wall time display.
export function formatWallTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

// Build a friendly status label for an in-progress import.
// Shows file count instead of raw job id, so the user sees what is happening.
export function importStatusLabel(fileCount: number, state: string): string {
  const plural = fileCount === 1 ? 'file' : 'files';
  switch (state) {
    case 'Queued':
      return `Queued ${fileCount} ${plural} for import...`;
    case 'Running':
      return `Importing ${fileCount} ${plural}...`;
    default:
      return `Import ${state.toLowerCase()}`;
  }
}

// Build a summary line for a completed import.
// Shows success count and elapsed time.
export function importCompletionLabel(importedCount: number, wallTimeMs: number): string {
  const plural = importedCount === 1 ? 'file' : 'files';
  return `Imported ${importedCount} ${plural} in ${formatWallTime(wallTimeMs)}`;
}

// Visual indicator for import state. Returns an emoji prefix for the status line.
export function importStateIcon(state: string): string {
  switch (state) {
    case 'Queued':
      return '⏳';
    case 'Running':
      return '🔄';
    case 'Done':
      return '✓';
    case 'Failed':
      return '✗';
    case 'Cancelled':
      return '⊘';
    default:
      return '';
  }
}
