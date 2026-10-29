// Focused tests for recentProjects storage safety, dedupe/order, removal,
// read normalization, and the open-failure removal policy.
// Run: node --experimental-strip-types src/project/recentProjects.test.ts
import {
  clearAllRecentProjects,
  getRecentProjects,
  recordRecentProject,
  removeRecentProject,
  shouldRemoveRecentOnOpenFailure,
  isNetworkPath,
  toggleFavoriteProject,
  displayName,
  parentFolder,
  relativeTime,
} from './recentProjects.ts';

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

// --- Read normalization: storage can hold stale shapes; every read is
//     normalised to valid, exact-path-deduped, max-10 most-recent entries. ---

// More than MAX_ENTRIES entries in storage are capped on read, most-recent
// first by lastOpened (not storage order).
{
  reset();
  const entries = [];
  for (let i = 0; i < 12; i++) {
    entries.push({ path: `/proj/e${i}.json`, lastOpened: 1_000 + i });
  }
  store.set('aerodirector:recentProjects', JSON.stringify(entries));
  const list = getRecentProjects();
  assert(list.length === 10, 'over-cap storage is capped on read');
  assert(list[0].path === '/proj/e11.json', 'read cap keeps most-recent entry first');
  assert(list[9].path === '/proj/e2.json', 'read cap drops the two oldest entries');
}

// Duplicate paths in storage are deduped on read; the newest lastOpened wins.
{
  reset();
  store.set('aerodirector:recentProjects', JSON.stringify([
    { path: '/dup.json', lastOpened: 100 },
    { path: '/other.json', lastOpened: 200 },
    { path: '/dup.json', lastOpened: 300 },
  ]));
  const list = getRecentProjects();
  assert(list.length === 2, 'stored duplicates are deduped on read');
  assert(list[0].path === '/dup.json', 'deduped entry keeps its position by newest time');
  assert(list[0].lastOpened === 300, 'dedupe keeps the newest lastOpened');
}

// Invalid paths already in storage (demo sentinel, relative) are dropped on read.
{
  reset();
  store.set('aerodirector:recentProjects', JSON.stringify([
    { path: 'demo://browser-only', lastOpened: 300 },
    { path: 'relative/path.json', lastOpened: 200 },
    { path: '/ok.json', lastOpened: 100 },
  ]));
  const list = getRecentProjects();
  assert(list.length === 1, 'invalid stored paths are filtered on read');
  assert(list[0].path === '/ok.json', 'only the valid stored entry survives');
}

// Non-finite lastOpened (e.g. 1e999 → Infinity) is dropped on read.
{
  reset();
  store.set(
    'aerodirector:recentProjects',
    '[{"path":"/inf.json","lastOpened":1e999},{"path":"/ok.json","lastOpened":100}]',
  );
  const list = getRecentProjects();
  assert(list.length === 1, 'non-finite lastOpened entry is filtered on read');
  assert(list[0].path === '/ok.json', 'finite entry survives alongside dropped Infinity');
}

// --- UNC / extended Windows paths (accepted by std::fs in project_open) ---

{
  reset();
  recordRecentProject('\\\\server\\share\\proj.json');
  recordRecentProject('\\\\?\\C:\\Users\\test\\proj.json');
  recordRecentProject('\\\\?\\UNC\\server\\share\\proj.json');
  const list = getRecentProjects();
  assert(list.length === 3, 'UNC and extended-length paths are accepted');
}

{
  reset();
  recordRecentProject('\\\\');
  assert(getRecentProjects().length === 0, 'bare UNC prefix without server is rejected');
}

// --- Manual removal workflow (Home Remove button pattern) ---

// The UI's Remove button calls removeRecentProject then re-reads the list.
// Verify the full cycle: remove one entry, confirm the list updates, and
// the remaining entries keep their relative order.
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  // Simulate the UI: remove the middle entry, then re-read.
  removeRecentProject('/b/two.json');
  const after = getRecentProjects();
  assert(after.length === 2, 'manual removal reduces list by one');
  assert(after[0].path === '/c/three.json', 'newest entry remains first after removal');
  assert(after[1].path === '/a/one.json', 'oldest entry shifts up after removal');
  assert(!after.some((e) => e.path === '/b/two.json'), 'removed entry is absent from re-read');
}

