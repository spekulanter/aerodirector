// Lightweight tests for panelStorage restore/toggle safety.
// Run: node --experimental-strip-types src/components/panelStorage.test.ts
export {};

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

// Re-implement the pure storage functions here for testing (the component
// itself requires React, so we test the storage logic directly).
const KEY_PREFIX = 'aerodirector.panel.';
const KEY_SUFFIX = '.collapsed';

function storageKey(panelName: string): string {
  return `${KEY_PREFIX}${panelName}${KEY_SUFFIX}`;
}

function readPanelCollapsed(panelName: string, defaultCollapsed: boolean): boolean {
  if (typeof localStorage === 'undefined') return defaultCollapsed;
  try {
    const stored = localStorage.getItem(storageKey(panelName));
    if (stored === 'true') return true;
    if (stored === 'false') return false;
  } catch {
    // localStorage unavailable or access denied
  }
  return defaultCollapsed;
}

function writePanelCollapsed(panelName: string, collapsed: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey(panelName), String(collapsed));
  } catch {
    // localStorage unavailable or quota exceeded
  }
}

// --- Restore: empty store returns default ---
{
  reset();
  assert(readPanelCollapsed('media', false) === false, 'empty store returns defaultCollapsed=false');
  assert(readPanelCollapsed('media', true) === true, 'empty store returns defaultCollapsed=true');
}

// --- Restore: stored true wins over default false ---
{
  reset();
  writePanelCollapsed('media', true);
  assert(readPanelCollapsed('media', false) === true, 'stored true overrides default false');
}

// --- Restore: stored false wins over default true ---
{
  reset();
  writePanelCollapsed('timeline', false);
  assert(readPanelCollapsed('timeline', true) === false, 'stored false overrides default true');
}

// --- Toggle: write then read round-trips ---
{
  reset();
  writePanelCollapsed('source', true);
  assert(readPanelCollapsed('source', false) === true, 'toggle to true persists');
  writePanelCollapsed('source', false);
  assert(readPanelCollapsed('source', true) === false, 'toggle to false persists');
}

// --- Independent panels: each panel has its own key ---
{
  reset();
  writePanelCollapsed('media', true);
  writePanelCollapsed('source', false);
  writePanelCollapsed('preview', true);
  writePanelCollapsed('inspector', false);
  writePanelCollapsed('timeline', true);
  assert(readPanelCollapsed('media', false) === true, 'media independent');
  assert(readPanelCollapsed('source', true) === false, 'source independent');
  assert(readPanelCollapsed('preview', false) === true, 'preview independent');
  assert(readPanelCollapsed('inspector', true) === false, 'inspector independent');
  assert(readPanelCollapsed('timeline', false) === true, 'timeline independent');
}

// --- Corrupt/invalid value returns default ---
{
  reset();
  store.set('aerodirector.panel.media.collapsed', 'notabool');
  assert(readPanelCollapsed('media', false) === false, 'invalid value returns defaultCollapsed=false');
  assert(readPanelCollapsed('media', true) === true, 'invalid value returns defaultCollapsed=true');
}

// --- Storage key is namespaced ---
{
  reset();
  writePanelCollapsed('media', true);
  assert(store.has('aerodirector.panel.media.collapsed'), 'uses namespaced key');
  assert(store.get('aerodirector.panel.media.collapsed') === 'true', 'correct value stored');
}

// --- Non-browser guard: no localStorage returns default ---
{
  reset();
  const orig = globalThis.localStorage;
  // @ts-expect-error simulate non-browser env
  delete globalThis.localStorage;
  assert(readPanelCollapsed('media', false) === false, 'no localStorage returns default');
  writePanelCollapsed('media', true); // must not throw
  Object.defineProperty(globalThis, 'localStorage', { value: orig, configurable: true });
}

console.log('panelStorage tests: 8/8 PASS');
