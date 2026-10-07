// Behavior check for the generated-Result unwrap. Self-asserting script.
// Run: node --experimental-strip-types src/api/adapter.test.ts
import { CommandError, unwrapResult } from './adapter.ts';

const ok = unwrapResult({ status: 'ok', data: { revision: '7' } });
if (ok.revision !== '7') throw new Error('ok data lost');

let caught: unknown = null;
try {
  unwrapResult({ status: 'error', error: { code: 'stale_revision', message: 'expected Rev(0), current Rev(4)' } });
} catch (e) {
  caught = e;
}
if (!(caught instanceof CommandError)) throw new Error('typed error not thrown');
if (caught.code !== 'stale_revision') throw new Error('error code lost');
if (!caught.message.includes('current Rev(4)')) throw new Error('error message lost');

console.log('adapter.test.ts passed');
