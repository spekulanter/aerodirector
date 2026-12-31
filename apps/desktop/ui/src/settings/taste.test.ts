import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findingText, secondsText } from './taste.ts';

const about = { id: '', on: true };

test('times are short', () => {
  assert.deepEqual([4200, 9400, 14_300, 65_000].map(secondsText), ['4 s', '9,5 s', '14 s', '1 min 5 s']);
});

test('what was learnt is said in plain words', () => {
  assert.equal(
    findingText({ ...about, what: 'joins', hard: 20, blend: 60, black: 0, dash: 20, blend_ms: 1034 }),
    'Ako spájaš zábery: prelínanie 60 % (asi 1 s), obyčajný strih 20 % a rýchly nájazd cez strih 20 %.',
  );
  assert.equal(findingText({ ...about, what: 'moves', kinds: ['still', 'push_in'] }), 'Kamera najčastejšie stojí a približuje sa.');
  // The engine writes the names of transitions without gaps.
  assert.equal(
    findingText({ ...about, what: 'avoids', kind: 'join', name: 'zoomblend', times: 3 }),
    'Prechod „Prelínanie so zoomom“ zvykneš dať preč (3-krát).',
  );
  assert.equal(findingText({ ...about, what: 'likes', kind: 'font', name: 'Georgia', times: 5 }), 'Písmo „Georgia“ si pridávaš (5-krát).');
  assert.equal(findingText({ ...about, what: 'likes', kind: 'join', name: 'hard', times: 6 }), 'Obyčajný strih si pridávaš (6-krát).');
});