// Removing all entries one by one yields an empty list — the UI hides the
// Recent Projects section when getRecentProjects() returns [].
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  removeRecentProject('/a/one.json');
  removeRecentProject('/b/two.json');
  assert(getRecentProjects().length === 0, 'removing all entries yields empty list');
}

// Remove then re-record the same path: the entry reappears with a fresh
// timestamp, proving the Remove button does not permanently blacklist a path.
{
  reset();
  recordRecentProject('/a/one.json');
  removeRecentProject('/a/one.json');
  assert(getRecentProjects().length === 0, 'entry gone after removal');
  recordRecentProject('/a/one.json');
  const revived = getRecentProjects();
  assert(revived.length === 1, 'removed path can be re-recorded');
  assert(revived[0].path === '/a/one.json', 're-recorded path matches');
}

// Removing from a full list (MAX_ENTRIES) keeps the rest intact.
{
  reset();
  for (let i = 0; i < 10; i++) {
    recordRecentProject(`/proj/item${i}.json`);
  }
  assert(getRecentProjects().length === 10, 'precondition: list is full');
  removeRecentProject('/proj/item5.json');
  const trimmed = getRecentProjects();
  assert(trimmed.length === 9, 'removal from full list reduces count');
  assert(!trimmed.some((e) => e.path === '/proj/item5.json'), 'targeted entry is gone');
  assert(trimmed[0].path === '/proj/item9.json', 'newest entry still first');
}

// --- Open-failure removal policy: preserve unless confirmed stale ---

// No code the native host currently produces confirms a missing project:
// "io" conflates NotFound with transient I/O, and every other open failure
// implies the file was reachable.
{
  reset();
  assert(!shouldRemoveRecentOnOpenFailure({ code: 'io', message: 'entity not found' }), 'io failure preserves entry');
  assert(!shouldRemoveRecentOnOpenFailure({ code: 'invalid_project', message: 'bad json' }), 'invalid_project preserves entry');
  assert(!shouldRemoveRecentOnOpenFailure({ code: 'unknown_format_version', message: 'v3' }), 'unknown version preserves entry');
  assert(!shouldRemoveRecentOnOpenFailure({ code: 'invalid_edit', message: 'invalid media' }), 'invalid_edit preserves entry');
  assert(!shouldRemoveRecentOnOpenFailure({ code: 'ipc', message: 'ipc gone' }), 'ipc failure preserves entry');
  assert(!shouldRemoveRecentOnOpenFailure(new Error('boom')), 'non-command error preserves entry');
  assert(!shouldRemoveRecentOnOpenFailure(null), 'null error preserves entry');
  assert(shouldRemoveRecentOnOpenFailure({ code: 'not_found', message: 'gone' }), 'not_found confirms stale');
}

// Wiring: the store's openProjectByPath catch path removes the entry only
// when shouldRemoveRecentOnOpenFailure confirms it (store.tsx catch block).
{
  reset();
  recordRecentProject('/a/one.json');
  const ioError = { code: 'io', message: 'entity not found' };
  if (shouldRemoveRecentOnOpenFailure(ioError)) removeRecentProject('/a/one.json');
  assert(getRecentProjects().length === 1, 'failed reopen with io keeps the recent entry');

  const staleError = { code: 'not_found', message: 'gone' };
  if (shouldRemoveRecentOnOpenFailure(staleError)) removeRecentProject('/a/one.json');
  assert(getRecentProjects().length === 0, 'confirmed-stale reopen removes the recent entry');
}

// Unavailable UNC / network shares can report NotFound; never remove those.
{
  reset();
  const nf = { code: 'not_found', message: 'bad netpath' };
  for (const p of ['\\\\server\\share\\p.json', '//server/share/p.json', '\\\\?\\UNC\\server\\share\\p.json']) {
    assert(isNetworkPath(p), `network path: ${p}`);
    assert(!shouldRemoveRecentOnOpenFailure(nf, p), `not_found on network path preserves entry: ${p}`);
  }
  for (const p of ['/a/one.json', 'C:\\gone\\p.json', '\\\\?\\C:\\gone\\p.json']) {
    assert(!isNetworkPath(p), `local path: ${p}`);
    assert(shouldRemoveRecentOnOpenFailure(nf, p), `not_found on local path removes entry: ${p}`);
  }
  recordRecentProject('\\\\server\\share\\p.json');
  if (shouldRemoveRecentOnOpenFailure(nf, '\\\\server\\share\\p.json')) removeRecentProject('\\\\server\\share\\p.json');
  assert(getRecentProjects().length === 1, 'unavailable UNC reopen keeps the recent entry');
}

