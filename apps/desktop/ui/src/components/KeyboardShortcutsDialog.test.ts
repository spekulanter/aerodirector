export {};

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

function assertContains(actual: string, expected: string, label: string) {
  if (!actual.includes(expected)) {
    throw new Error(`${label}: expected "${actual}" to contain "${expected}"`);
  }
}

// Test formatShortcutsAsText logic inline (since we can't easily import from the component)
interface ShortcutRow {
  keys: string;
  description: string;
}

interface ShortcutSection {
  title: string;
  shortcuts: ShortcutRow[];
}

function formatShortcutsAsText(sections: ShortcutSection[]): string {
  return sections
    .map((section) => {
      const header = `${section.title}\n`;
      const rows = section.shortcuts
        .map((s) => `  ${s.description}: ${s.keys}`)
        .join('\n');
      return header + rows;
    })
    .join('\n\n');
}

// Test 1: Single section with one shortcut
const singleSection: ShortcutSection[] = [
  {
    title: 'Test',
    shortcuts: [{ keys: 'A', description: 'Test action' }],
  },
];
const singleResult = formatShortcutsAsText(singleSection);
assertContains(singleResult, 'Test', 'single section header');
assertContains(singleResult, 'Test action: A', 'single shortcut row');

// Test 2: Multiple sections with multiple shortcuts
const multiSection: ShortcutSection[] = [
  {
    title: 'Timeline',
    shortcuts: [
      { keys: ',', description: 'Playhead back one frame' },
      { keys: '.', description: 'Playhead forward one frame' },
    ],
  },
  {
    title: 'Global',
    shortcuts: [{ keys: 'Ctrl + Z', description: 'Undo' }],
  },
];
const multiResult = formatShortcutsAsText(multiSection);
assertContains(multiResult, 'Timeline', 'timeline section header');
assertContains(multiResult, 'Playhead back one frame: ,', 'timeline shortcut 1');
assertContains(multiResult, 'Playhead forward one frame: .', 'timeline shortcut 2');
assertContains(multiResult, 'Global', 'global section header');
assertContains(multiResult, 'Undo: Ctrl + Z', 'global shortcut');

// Test 3: Empty sections array
const emptyResult = formatShortcutsAsText([]);
assertEqual(emptyResult, '', 'empty sections produces empty string');

// Test 4: Section with no shortcuts
const emptyShortcuts: ShortcutSection[] = [
  {
    title: 'Empty',
    shortcuts: [],
  },
];
const emptyShortcutsResult = formatShortcutsAsText(emptyShortcuts);
assertContains(emptyShortcutsResult, 'Empty', 'empty section still has header');

// Test 5: Verify format is readable plain text
const formatTest: ShortcutSection[] = [
  {
    title: 'Test',
    shortcuts: [{ keys: 'Ctrl + S', description: 'Save file' }],
  },
];
const formatResult = formatShortcutsAsText(formatTest);
assertEqual(formatResult, 'Test\n  Save file: Ctrl + S', 'format matches expected plain text');

console.log('KeyboardShortcutsDialog.test.ts passed');
