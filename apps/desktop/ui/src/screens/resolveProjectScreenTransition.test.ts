// Focused regression gate for the project-state-to-screen transition decision
// extracted from App.tsx Shell. Pure helper — no React, no DOM, no vitest.
// Run: node --experimental-strip-types --test src/screens/resolveProjectScreenTransition.test.ts
import { resolveProjectScreenTransition } from './resolveProjectScreenTransition.ts';
import type { Screen } from './types.ts';

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`FAILED: ${label} — expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  }
}

// --- Required coverage (four scenarios from the PR scope) ---

// 1. state null while on Studio → Home
assertEqual(
  resolveProjectScreenTransition(false, 'Studio'),
  'Home',
  'state null while on Studio navigates to Home',
);

// 2. state null while on Import → preserve Import (no transition)
assertEqual(
  resolveProjectScreenTransition(false, 'Import'),
  null,
  'state null while on Import preserves Import',
);

// 3. non-null project while on Home → Studio
assertEqual(
  resolveProjectScreenTransition(true, 'Home'),
  'Studio',
  'non-null project while on Home navigates to Studio',
);

// 4. non-null project while already on Studio → remains Studio (no transition)
assertEqual(
  resolveProjectScreenTransition(true, 'Studio'),
  null,
  'non-null project while on Studio stays on Studio (no transition)',
);

// --- Supplementary: other screens preserved on close ---

const otherScreens: Screen[] = ['OneTap', 'QuickAdjust'];
for (const s of otherScreens) {
  assertEqual(
    resolveProjectScreenTransition(false, s),
    null,
    `state null while on ${s} preserves ${s}`,
  );
}

// --- Supplementary: all non-Studio screens navigate to Studio on open ---

const nonStudioScreens: Screen[] = ['Home', 'Import', 'OneTap', 'QuickAdjust'];
for (const s of nonStudioScreens) {
  assertEqual(
    resolveProjectScreenTransition(true, s),
    'Studio',
    `non-null project while on ${s} navigates to Studio`,
  );
}

console.log('resolveProjectScreenTransition.test.ts passed');