// --- Favorite toggle ---

{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  toggleFavoriteProject('/a/one.json');
  const list = getRecentProjects();
  const aEntry = list.find((e) => e.path === '/a/one.json');
  const bEntry = list.find((e) => e.path === '/b/two.json');
  assert(aEntry?.favorite === true, 'toggled entry is favorite');
  assert(!bEntry?.favorite, 'untouched entry is not favorite');
}

// Toggle off removes the favorite flag.
{
  reset();
  recordRecentProject('/a/one.json');
  toggleFavoriteProject('/a/one.json');
  toggleFavoriteProject('/a/one.json');
  const list = getRecentProjects();
  assert(list[0].favorite === false, 'double toggle removes favorite');
}

// Toggle on a non-existent path is a no-op.
{
  reset();
  recordRecentProject('/a/one.json');
  toggleFavoriteProject('/does/not/exist.json');
  assert(getRecentProjects().length === 1, 'toggle on missing path is a no-op');
}

// Favorite survives recordRecentProject refresh.
{
  reset();
  recordRecentProject('/a/one.json');
  toggleFavoriteProject('/a/one.json');
  recordRecentProject('/a/one.json');
  const list = getRecentProjects();
  assert(list[0].favorite === true, 'favorite survives re-recording');
  assert(list.length === 1, 're-recording does not duplicate');
}

// Removal drops the favorite flag (entry is gone).
{
  reset();
  recordRecentProject('/a/one.json');
  toggleFavoriteProject('/a/one.json');
  removeRecentProject('/a/one.json');
  assert(getRecentProjects().length === 0, 'removing a favorite drops the entry');
}

// Read normalization preserves the favorite field.
{
  reset();
  store.set('aerodirector:recentProjects', JSON.stringify([
    { path: '/a.json', lastOpened: 200, favorite: true },
    { path: '/b.json', lastOpened: 100 },
  ]));
  const list = getRecentProjects();
  assert(list[0].favorite === true, 'favorite field survives read normalization');
  assert(list[1].favorite === undefined, 'non-favorite has no favorite field');
}

// --- Clear all non-favorited ---

// Clear removes all non-favorited entries.
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  const removed = clearAllRecentProjects();
  assert(removed === 3, 'clear returns count of removed entries');
  assert(getRecentProjects().length === 0, 'all entries removed');
}

// Clear preserves favorited entries.
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  toggleFavoriteProject('/b/two.json');
  const removed = clearAllRecentProjects();
  assert(removed === 2, 'clear returns count of non-favorite entries removed');
  const list = getRecentProjects();
  assert(list.length === 1, 'only favorite survives');
  assert(list[0].path === '/b/two.json', 'favorite entry preserved');
  assert(list[0].favorite === true, 'favorite flag intact');
}

// Clear on empty list is a no-op returning 0.
{
  reset();
  const removed = clearAllRecentProjects();
  assert(removed === 0, 'clear on empty returns 0');
  assert(getRecentProjects().length === 0, 'still empty after clear');
}

// Clear when all entries are favorites is a no-op returning 0.
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  toggleFavoriteProject('/a/one.json');
  toggleFavoriteProject('/b/two.json');
  const removed = clearAllRecentProjects();
  assert(removed === 0, 'clear with all favorites returns 0');
  assert(getRecentProjects().length === 2, 'all favorites preserved');
}

// New entries can be added after clear.
{
  reset();
  recordRecentProject('/a/one.json');
  clearAllRecentProjects();
  recordRecentProject('/b/two.json');
  const list = getRecentProjects();
  assert(list.length === 1, 'new entry after clear');
  assert(list[0].path === '/b/two.json', 'new entry stored correctly');
}

// --- Sort mode: UI-layer sorting by name or most recent ---
// The data layer returns most-recent-first; the Home component re-sorts
// non-favorite entries based on user selection. These tests verify the
// sorting logic that the component applies.

