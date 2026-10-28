// Tests for Recent Projects keyboard navigation helpers.
// Run: node --experimental-strip-types src/project/recentProjectsNav.test.ts
import { nextRecentIndex, actionForRecentKey } from './recentProjectsNav.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}
function assertEqual<T>(actual: T, expected: T, what: string) {
  if (actual !== expected) throw new Error(`FAILED: ${what} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('recentProjectsNav tests');

test('nextRecentIndex: move down from start', () => {
  assertEqual(nextRecentIndex(0, 1, 5), 1, 'index 0 + down');
});

test('nextRecentIndex: move up from middle', () => {
  assertEqual(nextRecentIndex(2, -1, 5), 1, 'index 2 + up');
});

test('nextRecentIndex: wrap around at end (down)', () => {
  assertEqual(nextRecentIndex(4, 1, 5), 0, 'wrap at end');
});

test('nextRecentIndex: wrap around at start (up)', () => {
  assertEqual(nextRecentIndex(0, -1, 5), 4, 'wrap at start');
});

test('nextRecentIndex: single item wraps to itself', () => {
  assertEqual(nextRecentIndex(0, 1, 1), 0, 'single down');
  assertEqual(nextRecentIndex(0, -1, 1), 0, 'single up');
});

test('nextRecentIndex: empty list returns -1', () => {
  assertEqual(nextRecentIndex(0, 1, 0), -1, 'empty down');
  assertEqual(nextRecentIndex(-1, -1, 0), -1, 'empty up');
});

test('nextRecentIndex: uninitialised (-1) moving down goes to 0', () => {
  assertEqual(nextRecentIndex(-1, 1, 5), 0, 'uninit down');
});

test('nextRecentIndex: uninitialised (-1) moving up goes to last', () => {
  assertEqual(nextRecentIndex(-1, -1, 5), 4, 'uninit up');
});

test('actionForRecentKey: ArrowUp returns move -1', () => {
  let prevented = false;
  const action = actionForRecentKey({ key: 'ArrowUp', preventDefault: () => { prevented = true; } });
  assert(action.kind === 'move' && action.direction === -1, 'ArrowUp action');
  assert(prevented, 'ArrowUp prevents default');
});

test('actionForRecentKey: ArrowDown returns move 1', () => {
  const action = actionForRecentKey({ key: 'ArrowDown', preventDefault: () => {} });
  assert(action.kind === 'move' && action.direction === 1, 'ArrowDown action');
});

test('actionForRecentKey: Enter returns activate', () => {
  let prevented = false;
  const action = actionForRecentKey({ key: 'Enter', preventDefault: () => { prevented = true; } });
  assert(action.kind === 'activate', 'Enter action');
  assert(prevented, 'Enter prevents default');
});

test('actionForRecentKey: unrelated key returns ignore', () => {
  const action = actionForRecentKey({ key: 'a', preventDefault: () => {} });
  assert(action.kind === 'ignore', 'unrelated key ignored');
});

test('actionForRecentKey: ignore does not preventDefault', () => {
  let prevented = false;
  actionForRecentKey({ key: 'Escape', preventDefault: () => { prevented = true; } });
  assert(!prevented, 'ignore must not prevent default');
});

console.log(`\n${passed} passed`);
