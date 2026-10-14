// Focused tests for recentProjects storage safety, dedupe/order, and removal.
// Run: node --experimental-strip-types src/project/recentProjects.test.ts
import { getRecentProjects, recordRecentProject, removeRecentProject } from './recentProjects.ts';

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

// --- Storage safety ---

// Empty store returns empty list.
{
  reset();
  assert(getRecentProjects().length === 0, 'empty store returns empty list');
}

// Corrupt JSON is tolerated — returns empty list, does not throw.
{
  reset();
  store.set('aerodirector:recentProjects', '{not valid json');
  assert(getRecentProjects().length === 0, 'corrupt JSON returns empty list');
}

// Non-array JSON is tolerated.
{
  reset();
  store.set('aerodirector:recentProjects', '{"foo":"bar"}');
  assert(getRecentProjects().length === 0, 'non-array JSON returns empty list');
}

// Entries with wrong field types are filtered out.
{
  reset();
  store.set('aerodirector:recentProjects', JSON.stringify([
    { path: '/ok.json', lastOpened: 100 },
    { path: 123, lastOpened: 200 },
    { path: '/bad.json', lastOpened: 'not-a-number' },
    null,
  ]));
  const list = getRecentProjects();
  assert(list.length === 1, 'only well-typed entries survive');
  assert(list[0].path === '/ok.json', 'valid entry preserved');
}

// --- Demo / non-absolute path filtering ---

{
  reset();
  recordRecentProject('demo://browser-only');
  assert(getRecentProjects().length === 0, 'demo path is rejected');
}

{
  reset();
  recordRecentProject('');
  assert(getRecentProjects().length === 0, 'empty path is rejected');
}

{
  reset();
  recordRecentProject('relative/path.json');
  assert(getRecentProjects().length === 0, 'relative path is rejected');
}

// --- Dedupe and ordering ---

{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  const list = getRecentProjects();
  assert(list.length === 3, 'three distinct entries recorded');
  assert(list[0].path === '/c/three.json', 'most recent is first');
  assert(list[2].path === '/a/one.json', 'oldest is last');
}

// Re-recording the same path moves it to the front (dedupe + refresh).
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/a/one.json');
  const list = getRecentProjects();
  assert(list.length === 2, 'duplicate path does not create a second entry');
  assert(list[0].path === '/a/one.json', 're-recorded path moves to front');
  assert(list[1].path === '/b/two.json', 'other entry shifts down');
}

// --- Cap at 10 ---

{
  reset();
  for (let i = 0; i < 15; i++) {
    recordRecentProject(`/proj/item${i}.json`);
  }
  const list = getRecentProjects();
  assert(list.length === 10, 'list is capped at 10');
  assert(list[0].path === '/proj/item14.json', 'newest entry is first');
  assert(list[9].path === '/proj/item5.json', 'oldest surviving entry is item5');
}

// --- Removal ---

{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  removeRecentProject('/b/two.json');
  const list = getRecentProjects();
  assert(list.length === 2, 'removal reduces count');
  assert(list.every((e) => e.path !== '/b/two.json'), 'removed path is gone');
  assert(list[0].path === '/c/three.json', 'order preserved after removal');
}

// Removing a non-existent path is a no-op.
{
  reset();
  recordRecentProject('/a/one.json');
  removeRecentProject('/does/not/exist.json');
  assert(getRecentProjects().length === 1, 'removing non-existent path is a no-op');
}

// --- Windows paths ---

{
  reset();
  recordRecentProject('C:\\Users\\test\\project.json');
  const list = getRecentProjects();
  assert(list.length === 1, 'Windows absolute path is accepted');
  assert(list[0].path === 'C:\\Users\\test\\project.json', 'Windows path stored verbatim');
}

// --- lastOpened is a plausible epoch ms ---

{
  reset();
  const before = Date.now();
  recordRecentProject('/a/one.json');
  const after = Date.now();
  const entry = getRecentProjects()[0];
  assert(entry.lastOpened >= before && entry.lastOpened <= after, 'lastOpened is within test window');
}

console.log('recentProjects.test.ts: ok');
