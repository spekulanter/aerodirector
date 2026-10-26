// Settings model tests: verify localStorage helpers for auto-reopen preference
// Run: node --experimental-strip-types src/components/settingsModel.test.ts

const AUTO_REOPEN_KEY = 'aerodirector:autoReopenLastProject';

function getAutoReopenPreference(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTO_REOPEN_KEY) : null;
    return raw !== 'false';
  } catch {
    return true;
  }
}

function setAutoReopenPreference(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTO_REOPEN_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // Storage unavailable — silently degrade
  }
}

// --- Storage harness: swap localStorage with an in-memory map so tests are
// hermetic (no browser state leaks between runs).
const storageMap = new Map<string, string>();
const fakeLocalStorage = {
  getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
  setItem: (key: string, value: string) => { storageMap.set(key, value); },
  removeItem: (key: string) => { storageMap.delete(key); },
  clear: () => { storageMap.clear(); },
};
Object.defineProperty(globalThis, 'localStorage', { value: fakeLocalStorage, configurable: true });

function assert(condition: boolean, label: string) {
  if (!condition) {
    throw new Error(`FAIL: ${label}`);
  }
  console.log(`PASS: ${label}`);
}

// Test 1: Default value when no preference stored
storageMap.clear();
assert(getAutoReopenPreference() === true, 'default auto-reopen is true when no preference stored');

// Test 2: Set to false, read back
setAutoReopenPreference(false);
assert(getAutoReopenPreference() === false, 'auto-reopen false persists');

// Test 3: Set to true, read back
setAutoReopenPreference(true);
assert(getAutoReopenPreference() === true, 'auto-reopen true persists');

// Test 4: Invalid value (not 'false') defaults to true
storageMap.set(AUTO_REOPEN_KEY, 'invalid');
assert(getAutoReopenPreference() === true, 'invalid value defaults to true');

// Test 5: Empty string defaults to true
storageMap.set(AUTO_REOPEN_KEY, '');
assert(getAutoReopenPreference() === true, 'empty string defaults to true');

// Test 6: Storage unavailable — graceful fallback
const origGet = fakeLocalStorage.getItem;
const origSet = fakeLocalStorage.setItem;
fakeLocalStorage.getItem = () => { throw new Error('blocked'); };
fakeLocalStorage.setItem = () => { throw new Error('blocked'); };
assert(getAutoReopenPreference() === true, 'getAutoReopenPreference falls back when localStorage throws');
setAutoReopenPreference(false); // Should not throw
assert(true, 'setAutoReopenPreference does not throw when localStorage throws');
fakeLocalStorage.getItem = origGet;
fakeLocalStorage.setItem = origSet;

// Test 7: localStorage completely absent (SSR / non-browser)
const saved = (globalThis as Record<string, unknown>).localStorage;
delete (globalThis as Record<string, unknown>).localStorage;
assert(getAutoReopenPreference() === true, 'getAutoReopenPreference falls back when localStorage undefined');
setAutoReopenPreference(false); // Should not throw
assert(true, 'setAutoReopenPreference does not throw when localStorage undefined');
Object.defineProperty(globalThis, 'localStorage', { value: saved, configurable: true });

console.log('settingsModel.test.ts: all checks passed');
export {};
