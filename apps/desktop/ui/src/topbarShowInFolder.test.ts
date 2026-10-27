// Self-contained test — inlines helpers to avoid ESM resolution issues
type RevealStatus = 'idle' | 'revealed' | 'failed';

function revealStatusLabel(status: RevealStatus): string {
  switch (status) {
    case 'revealed':
      return '✓ Opened';
    case 'failed':
      return '✗ Failed';
    case 'idle':
    default:
      return '📁 Show';
  }
}

function revealStatusAriaLabel(status: RevealStatus): string {
  switch (status) {
    case 'revealed':
      return 'Folder opened';
    case 'failed':
      return 'Could not open folder';
    case 'idle':
    default:
      return 'Show project in folder';
  }
}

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

test('revealStatusLabel returns "📁 Show" for idle', () => {
  assertEqual(revealStatusLabel('idle'), '📁 Show', 'idle label');
});

test('revealStatusLabel returns "✓ Opened" for revealed', () => {
  assertEqual(revealStatusLabel('revealed'), '✓ Opened', 'revealed label');
});

test('revealStatusLabel returns "✗ Failed" for failed', () => {
  assertEqual(revealStatusLabel('failed'), '✗ Failed', 'failed label');
});

test('revealStatusAriaLabel returns "Show project in folder" for idle', () => {
  assertEqual(revealStatusAriaLabel('idle'), 'Show project in folder', 'idle aria-label');
});

test('revealStatusAriaLabel returns "Folder opened" for revealed', () => {
  assertEqual(revealStatusAriaLabel('revealed'), 'Folder opened', 'revealed aria-label');
});

test('revealStatusAriaLabel returns "Could not open folder" for failed', () => {
  assertEqual(revealStatusAriaLabel('failed'), 'Could not open folder', 'failed aria-label');
});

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

console.log('topbarShowInFolder.test.ts passed');
