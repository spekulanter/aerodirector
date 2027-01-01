import assert from 'node:assert/strict';
import test from 'node:test';
import { MOODS, moodOf, sampleCuts } from './styles.ts';

test('every style is found under one feeling', () => {
  assert.equal(moodOf({ id: 'fpv', tempo: [116, 128] }), 'action');
  assert.equal(moodOf({ id: 'pokojna-krajina', tempo: [66, 80] }), 'calm');
  // One that somebody saved for themselves.
  assert.equal(moodOf({ id: 'moj-styl', tempo: [70, 80] }), 'calm');
  assert.equal(moodOf({ id: 'moj-styl', tempo: [96, 110] }), 'fresh');
  assert.equal(moodOf({ id: 'moj-styl', tempo: [120, 130] }), 'action');
  assert.equal(new Set(MOODS.map((m) => m.value)).size, 4);
});

test('a sample of a style cuts like the style, only sooner', () => {
  const calm = sampleCuts({ tempo: [66, 80], acts: [{ name: 'a', share: 50, beats: [8] }, { name: 'b', share: 50, beats: [8, 12], peak: true }] });
  const quick = sampleCuts({ tempo: [120, 134], acts: [{ name: 'a', share: 50, beats: [4] }, { name: 'b', share: 50, beats: [2], peak: true }] });
  assert.ok(Math.min(...calm) > 2 * Math.max(...quick), `${calm} ${quick}`);
  for (const ms of [...calm, ...quick]) assert.ok(ms >= 260 && ms <= 1500);
});
