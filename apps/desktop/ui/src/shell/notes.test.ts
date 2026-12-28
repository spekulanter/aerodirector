import assert from 'node:assert/strict';
import test from 'node:test';
import { noteLines } from './notes.ts';

test('notes of a release become plain lines', () => {
  const notes = '### Pridané\r\n\r\n- **Grafika.** Značky, ktoré sa\r\n  držia miesta.\r\n- [Návod](https://x.y) je `tu`\r\n\r\nKoniec.\r\n\r\n---\r\nWindows: ...';
  assert.deepEqual(noteLines(notes), [
    { kind: 'head', text: 'Pridané' },
    { kind: 'item', text: 'Grafika. Značky, ktoré sa držia miesta.' },
    { kind: 'item', text: 'Návod je tu' },
    { kind: 'text', text: 'Koniec.' },
  ]);
  assert.deepEqual(noteLines(''), []);
});
