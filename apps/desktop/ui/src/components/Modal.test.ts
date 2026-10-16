import { getNextFocusIndex } from './focusTrap.ts';

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

// Forward cycling
assertEqual(getNextFocusIndex(0, 3, 'forward'), 1, 'forward from first');
assertEqual(getNextFocusIndex(1, 3, 'forward'), 2, 'forward from middle');
assertEqual(getNextFocusIndex(2, 3, 'forward'), 0, 'forward wraps to first');

// Backward cycling
assertEqual(getNextFocusIndex(2, 3, 'backward'), 1, 'backward from last');
assertEqual(getNextFocusIndex(1, 3, 'backward'), 0, 'backward from middle');
assertEqual(getNextFocusIndex(0, 3, 'backward'), 2, 'backward wraps to last');

// Single element
assertEqual(getNextFocusIndex(0, 1, 'forward'), 0, 'single element forward');
assertEqual(getNextFocusIndex(0, 1, 'backward'), 0, 'single element backward');

// Zero elements
assertEqual(getNextFocusIndex(-1, 0, 'forward'), -1, 'zero elements forward');
assertEqual(getNextFocusIndex(-1, 0, 'backward'), -1, 'zero elements backward');

// Two elements
assertEqual(getNextFocusIndex(0, 2, 'forward'), 1, 'two elements forward');
assertEqual(getNextFocusIndex(1, 2, 'forward'), 0, 'two elements forward wrap');
assertEqual(getNextFocusIndex(1, 2, 'backward'), 0, 'two elements backward');
assertEqual(getNextFocusIndex(0, 2, 'backward'), 1, 'two elements backward wrap');

console.log('Modal.test.ts passed');
