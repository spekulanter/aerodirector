// Focused checks for the import feedback formatting helpers.
// Self-asserting script: node --experimental-strip-types src/screens/importFeedbackModel.test.ts
import { formatWallTime, importCompletionLabel, importStatusLabel, importStateIcon } from './importFeedbackModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// formatWallTime: sub-minute durations show seconds only.
assert(formatWallTime(0) === '0s', 'zero ms');
assert(formatWallTime(500) === '0s', 'sub-second rounds down');
assert(formatWallTime(4999) === '4s', '4.9s floors to 4s');
assert(formatWallTime(30000) === '30s', '30 seconds');
assert(formatWallTime(59999) === '59s', '59.9s floors to 59s');

// formatWallTime: minute-and-second durations.
assert(formatWallTime(60000) === '1m 0s', 'exactly one minute');
assert(formatWallTime(90000) === '1m 30s', 'one minute thirty seconds');
assert(formatWallTime(125000) === '2m 5s', 'two minutes five seconds');

// importStatusLabel: file count and pluralisation.
assert(importStatusLabel(1, 'Running') === 'Importing 1 file...', 'singular running');
assert(importStatusLabel(3, 'Running') === 'Importing 3 files...', 'plural running');
assert(importStatusLabel(2, 'Queued') === 'Queued 2 files for import...', 'plural queued');
assert(importStatusLabel(1, 'Queued') === 'Queued 1 file for import...', 'singular queued');

// importStatusLabel: unknown state falls back to a generic label.
assert(importStatusLabel(2, 'Done') === 'Import done', 'done fallback');

// importCompletionLabel: pluralisation and time formatting.
assert(importCompletionLabel(1, 5000) === 'Imported 1 file in 5s', 'singular completion');
assert(importCompletionLabel(3, 90000) === 'Imported 3 files in 1m 30s', 'plural completion with minutes');

// importStateIcon: each known state maps to a distinct icon.
assert(importStateIcon('Queued') === '⏳', 'queued icon');
assert(importStateIcon('Running') === '🔄', 'running icon');
assert(importStateIcon('Done') === '✓', 'done icon');
assert(importStateIcon('Failed') === '✗', 'failed icon');
assert(importStateIcon('Cancelled') === '⊘', 'cancelled icon');
assert(importStateIcon('Unknown') === '', 'unknown state has no icon');

console.log('importFeedbackModel.test.ts passed');
export {};
