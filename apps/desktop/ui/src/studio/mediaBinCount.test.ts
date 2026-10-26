// Self-asserting test for MediaBin count indicator formatting.
// Run: node --experimental-strip-types src/studio/mediaBinCount.test.ts
import { formatMediaCount } from './mediaBinCount.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Zero items returns empty string (no count shown when bin is empty).
assert(formatMediaCount(0) === '', 'zero items → empty string');

// Negative count returns empty string (defensive).
assert(formatMediaCount(-1) === '', 'negative count → empty string');

// Single item shows (1).
assert(formatMediaCount(1) === '(1)', 'single item → (1)');

// Multiple items show count in parentheses.
assert(formatMediaCount(3) === '(3)', 'three items → (3)');
assert(formatMediaCount(12) === '(12)', 'twelve items → (12)');
assert(formatMediaCount(100) === '(100)', 'hundred items → (100)');

console.log('mediaBinCount: all assertions passed');
