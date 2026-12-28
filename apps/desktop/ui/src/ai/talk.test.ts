import assert from 'node:assert/strict';
import { test } from 'node:test';
import { begin, changeLast, fromWords, noted, picturesIn } from './talk.ts';

const look = { tool: 'look_at_footage', done: true, ok: true, pictures: 12, count: 12, error: null };

test('kept words become questions with their answers, and advice stands alone', () => {
  const talks = fromWords([
    { who: null, text: 'Sprav film' },
    { who: 'gpt', text: 'Hotovo.', steps: 2 },
    { who: 'claude', text: 'Skráť záver.', advice: true },
    { who: null, text: 'Skráť ho' },
  ]);
  assert.deepEqual(
    talks.map((t) => [t.request, t.reply, t.advice, t.steps]),
    [
      ['Sprav film', 'Hotovo.', false, 2],
      [null, 'Skráť záver.', true, 0],
      ['Skráť ho', null, false, 0],
    ],
  );
});

test('work of an AI from outside gets its own place', () => {
  let talks = begin([], 'Sprav film');
  talks = noted(talks, look);
  talks = changeLast(talks, (t) => ({ ...t, reply: 'Hotovo.', running: false }));
  talks = noted(noted(talks, look), look);
  assert.equal(talks.length, 2);
  assert.equal(talks[1]!.request, null);
  assert.equal(talks[1]!.log.length, 2);
  assert.equal(picturesIn(talks), 36);
});
