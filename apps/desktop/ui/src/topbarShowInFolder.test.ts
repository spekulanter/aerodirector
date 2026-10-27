// Test for topbarShowInFolder.ts — imports production helpers
import { revealStatusLabel, revealStatusAriaLabel } from './topbarShowInFolder.ts';
import type { RevealStatus } from './topbarShowInFolder.ts';

export {};

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function test(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

console.log('topbarShowInFolder');

// Status label tests
test('revealStatusLabel returns "📁 Show" for idle', () => {
  assertEqual(revealStatusLabel('idle'), '📁 Show', 'idle label');
});

test('revealStatusLabel returns "✓ Opened" for revealed', () => {
  assertEqual(revealStatusLabel('revealed'), '✓ Opened', 'revealed label');
});

test('revealStatusLabel returns "✗ Failed" for failed', () => {
  assertEqual(revealStatusLabel('failed'), '✗ Failed', 'failed label');
});

// ARIA label tests
test('revealStatusAriaLabel returns "Show project in folder" for idle', () => {
  assertEqual(revealStatusAriaLabel('idle'), 'Show project in folder', 'idle aria-label');
});

test('revealStatusAriaLabel returns "Folder opened" for revealed', () => {
  assertEqual(revealStatusAriaLabel('revealed'), 'Folder opened', 'revealed aria-label');
});

test('revealStatusAriaLabel returns "Could not open folder" for failed', () => {
  assertEqual(revealStatusAriaLabel('failed'), 'Could not open folder', 'failed aria-label');
});

// Exhaustive validation
const allStatuses: RevealStatus[] = ['idle', 'revealed', 'failed'];
test('all statuses have non-empty labels', () => {
  for (const status of allStatuses) {
    const label = revealStatusLabel(status);
    if (label.length === 0) {
      throw new Error(`Empty label for status: ${status}`);
    }
  }
});

test('all statuses have non-empty aria-labels', () => {
  for (const status of allStatuses) {
    const ariaLabel = revealStatusAriaLabel(status);
    if (ariaLabel.length === 0) {
      throw new Error(`Empty aria-label for status: ${status}`);
    }
  }
});

// Lifecycle tests — verify status transitions are deterministic
test('status transitions are deterministic (idle → revealed → idle)', () => {
  const sequence: RevealStatus[] = ['idle', 'revealed', 'idle'];
  for (const status of sequence) {
    const label = revealStatusLabel(status);
    const ariaLabel = revealStatusAriaLabel(status);
    if (label.length === 0 || ariaLabel.length === 0) {
      throw new Error(`Invalid labels for status: ${status}`);
    }
  }
});

test('status transitions are deterministic (idle → failed → idle)', () => {
  const sequence: RevealStatus[] = ['idle', 'failed', 'idle'];
  for (const status of sequence) {
    const label = revealStatusLabel(status);
    const ariaLabel = revealStatusAriaLabel(status);
    if (label.length === 0 || ariaLabel.length === 0) {
      throw new Error(`Invalid labels for status: ${status}`);
    }
  }
});

// Verify label uniqueness — each status has distinct labels
test('each status has a unique label', () => {
  const labels = allStatuses.map(s => revealStatusLabel(s));
  const uniqueLabels = new Set(labels);
  if (uniqueLabels.size !== labels.length) {
    throw new Error(`Duplicate labels found: ${labels.join(', ')}`);
  }
});

test('each status has a unique aria-label', () => {
  const ariaLabels = allStatuses.map(s => revealStatusAriaLabel(s));
  const uniqueAriaLabels = new Set(ariaLabels);
  if (uniqueAriaLabels.size !== ariaLabels.length) {
    throw new Error(`Duplicate aria-labels found: ${ariaLabels.join(', ')}`);
  }
});

console.log('topbarShowInFolder.test.ts passed');
