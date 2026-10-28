// Focused checks for subtitle import display helpers.
// Self-asserting script, same convention as ./exportModel.test.ts.
// Run: node --experimental-strip-types src/studio/subtitleModel.test.ts
import { describeSrtImport, formatCaptionTime } from './subtitleModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

assert(formatCaptionTime(0) === '0:00.000', 'zero');
assert(formatCaptionTime(705_600_000) === '0:01.000', 'one second');
assert(formatCaptionTime(61_500 * 705_600) === '1:01.500', 'minute rollover');

assert(
  describeSrtImport({ imported: 3, skipped_empty: 0, trimmed_overlaps: 0, merged: 0 }) ===
    'Imported 3 captions. Undo removes them all.',
  'clean import summary',
);
const text = describeSrtImport({ imported: 1, skipped_empty: 2, trimmed_overlaps: 4, merged: 1 });
assert(text.startsWith('Imported 1 caption '), 'singular noun');
assert(text.includes('4 shortened to avoid overlap'), 'reports trimmed overlaps');
assert(text.includes('1 merged'), 'reports merges');
assert(text.includes('2 empty skipped'), 'reports skipped');

console.log('subtitleModel checks passed');
