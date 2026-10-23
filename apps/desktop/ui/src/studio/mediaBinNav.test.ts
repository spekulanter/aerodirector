// Self-asserting test for MediaBin keyboard navigation index calculation.
// Run: node --experimental-strip-types src/studio/mediaBinNav.test.ts
import { nextMediaIndex } from './mediaBinNav.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// ArrowDown from no selection selects first item.
assert(nextMediaIndex(-1, 'down', 3) === 0, 'down from no selection → first item');

// ArrowDown from first item moves to second.
assert(nextMediaIndex(0, 'down', 3) === 1, 'down from first → second');

// ArrowDown from last item clamps to last.
assert(nextMediaIndex(2, 'down', 3) === 2, 'down from last → clamped to last');

// ArrowUp from first item clamps to first.
assert(nextMediaIndex(0, 'up', 3) === 0, 'up from first → clamped to first');

// ArrowUp from last item moves to previous.
assert(nextMediaIndex(2, 'up', 3) === 1, 'up from last → previous');

// ArrowUp from no selection clamps to first.
assert(nextMediaIndex(-1, 'up', 3) === 0, 'up from no selection → first');

// Single-item list: both directions clamp to 0.
assert(nextMediaIndex(0, 'down', 1) === 0, 'single item down → 0');
assert(nextMediaIndex(0, 'up', 1) === 0, 'single item up → 0');

// Empty list returns 0.
assert(nextMediaIndex(-1, 'down', 0) === 0, 'empty list → 0');

console.log('mediaBinNav: all assertions passed');
