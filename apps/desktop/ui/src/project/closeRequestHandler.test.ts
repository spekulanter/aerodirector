import { shouldBlockNativeClose } from './unsavedChangesGuard.ts';

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

// shouldBlockNativeClose: dirty + hasProject → block
assertEqual(shouldBlockNativeClose(true, true), true, 'dirty project should block native close');

// shouldBlockNativeClose: clean + hasProject → allow
assertEqual(shouldBlockNativeClose(false, true), false, 'clean project should allow native close');

// shouldBlockNativeClose: no project → allow regardless of dirty flag
assertEqual(shouldBlockNativeClose(false, false), false, 'no project clean should allow native close');
assertEqual(shouldBlockNativeClose(true, false), false, 'no project dirty should allow native close');

console.log('closeRequestHandler.test.ts passed');
