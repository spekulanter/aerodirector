import { decideUnsavedChanges } from './unsavedChangesGuard.ts';

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

// Dirty + has project → must ask
assertEqual(decideUnsavedChanges(true, true), 'ask', 'dirty project should ask');

// Clean + has project → proceed
assertEqual(decideUnsavedChanges(false, true), 'proceed', 'clean project should proceed');

// No project → proceed regardless of dirty flag
assertEqual(decideUnsavedChanges(false, false), 'proceed', 'no project clean should proceed');
assertEqual(decideUnsavedChanges(true, false), 'proceed', 'no project dirty should proceed');

console.log('unsavedChangesGuard.test.ts passed');
