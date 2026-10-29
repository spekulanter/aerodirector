// Focused checks for the global save/saveAs keyboard shortcut resolver.
// Self-asserting script, same convention as adapter.test.ts.
// Run: node --experimental-strip-types --test src/saveShortcut.test.ts
import { resolveSaveShortcutAction } from './saveShortcut.ts';
import type { SaveShortcutAction, SaveShortcutEvent } from './saveShortcut.ts';

function assertEqual(actual: SaveShortcutAction, expected: SaveShortcutAction, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

function e(key: string, opts: Partial<SaveShortcutEvent> = {}): SaveShortcutEvent {
  return { key, target: null, ...opts };
}

// Ctrl+S → save
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true })), 'save', 'Ctrl+S → save');

// Ctrl+Shift+S → saveAs
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, shiftKey: true })), 'saveAs', 'Ctrl+Shift+S → saveAs');

// Cmd+S (Mac) → save
assertEqual(resolveSaveShortcutAction(e('s', { metaKey: true })), 'save', 'Cmd+S (Mac) → save');

// Cmd+Shift+S (Mac) → saveAs
assertEqual(resolveSaveShortcutAction(e('s', { metaKey: true, shiftKey: true })), 'saveAs', 'Cmd+Shift+S (Mac) → saveAs');

// Case-insensitive key
assertEqual(resolveSaveShortcutAction(e('S', { ctrlKey: true })), 'save', 'Ctrl+S uppercase → save');

// No modifier → null
assertEqual(resolveSaveShortcutAction(e('s')), null, 'no modifier → null');

// Alt+Ctrl+S → null (alt suppresses)
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, altKey: true })), null, 'Alt+Ctrl+S → null');

// Non-S key → null
assertEqual(resolveSaveShortcutAction(e('a', { ctrlKey: true })), null, 'Ctrl+A → null');

// Focus guards: editable targets suppress shortcut
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, target: { tagName: 'INPUT' } })), null, 'Ctrl+S in INPUT → null');
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, target: { tagName: 'TEXTAREA' } })), null, 'Ctrl+S in TEXTAREA → null');
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, target: { tagName: 'SELECT' } })), null, 'Ctrl+S in SELECT → null');
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, target: { isContentEditable: true } })), null, 'Ctrl+S in contentEditable → null');

// Non-editable target does not suppress
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, target: { tagName: 'DIV' } })), 'save', 'Ctrl+S in DIV → save');

// Null target does not suppress
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, target: null })), 'save', 'Ctrl+S null target → save');

// Editable target suppresses saveAs too
assertEqual(resolveSaveShortcutAction(e('s', { ctrlKey: true, shiftKey: true, target: { tagName: 'INPUT' } })), null, 'Ctrl+Shift+S in INPUT → null');

console.log('saveShortcut.test.ts passed');
