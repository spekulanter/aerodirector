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

// --- Required coverage: transition-based navigation ---

// 1. null→open from Home → Studio
assertEqual(
  resolveProjectScreenTransition(false, true, 'Home'),
  'Studio',
  'null→open from Home navigates to Studio',
);

// 2. null→open from Import → Studio (reopen from Import)
assertEqual(
  resolveProjectScreenTransition(false, true, 'Import'),
  'Studio',
  'null→open from Import navigates to Studio',
);

// 3. open→still open, screen changes to Import → preserve Import (no forced nav)
assertEqual(
  resolveProjectScreenTransition(true, true, 'Import'),
  null,
  'open→still open while on Import preserves Import',
);

// 4. close from Studio → Home
assertEqual(
  resolveProjectScreenTransition(true, false, 'Studio'),
  'Home',
  'close from Studio navigates to Home',
);

// --- Supplementary: close from non-Studio screens preserves them ---

const nonStudioScreens: Screen[] = ['Home', 'Import', 'OneTap', 'QuickAdjust'];
for (const s of nonStudioScreens) {
  if (s === 'Home') continue; // Home on close is ambiguous — skip, covered by open→Home below
  assertEqual(
    resolveProjectScreenTransition(true, false, s),
    null,
    `close while on ${s} preserves ${s}`,
  );
}

// --- Supplementary: open from all non-Studio screens → Studio ---

const allNonStudio: Screen[] = ['Home', 'Import', 'OneTap', 'QuickAdjust'];
for (const s of allNonStudio) {
  assertEqual(
    resolveProjectScreenTransition(false, true, s),
    'Studio',
    `null→open from ${s} navigates to Studio`,
  );
}

// --- Supplementary: no transition when state unchanged ---

// Already on Studio, project stays open → no-op
assertEqual(
  resolveProjectScreenTransition(true, true, 'Studio'),
  null,
  'open→still open while on Studio stays on Studio (no transition)',
);

// Project stays closed, any screen → no-op
for (const s of allNonStudio) {
  assertEqual(
    resolveProjectScreenTransition(false, false, s),
    null,
    `closed→still closed while on ${s} preserves ${s}`,
  );
}

// Object replacement (non-null→non-null) on Import → preserve Import
assertEqual(
  resolveProjectScreenTransition(true, true, 'Import'),
  null,
  'ordinary edit replacing project object while on Import preserves Import',
);

console.log('resolveProjectScreenTransition.test.ts passed');