// Sort by name: alphabetical by displayName, case-insensitive.
{
  reset();
  recordRecentProject('/z/zebra.json');
  recordRecentProject('/a/apple.json');
  recordRecentProject('/m/mango.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const sortedByName = [...recents].sort((a, b) =>
    displayName(a.path).localeCompare(displayName(b.path)),
  );
  assert(sortedByName[0].path === '/a/apple.json', 'name sort: apple first');
  assert(sortedByName[1].path === '/m/mango.json', 'name sort: mango second');
  assert(sortedByName[2].path === '/z/zebra.json', 'name sort: zebra third');
}

// Sort by recent: most-recent-first by lastOpened (default order from getRecentProjects).
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const sortedByRecent = [...recents].sort((a, b) => b.lastOpened - a.lastOpened);
  assert(sortedByRecent[0].path === '/c/three.json', 'recent sort: most recent first');
  assert(sortedByRecent[2].path === '/a/one.json', 'recent sort: oldest last');
}

// Favorites are excluded from the sorted recents list (component filters them out).
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  toggleFavoriteProject('/b/two.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  assert(recents.length === 2, 'favorites excluded from recents');
  assert(recents.every((e) => e.path !== '/b/two.json'), 'favorite not in recents list');
  const sortedByName = [...recents].sort((a, b) =>
    displayName(a.path).localeCompare(displayName(b.path)),
  );
  assert(sortedByName[0].path === '/a/one.json', 'name sort: apple first (no favorite)');
  assert(sortedByName[1].path === '/c/three.json', 'name sort: cherry second (no favorite)');
}

// Name sort is case-insensitive (localeCompare default behavior).
{
  reset();
  recordRecentProject('/z/Zebra.json');
  recordRecentProject('/a/apple.json');
  recordRecentProject('/m/Mango.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const sortedByName = [...recents].sort((a, b) =>
    displayName(a.path).localeCompare(displayName(b.path)),
  );
  assert(sortedByName[0].path === '/a/apple.json', 'case-insensitive: apple first');
  assert(sortedByName[1].path === '/m/Mango.json', 'case-insensitive: Mango second');
  assert(sortedByName[2].path === '/z/Zebra.json', 'case-insensitive: Zebra third');
}

// --- Search filter: UI-layer filtering by displayName substring ---
// The Home component filters non-favorite entries by a case-insensitive
// substring match on displayName. These tests verify the filtering logic
// that the component applies.

// Helper: simulate the component's search filter.
function matchesSearch(path: string, query: string): boolean {
  if (!query) return true;
  return displayName(path).toLowerCase().includes(query.toLowerCase());
}

// Empty query matches all entries.
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  recordRecentProject('/c/three.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const filtered = recents.filter((e) => matchesSearch(e.path, ''));
  assert(filtered.length === 3, 'empty query matches all entries');
}

