// Focused checks for the shared playhead.
// Self-asserting script, same convention as ./pinModel.test.ts.
// Run: node --experimental-strip-types src/studio/playheadSync.test.ts
import { currentPlayhead, publishPlayhead, subscribePlayhead } from './playheadSync.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Publishing tells subscribers who moved the playhead and remembers the value.
{
  const seen: Array<[number, string]> = [];
  const off = subscribePlayhead((f, s) => seen.push([f, s]));
  publishPlayhead(1234, 'timeline');
  assert(seen.length === 1 && seen[0][0] === 1234 && seen[0][1] === 'timeline', 'subscriber called');
  assert(currentPlayhead() === 1234, 'last value remembered');
  off();
  publishPlayhead(5, 'player');
  assert(seen.length === 1, 'unsubscribed');
}

console.log('playheadSync: ok');
