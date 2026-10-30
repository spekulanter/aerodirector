import { strict as assert } from 'node:assert';
import { addUnique, fileDisplayName, removeAtIndex } from './importQueue.ts';

assert.deepEqual(removeAtIndex(['a.mp4', 'b.mp4', 'c.mp4'], 1), ['a.mp4', 'c.mp4']);
const original = ['a.mp4', 'b.mp4'];
assert.equal(removeAtIndex(original, -1), original);
assert.equal(removeAtIndex(original, 2), original);
assert.equal(removeAtIndex(original, 1.5), original);
assert.deepEqual(removeAtIndex(['a.mp4'], 0), []);
assert.deepEqual(original, ['a.mp4', 'b.mp4']);

const unchanged = ['a.mp4'];
assert.equal(addUnique(unchanged, []), unchanged);
assert.deepEqual(addUnique(unchanged, ['b.mp4', 'a.mp4', 'c.mp4']), ['a.mp4', 'b.mp4', 'c.mp4']);
assert.equal(fileDisplayName('/home/user/clip.mp4'), 'clip.mp4');
assert.equal(fileDisplayName('C:\\Users\\user\\clip.mp4'), 'clip.mp4');
assert.equal(fileDisplayName('clip.mp4'), 'clip.mp4');

console.log('importQueue.test.ts passed');
