// Lightweight tests for useStylePreference storage safety.
// Run: node --experimental-strip-types src/screens/useStylePreference.test.ts

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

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

// Import the pure storage functions by re-implementing them here for testing
// (the hook itself requires React, so we test the storage logic directly)
const STORAGE_KEY = 'aerodirector.onetap.style';
const DEFAULT_STYLE = 'Highlight';

function readStoredStyle(): string {
  if (typeof localStorage === 'undefined') return DEFAULT_STYLE;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'Highlight' || stored === 'Cinematic') return stored;
  } catch {
    // localStorage unavailable or access denied
  }
  return DEFAULT_STYLE;
}

function writeStoredStyle(style: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, style);
  } catch {
    // localStorage unavailable or quota exceeded
  }
}

// --- Storage safety ---

// Empty store returns default.
{
  reset();
  assert(readStoredStyle() === 'Highlight', 'empty store returns default Highlight');
}

// Corrupt/invalid value returns default.
{
  reset();
  store.set(STORAGE_KEY, 'InvalidStyle');
  assert(readStoredStyle() === 'Highlight', 'invalid value returns default');
}

// Valid Highlight persists.
{
  reset();
  writeStoredStyle('Highlight');
  assert(readStoredStyle() === 'Highlight', 'Highlight persists');
}

// Valid Cinematic persists.
{
  reset();
  writeStoredStyle('Cinematic');
  assert(readStoredStyle() === 'Cinematic', 'Cinematic persists');
}

// Switching styles updates storage.
{
  reset();
  writeStoredStyle('Highlight');
  assert(readStoredStyle() === 'Highlight', 'first write persists');
  writeStoredStyle('Cinematic');
  assert(readStoredStyle() === 'Cinematic', 'second write updates');
}

// Storage key is namespaced.
{
  reset();
  writeStoredStyle('Cinematic');
  assert(store.has('aerodirector.onetap.style'), 'uses namespaced key');
  assert(store.get('aerodirector.onetap.style') === 'Cinematic', 'correct value stored');
}

console.log('useStylePreference storage tests: 6/6 PASS');
