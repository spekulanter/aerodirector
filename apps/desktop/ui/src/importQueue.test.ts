import { strict as assert } from 'node:assert';
import { removeAtIndex, addUnique, fileDisplayName } from './importQueue.ts';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL: ${name}`);
    console.log(`    ${e}`);
  }
}

console.log('importQueue tests');

test('removeAtIndex removes the element at the given index', () => {
  const result = removeAtIndex(['a.mp4', 'b.mp4', 'c.mp4'], 1);
  assert.deepEqual(result, ['a.mp4', 'c.mp4']);
});

test('removeAtIndex returns same array for out-of-bounds index', () => {
  const original = ['a.mp4', 'b.mp4'];
  assert.ok(removeAtIndex(original, -1) === original);
  assert.ok(removeAtIndex(original, 5) === original);
});

test('removeAtIndex returns empty array when removing last element', () => {
  assert.deepEqual(removeAtIndex(['a.mp4'], 0), []);
});

test('removeAtIndex does not mutate original', () => {
  const original = ['a.mp4', 'b.mp4'];
  const result = removeAtIndex(original, 0);
  assert.deepEqual(original, ['a.mp4', 'b.mp4']);
  assert.deepEqual(result, ['b.mp4']);
});

test('addUnique appends non-duplicate paths', () => {
  assert.deepEqual(addUnique(['a.mp4'], ['b.mp4', 'c.mp4']), ['a.mp4', 'b.mp4', 'c.mp4']);
});

test('addUnique skips duplicates', () => {
  assert.deepEqual(addUnique(['a.mp4', 'b.mp4'], ['b.mp4', 'c.mp4']), ['a.mp4', 'b.mp4', 'c.mp4']);
});

test('addUnique returns existing when incoming is empty', () => {
  const existing = ['a.mp4'];
  assert.ok(addUnique(existing, []) === existing);
});

test('addUnique returns new array when incoming has novel paths', () => {
  const existing = ['a.mp4'];
  const result = addUnique(existing, ['b.mp4']);
  assert.ok(result !== existing);
  assert.deepEqual(result, ['a.mp4', 'b.mp4']);
});

test('fileDisplayName extracts filename from Unix path', () => {
  assert.equal(fileDisplayName('/home/user/video/clip.mp4'), 'clip.mp4');
});

test('fileDisplayName extracts filename from Windows path', () => {
  assert.equal(fileDisplayName('C:\\Users\\user\\clip.mp4'), 'clip.mp4');
});

test('fileDisplayName returns input when no separator found', () => {
  assert.equal(fileDisplayName('clip.mp4'), 'clip.mp4');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