// Search filters by displayName substring, case-insensitive.
{
  reset();
  recordRecentProject('/projects/AlphaCut.json');
  recordRecentProject('/projects/BetaRender.json');
  recordRecentProject('/projects/GammaEdit.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const filtered = recents.filter((e) => matchesSearch(e.path, 'alpha'));
  assert(filtered.length === 1, 'search matches one entry');
  assert(filtered[0].path === '/projects/AlphaCut.json', 'search matches AlphaCut');
}

// Search is case-insensitive.
{
  reset();
  recordRecentProject('/projects/AlphaCut.json');
  recordRecentProject('/projects/alphav2.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const filtered = recents.filter((e) => matchesSearch(e.path, 'ALPHA'));
  assert(filtered.length === 2, 'case-insensitive search matches both');
}

// Search with no matches returns empty list.
{
  reset();
  recordRecentProject('/a/one.json');
  recordRecentProject('/b/two.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const filtered = recents.filter((e) => matchesSearch(e.path, 'nonexistent'));
  assert(filtered.length === 0, 'no matches returns empty');
}

// Search combined with sort: filter first, then sort.
{
  reset();
  recordRecentProject('/z/Zebra.json');
  recordRecentProject('/a/Apple.json');
  recordRecentProject('/m/Mango.json');
  recordRecentProject('/b/Apricot.json');
  const list = getRecentProjects();
  const recents = list.filter((e) => !e.favorite);
  const filtered = recents.filter((e) => matchesSearch(e.path, 'a'));
  const sorted = [...filtered].sort((a, b) =>
    displayName(a.path).localeCompare(displayName(b.path)),
  );
  assert(sorted.length === 4, 'search+sort: four entries match "a"');
  assert(sorted[0].path === '/a/Apple.json', 'search+sort: Apple first');
  assert(sorted[1].path === '/b/Apricot.json', 'search+sort: Apricot second');
  assert(sorted[2].path === '/m/Mango.json', 'search+sort: Mango third');
  assert(sorted[3].path === '/z/Zebra.json', 'search+sort: Zebra fourth');
}

// Search does not affect favorites (favorites are always shown).
{
  reset();
  recordRecentProject('/a/Alpha.json');
  recordRecentProject('/b/Beta.json');
  toggleFavoriteProject('/b/Beta.json');
  const list = getRecentProjects();
  const favorites = list.filter((e) => e.favorite);
  const recents = list.filter((e) => !e.favorite);
  const filteredRecents = recents.filter((e) => matchesSearch(e.path, 'alpha'));
  assert(favorites.length === 1, 'favorites unaffected by search');
  assert(favorites[0].path === '/b/Beta.json', 'favorite still shown');
  assert(filteredRecents.length === 1, 'search filters recents only');
  assert(filteredRecents[0].path === '/a/Alpha.json', 'search matches Alpha in recents');
}

// --- Display helpers: displayName, parentFolder, relativeTime ---
// These pure helpers extract display information from recent project paths
// and timestamps. They are used by the Home screen to format entries.

// displayName extracts basename and strips .json extension.
{
  assert(displayName('/home/user/project.json') === 'project', 'displayName strips .json');
  assert(displayName('/home/user/Project.JSON') === 'Project', 'displayName strips .JSON case-insensitive');
  assert(displayName('C:\\Users\\test\\my-video.json') === 'my-video', 'displayName handles Windows paths');
  assert(displayName('/home/user/project') === 'project', 'displayName handles no extension');
  assert(displayName('project.json') === 'project', 'displayName handles relative path');
  assert(displayName('') === '', 'displayName handles empty path');
  assert(displayName('/path/to/.json') === '', 'displayName handles hidden file');
}

// parentFolder extracts immediate parent directory name.
{
  assert(parentFolder('/home/user/project.json') === 'user', 'parentFolder extracts parent');
  assert(parentFolder('C:\\Users\\test\\my-video.json') === 'test', 'parentFolder handles Windows paths');
  assert(parentFolder('/project.json') === '', 'parentFolder returns empty for root-level file');
  assert(parentFolder('project.json') === '', 'parentFolder returns empty for relative path');
  assert(parentFolder('/a/b/c/d.json') === 'c', 'parentFolder extracts immediate parent');
  assert(parentFolder('') === '', 'parentFolder handles empty path');
}

// relativeTime formats epoch-ms as human-readable relative time.
{
  const now = Date.now();
  assert(relativeTime(now) === 'just now', 'relativeTime: just now');
  assert(relativeTime(now - 30_000) === 'just now', 'relativeTime: 30s ago is just now');
  assert(relativeTime(now - 60_000) === '1m ago', 'relativeTime: 1m ago');
  assert(relativeTime(now - 5 * 60_000) === '5m ago', 'relativeTime: 5m ago');
  assert(relativeTime(now - 59 * 60_000) === '59m ago', 'relativeTime: 59m ago');
  assert(relativeTime(now - 60 * 60_000) === '1h ago', 'relativeTime: 1h ago');
  assert(relativeTime(now - 3 * 60 * 60_000) === '3h ago', 'relativeTime: 3h ago');
  assert(relativeTime(now - 23 * 60 * 60_000) === '23h ago', 'relativeTime: 23h ago');
  assert(relativeTime(now - 24 * 60 * 60_000) === '1d ago', 'relativeTime: 1d ago');
  assert(relativeTime(now - 7 * 24 * 60 * 60_000) === '7d ago', 'relativeTime: 7d ago');
}

console.log('recentProjects.test.ts: ok');
