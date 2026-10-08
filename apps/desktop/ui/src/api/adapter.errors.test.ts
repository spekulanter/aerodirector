// Error normalization for IPC rejections. Self-asserting script.
// Run: node --experimental-strip-types src/api/adapter.errors.test.ts
import { CommandError, unwrapResult } from './adapter.ts';

function fail(error: unknown): CommandError {
  try {
    unwrapResult({ status: 'error', error } as never);
  } catch (e) {
    if (e instanceof CommandError) return e;
    throw new Error('non-CommandError thrown');
  }
  throw new Error('did not throw');
}

const structured = fail({ code: 'stale_revision', message: 'expected Rev(0)' });
if (structured.code !== 'stale_revision' || structured.message !== 'expected Rev(0)') throw new Error('structured ApiError not preserved');

const str = fail('project_new not allowed. Command not found');
if (str.code !== 'ipc' || str.message !== 'project_new not allowed. Command not found') throw new Error('string rejection lost');

for (const bad of [undefined, null, '', 42, {}, { code: 1, message: 'x' }, { code: 'x' }]) {
  const e = fail(bad);
  if (e.code !== 'ipc' || e.message === '') throw new Error(`malformed ${JSON.stringify(bad)} not normalized`);
}

const fromError = fail(new Error('boom'));
if (fromError.code !== 'ipc' || fromError.message !== 'boom') throw new Error('Error instance lost');

console.log('adapter.errors.test.ts passed');
