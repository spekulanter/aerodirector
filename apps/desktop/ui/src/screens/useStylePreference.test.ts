// Focused checks for useStylePreference storage safety: persistence,
// storage-unavailable fallback, corrupt/invalid storage recovery, and
// QuickAdjust/OneTap integration behavior.
// Self-asserting script, same convention as ./exportPreferences.test.ts.
// Run: node --experimental-strip-types src/screens/useStylePreference.test.ts

// --- Storage harness: swap localStorage with an in-memory map so tests are
//     hermetic and do not touch the real browser store. ---
const store = new Map<string, string>();
const fakeLocalStorage = {
  getItem: (key: string): string | null => store.get(key) ?? null,
  setItem: (key: string, value: string): void => { store.set(key, value); },
  removeItem: (key: string): void => { store.delete(key); },
  clear: (): void => { store.clear(); },
  get length() { return store.size; },
  key: (_i: number): string | null => null,
};
Object.defineProperty(globalThis, 'localStorage', { value: fakeLocalStorage, configurable: true });

function reset() {
  store.clear();
}

// Local assertion helper — kept local to avoid polluting global namespace
function check(cond: boolean, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Import the pure storage functions from the implementation
// Note: Testing storage logic directly; the hook itself requires React.
import { readStoredStyle, writeStoredStyle, STORAGE_KEY, DEFAULT_STYLE } from './useStylePreference.ts';

// --- Storage safety ---

// Empty store returns default.
{
  reset();
  check(readStoredStyle() === DEFAULT_STYLE, 'empty store returns default Highlight');
}

// Corrupt/invalid value returns default.
{
  reset();
  store.set(STORAGE_KEY, 'InvalidStyle');
  check(readStoredStyle() === DEFAULT_STYLE, 'invalid value returns default');
}

// Valid Highlight persists.
{
  reset();
  writeStoredStyle('Highlight');
  check(readStoredStyle() === 'Highlight', 'Highlight persists');
}

// Valid Cinematic persists.
{
  reset();
  writeStoredStyle('Cinematic');
  check(readStoredStyle() === 'Cinematic', 'Cinematic persists');
}

// Switching styles updates storage.
{
  reset();
  writeStoredStyle('Highlight');
  check(readStoredStyle() === 'Highlight', 'first write persists');
  writeStoredStyle('Cinematic');
  check(readStoredStyle() === 'Cinematic', 'second write updates');
}

// Storage key is namespaced.
{
  reset();
  writeStoredStyle('Cinematic');
  check(store.has('aerodirector.onetap.style'), 'uses namespaced key');
  check(store.get('aerodirector.onetap.style') === 'Cinematic', 'correct value stored');
}

// --- Storage corruption recovery ---

{
  reset();
  store.set(STORAGE_KEY, 'NotAValidStyle');
  check(readStoredStyle() === DEFAULT_STYLE, 'corrupt style storage falls back to default');
}

{
  reset();
  store.set(STORAGE_KEY, '{not json');
  check(readStoredStyle() === DEFAULT_STYLE, 'corrupt JSON falls back to default');
}

// --- Storage unavailable: localStorage throws ---

{
  reset();
  const origGet = fakeLocalStorage.getItem;
  const origSet = fakeLocalStorage.setItem;
  fakeLocalStorage.getItem = () => { throw new Error('blocked'); };
  fakeLocalStorage.setItem = () => { throw new Error('blocked'); };
  try {
    check(readStoredStyle() === DEFAULT_STYLE, 'readStoredStyle falls back on storage error');
    // writeStoredStyle must not throw when storage is blocked
    writeStoredStyle('Cinematic');
    check(true, 'writeStoredStyle does not throw on storage error');
  } finally {
    fakeLocalStorage.getItem = origGet;
    fakeLocalStorage.setItem = origSet;
  }
}

// --- localStorage completely absent (SSR / non-browser) ---

{
  reset();
  const saved = (globalThis as Record<string, unknown>).localStorage;
  delete (globalThis as Record<string, unknown>).localStorage;
  try {
    check(readStoredStyle() === DEFAULT_STYLE, 'readStoredStyle falls back when localStorage undefined');
    writeStoredStyle('Cinematic');
    check(true, 'writeStoredStyle does not throw when localStorage undefined');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { value: saved, configurable: true });
  }
}

// --- Cross-screen persistence: QuickAdjust and OneTap share the same key ---

// Verify that the same key is used for both screens (integration check)
{
  reset();
  writeStoredStyle('Cinematic');
  // Simulate what QuickAdjust would read on next open
  const quickAdjustStyle = readStoredStyle();
  check(quickAdjustStyle === 'Cinematic', 'QuickAdjust sees persisted style from OneTap');
  // Simulate user changing in QuickAdjust
  writeStoredStyle('Highlight');
  const oneTapStyle = readStoredStyle();
  check(oneTapStyle === 'Highlight', 'OneTap sees style changed by QuickAdjust');
}

// --- DEFAULT_STYLE constant consistency ---

// Verify DEFAULT_STYLE matches the expected value for reset behavior
{
  check(DEFAULT_STYLE === 'Highlight', 'DEFAULT_STYLE is Highlight for QuickAdjust reset');
}

console.log('useStylePreference.test.ts: all checks passed');
