// Focused checks for the unified app preferences clearing utility.
// Verifies that clearAllPreferences removes all known preference keys,
// returns accurate counts, and degrades gracefully when storage is
// unavailable. Self-asserting script, same convention as
// ./recentProjects.test.ts and ../studio/exportPreferences.test.ts.
// Run: node --experimental-strip-types src/project/appPreferences.test.ts
import { clearAllPreferences } from './appPreferences.ts';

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

// --- clearAllPreferences ---

// No preferences set — returns 0
reset();
assert(clearAllPreferences() === 0, 'no preferences set returns 0');

// Only export preset set — returns 1
reset();
store.set('aerodirector:exportPreset', 'Export1080p');
assert(clearAllPreferences() === 1, 'only export preset returns 1');
assert(store.has('aerodirector:exportPreset') === false, 'export preset removed');

// Only output dir set — returns 1
reset();
store.set('aerodirector:exportOutputDir', '/home/user/exports');
assert(clearAllPreferences() === 1, 'only output dir returns 1');
assert(store.has('aerodirector:exportOutputDir') === false, 'output dir removed');

// Only auto-reopen set — returns 1
reset();
store.set('aerodirector:autoReopenLastProject', 'true');
assert(clearAllPreferences() === 1, 'only auto-reopen returns 1');
assert(store.has('aerodirector:autoReopenLastProject') === false, 'auto-reopen removed');

// All three preferences set — returns 3
reset();
store.set('aerodirector:exportPreset', 'Export4K30');
store.set('aerodirector:exportOutputDir', 'C:\\Users\\test\\Videos');
store.set('aerodirector:autoReopenLastProject', 'false');
assert(clearAllPreferences() === 3, 'all three preferences returns 3');
assert(store.has('aerodirector:exportPreset') === false, 'export preset removed');
assert(store.has('aerodirector:exportOutputDir') === false, 'output dir removed');
assert(store.has('aerodirector:autoReopenLastProject') === false, 'auto-reopen removed');

// Two of three preferences set — returns 2
reset();
store.set('aerodirector:exportPreset', 'Export1080p');
store.set('aerodirector:autoReopenLastProject', 'true');
assert(clearAllPreferences() === 2, 'two of three preferences returns 2');
assert(store.has('aerodirector:exportPreset') === false, 'export preset removed');
assert(store.has('aerodirector:autoReopenLastProject') === false, 'auto-reopen removed');
assert(store.has('aerodirector:exportOutputDir') === false, 'output dir was not set');

// Calling clearAllPreferences twice — second call returns 0
reset();
store.set('aerodirector:exportPreset', 'Export1080p');
assert(clearAllPreferences() === 1, 'first call returns 1');
assert(clearAllPreferences() === 0, 'second call returns 0');

// Does not affect unrelated localStorage keys
reset();
store.set('aerodirector:exportPreset', 'Export1080p');
store.set('aerodirector:recentProjects', '[]');
store.set('unrelated:key', 'value');
assert(clearAllPreferences() === 1, 'only clears known preference keys');
assert(store.has('aerodirector:recentProjects') === true, 'recent projects not affected');
assert(store.has('unrelated:key') === true, 'unrelated keys not affected');

// Storage unavailable — returns 0 and does not throw
reset();
Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true });
assert(clearAllPreferences() === 0, 'storage unavailable returns 0');

// Restore fake localStorage for any subsequent tests
Object.defineProperty(globalThis, 'localStorage', { value: fakeLocalStorage, configurable: true });

// Storage throws on getItem — returns 0 and does not throw
reset();
const throwingStorage = {
  getItem: (): string | null => { throw new Error('quota exceeded'); },
  setItem: (): void => { throw new Error('quota exceeded'); },
  removeItem: (): void => { throw new Error('quota exceeded'); },
  clear: (): void => { throw new Error('quota exceeded'); },
  get length() { return 0; },
  key: (): string | null => null,
};
Object.defineProperty(globalThis, 'localStorage', { value: throwingStorage, configurable: true });
assert(clearAllPreferences() === 0, 'storage throws returns 0');

// Restore fake localStorage
Object.defineProperty(globalThis, 'localStorage', { value: fakeLocalStorage, configurable: true });

console.log('appPreferences.test.ts: all assertions passed');
export {};
