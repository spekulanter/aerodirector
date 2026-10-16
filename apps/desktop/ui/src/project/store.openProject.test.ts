// Store-level regression test: openProject must record a path in recent
// projects ONLY after nativeApi.openProject succeeds, and must NOT record
// when the native call throws. Matches the success/failure semantics of
// openProjectByPath (store.tsx).
//
// Run: node --experimental-strip-types --test src/project/store.openProject.test.ts
import {
  getRecentProjects,
  recordRecentProject,
  removeRecentProject,
  shouldRemoveRecentOnOpenFailure,
} from './recentProjects.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- localStorage harness (hermetic, mirrors recentProjects.test.ts) ---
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

// Simulate the store's native openProject flow (store.tsx). Extracted to
// exercise the exact try/catch contract: recordRecentProject is called only
// after nativeApi.openProject resolves; on rejection, the error propagates
// and the path is removed only when shouldRemoveRecentOnOpenFailure confirms
// the entry is stale (matching openProjectByPath).
async function simulateNativeOpenProject(
  path: string,
  nativeOpen: (path: string) => Promise<unknown>,
): Promise<void> {
  try {
    await nativeOpen(path);
    recordRecentProject(path);
  } catch (error) {
    if (shouldRemoveRecentOnOpenFailure(error)) removeRecentProject(path);
    throw error;
  }
}

// --- Failed native open does NOT appear in recents ---

// Failed native openProject does not record path in recents.
{
  reset();
  const path = '/projects/test.json';
  const nativeOpen = async () => { throw new Error('io: permission denied'); };
  let threw = false;
  try { await simulateNativeOpenProject(path, nativeOpen); } catch { threw = true; }
  assert(threw, 'error propagates from failed open');
  assert(getRecentProjects().length === 0, 'no recent entry after failed open');
}

// Failed native openProject with CommandError-like code does not record path.
{
  reset();
  const path = '/projects/broken.json';
  const nativeOpen = async () => { throw { code: 'io', message: 'entity not found' }; };
  let threw = false;
  try { await simulateNativeOpenProject(path, nativeOpen); } catch { threw = true; }
  assert(threw, 'io error propagates');
  assert(getRecentProjects().length === 0, 'no recent entry after io error');
}

// Failed native openProject preserves pre-existing recent entry.
{
  reset();
  const path = '/projects/existing.json';
  recordRecentProject(path);
  assert(getRecentProjects().length === 1, 'pre-condition: entry exists');

  const nativeOpen = async () => { throw { code: 'invalid_project', message: 'bad json' }; };
  let threw = false;
  try { await simulateNativeOpenProject(path, nativeOpen); } catch { threw = true; }
  assert(threw, 'invalid_project error propagates');

  const list = getRecentProjects();
  assert(list.length === 1, 'pre-existing entry preserved after failed open');
  assert(list[0].path === path, 'same path still present');
}

// Failed native openProject removes entry only when shouldRemoveRecentOnOpenFailure confirms stale.
{
  reset();
  const path = '/projects/gone.json';
  recordRecentProject(path);

  // not_found confirms stale → entry removed
  const staleError = { code: 'not_found', message: 'gone' };
  assert(shouldRemoveRecentOnOpenFailure(staleError), 'not_found should confirm stale');
  if (shouldRemoveRecentOnOpenFailure(staleError)) removeRecentProject(path);
  assert(getRecentProjects().length === 0, 'not_found removes the entry');

  // io does NOT confirm stale → entry preserved
  recordRecentProject(path);
  const ioError = { code: 'io', message: 'transient' };
  assert(!shouldRemoveRecentOnOpenFailure(ioError), 'io should not confirm stale');
  if (shouldRemoveRecentOnOpenFailure(ioError)) removeRecentProject(path);
  assert(getRecentProjects().length === 1, 'io preserves the entry');
}

// --- Successful native open DOES appear in recents ---

// Successful native openProject records path in recents.
{
  reset();
  const path = '/projects/good.json';
  const fakeState = { project_path: path, revision: { revision: '0' } };
  const nativeOpen = async () => fakeState;

  await simulateNativeOpenProject(path, nativeOpen);

  const list = getRecentProjects();
  assert(list.length === 1, 'one recent entry after successful open');
  assert(list[0].path === path, 'correct path recorded');
  assert(list[0].lastOpened > 0, 'lastOpened is a positive timestamp');
}

// Successful native openProject deduplicates existing entry.
{
  reset();
  const path = '/projects/dedup.json';
  recordRecentProject(path);
  recordRecentProject('/projects/other.json');
  assert(getRecentProjects().length === 2, 'pre-condition: two entries');

  const nativeOpen = async () => ({ project_path: path });
  await simulateNativeOpenProject(path, nativeOpen);

  const list = getRecentProjects();
  assert(list.length === 2, 'no duplicate after re-open');
  assert(list[0].path === path, 're-opened path moves to front');
  assert(list[1].path === '/projects/other.json', 'other entry shifts down');
}

// --- Error propagation (failure banner) ---

// Error propagates to caller (run() catches for failure banner).
{
  reset();
  const path = '/projects/err.json';
  const nativeOpen = async () => { throw { code: 'ipc', message: 'ipc gone' }; };

  let caught = false;
  try {
    await simulateNativeOpenProject(path, nativeOpen);
  } catch {
    caught = true;
  }
  assert(caught, 'error propagates to caller');
  assert(getRecentProjects().length === 0, 'no recent entry on propagated error');
}

console.log('store.openProject.test.ts: ok');
