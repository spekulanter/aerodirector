import assert from 'node:assert/strict';
import test from 'node:test';
import { areMixed, hasSize, idOf, megabytes, missingOf, sizeToUse } from './sizes.ts';
import type { Ready, ReadySize } from './model.ts';

const size = (quality: '2k' | '4k', here: boolean): ReadySize => ({ quality, here, bytes: quality === '2k' ? 6_000_000 : 20_000_000 });
const opening = (id: string, ...sizes: ReadySize[]): Ready => ({ id, name: id, about: '', role: 'intro', drone: 'any', sizes, own: null });
const own: Ready = {
  ...opening('own1'),
  drone: null,
  own: { pictures: [], preview: '', milliseconds: 5000, quality: '4k', title: null },
};

test('the biggest size on this computer is used, and the biggest there is when none is', () => {
  assert.equal(sizeToUse(opening('a', size('2k', true), size('4k', true)), 'all')?.quality, '4k');
  assert.equal(sizeToUse(opening('a', size('2k', true), size('4k', false)), 'all')?.quality, '2k');
  assert.equal(sizeToUse(opening('a', size('2k', false), size('4k', false)), 'all')?.quality, '4k');
  assert.equal(sizeToUse(opening('a', size('2k', true), size('4k', true)), '2k')?.quality, '2k');
  assert.equal(sizeToUse(opening('a', size('2k', true)), '4k'), null);
  assert.equal(sizeToUse(own, 'all'), null);
});

test('the filter shows what can be had in that size', () => {
  const both = opening('a', size('2k', true), size('4k', false));
  assert.equal(hasSize(both, '4k'), true);
  assert.equal(hasSize(opening('b', size('2k', true)), '4k'), false);
  assert.equal(hasSize(own, '4k'), true);
  assert.equal(hasSize(own, '2k'), false);
  assert.equal(hasSize(own, 'all'), true);
  assert.equal(areMixed([own, opening('b', size('2k', true))]), true);
  assert.equal(areMixed([own, opening('b', size('4k', true))]), false);
});

test('only what is missing is fetched, one size of each without a filter', () => {
  const list = [opening('a', size('2k', true), size('4k', false)), opening('b', size('2k', false), size('4k', false)), own];
  assert.deepEqual(missingOf(list, 'all'), { keys: ['b@2k'], bytes: 6_000_000 });
  assert.deepEqual(missingOf(list, '4k'), { keys: ['a@4k', 'b@4k'], bytes: 40_000_000 });
  assert.equal(idOf('a@4k'), 'a');
  assert.equal(idOf('none'), 'none');
  assert.equal(megabytes(23_400_000), '23\u00a0MB');
});
