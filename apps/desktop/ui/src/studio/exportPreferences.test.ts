// Focused checks for export preferences persistence helpers: directory
// extraction, path building, preset round-trip, output-dir round-trip,
// storage-unavailable fallback, and corrupt/invalid storage recovery.
// Self-asserting script, same convention as ./exportModel.test.ts.
// Run: node --experimental-strip-types src/studio/exportPreferences.test.ts
import {
  directoryFromPath,
  buildOutputPath,
  getSavedPreset,
  savePreset,
  getSavedOutputDir,
  saveOutputDir,
  getSavedResolutionPreset,
  saveResolutionPreset,
} from './exportPreferences.ts';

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

// --- directoryFromPath ---

// POSIX paths
assert(directoryFromPath('/home/user/export-1080p.mp4') === '/home/user', 'POSIX: extracts directory');
assert(directoryFromPath('/videos/out.mp4') === '/videos', 'POSIX: single-segment directory');
assert(directoryFromPath('/a/b/c/file.mp4') === '/a/b/c', 'POSIX: deep directory');

// Windows paths
assert(directoryFromPath('C:\\Users\\test\\export.mp4') === 'C:\\Users\\test', 'Windows: extracts directory');
assert(directoryFromPath('D:\\videos\\out.mp4') === 'D:\\videos', 'Windows: D: drive');

// UNC paths
assert(directoryFromPath('\\\\nas\\exports\\file.mp4') === '\\\\nas\\exports', 'UNC: server+share extracts correctly');
assert(directoryFromPath('\\\\nas\\exports\\sub\\file.mp4') === '\\\\nas\\exports\\sub', 'UNC: deep path extracts correctly');
assert(directoryFromPath('\\\\server\\share\\export-1080p.mp4') === '\\\\server\\share', 'UNC: basic server+share+file');
assert(directoryFromPath('\\\\server\\file.mp4') === null, 'UNC: bare server without share returns null');
assert(directoryFromPath('\\\\') === null, 'UNC: bare \\\\ returns null');
assert(directoryFromPath('\\\\server') === null, 'UNC: bare \\\\server returns null');
assert(directoryFromPath('\\\\server\\') === null, 'UNC: \\\\server\\ with trailing slash returns null');

// Edge cases
assert(directoryFromPath('') === null, 'empty string returns null');
assert(directoryFromPath('file.mp4') === null, 'bare filename returns null');
assert(directoryFromPath('/') === null, 'root / returns null');
assert(directoryFromPath('C:\\') === null, 'Windows root C:\\ returns null');
assert(directoryFromPath('C:/') === null, 'Windows root C:/ returns null');
assert(directoryFromPath('/export-1080p.mp4') === null, 'file directly under / returns null');

// --- buildOutputPath ---

assert(buildOutputPath('/home/user', 'export-1080p.mp4') === '/home/user/export-1080p.mp4', 'build: POSIX 1080p');
assert(buildOutputPath('/home/user', 'export-4k.mp4') === '/home/user/export-4k.mp4', 'build: POSIX 4K');
assert(buildOutputPath('C:\\Users\\test', 'export-1080p.mp4') === 'C:\\Users\\test\\export-1080p.mp4', 'build: Windows');
assert(buildOutputPath(null, 'export-1080p.mp4') === null, 'build: null dir returns null');
assert(buildOutputPath('', 'export-1080p.mp4') === null, 'build: empty dir returns null');
assert(buildOutputPath('/home/user', '') === null, 'build: empty filename returns null');
// Trailing separator is normalised to avoid double separators
assert(buildOutputPath('/home/user/', 'export-1080p.mp4') === '/home/user/export-1080p.mp4', 'build: trailing POSIX slash trimmed');
assert(buildOutputPath('C:\\Users\\test\\', 'export-1080p.mp4') === 'C:\\Users\\test\\export-1080p.mp4', 'build: trailing Windows slash trimmed');

// --- Preset round-trip ---

{
  reset();
  assert(getSavedPreset() === 'Export1080p', 'default preset is Export1080p');
}

{
  reset();
  savePreset('Export4K30');
  assert(getSavedPreset() === 'Export4K30', 'saved preset round-trips');
}

{
  reset();
  savePreset('Export1080p');
  savePreset('Export4K30');
  assert(getSavedPreset() === 'Export4K30', 'last save wins');
}

// --- Output directory round-trip ---

{
  reset();
  assert(getSavedOutputDir() === null, 'default output dir is null');
}

{
  reset();
  saveOutputDir('/home/user/videos');
  assert(getSavedOutputDir() === '/home/user/videos', 'saved output dir round-trips');
}

{
  reset();
  saveOutputDir('C:\\Users\\test\\Exports');
  assert(getSavedOutputDir() === 'C:\\Users\\test\\Exports', 'Windows output dir round-trips');
}

{
  reset();
  saveOutputDir('\\\\nas\\exports');
  assert(getSavedOutputDir() === '\\\\nas\\exports', 'UNC output dir round-trips');
}

// --- Validation: invalid dirs are rejected ---

{
  reset();
  saveOutputDir('');
  assert(getSavedOutputDir() === null, 'empty dir is rejected');
}

{
  reset();
  saveOutputDir('relative/path');
  assert(getSavedOutputDir() === null, 'relative dir is rejected');
}

// --- Storage corruption recovery ---

{
  reset();
  store.set('aerodirector:exportPreset', 'NotAValidPreset');
  assert(getSavedPreset() === 'Export1080p', 'invalid preset string falls back to default');
}

{
  reset();
  store.set('aerodirector:exportPreset', '{not json');
  assert(getSavedPreset() === 'Export1080p', 'corrupt preset storage falls back to default');
}

{
  reset();
  store.set('aerodirector:exportOutputDir', 'relative/path');
  assert(getSavedOutputDir() === null, 'invalid stored dir is rejected on read');
}

{
  reset();
  store.set('aerodirector:exportOutputDir', '');
  assert(getSavedOutputDir() === null, 'empty stored dir is rejected on read');
}

// --- Storage unavailable: localStorage throws ---

{
  reset();
  const origGet = fakeLocalStorage.getItem;
  const origSet = fakeLocalStorage.setItem;
  fakeLocalStorage.getItem = () => { throw new Error('blocked'); };
  fakeLocalStorage.setItem = () => { throw new Error('blocked'); };
  try {
    assert(getSavedPreset() === 'Export1080p', 'getSavedPreset falls back on storage error');
    assert(getSavedOutputDir() === null, 'getSavedOutputDir falls back on storage error');
    // savePreset / saveOutputDir must not throw when storage is blocked
    savePreset('Export4K30');
    saveOutputDir('/some/dir');
    assert(true, 'save functions do not throw on storage error');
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
    assert(getSavedPreset() === 'Export1080p', 'getSavedPreset falls back when localStorage undefined');
    assert(getSavedOutputDir() === null, 'getSavedOutputDir falls back when localStorage undefined');
    savePreset('Export4K30');
    saveOutputDir('/some/dir');
    assert(true, 'save functions do not throw when localStorage undefined');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { value: saved, configurable: true });
  }
}

// --- Cross-check: directoryFromPath + buildOutputPath round-trip ---

{
  const fullPath = '/home/user/videos/export-1080p.mp4';
  const dir = directoryFromPath(fullPath);
  assert(dir === '/home/user/videos', 'round-trip: directory extracted');
  assert(buildOutputPath(dir, 'export-1080p.mp4') === fullPath, 'round-trip: path rebuilt identically');
}

{
  const fullPath = 'C:\\Users\\test\\Exports\\export-4k.mp4';
  const dir = directoryFromPath(fullPath);
  assert(dir === 'C:\\Users\\test\\Exports', 'round-trip: Windows directory extracted');
  assert(buildOutputPath(dir, 'export-4k.mp4') === fullPath, 'round-trip: Windows path rebuilt identically');
}

{
  const fullPath = '\\\\nas\\exports\\export-1080p.mp4';
  const dir = directoryFromPath(fullPath);
  assert(dir === '\\\\nas\\exports', 'round-trip: UNC directory extracted');
  assert(buildOutputPath(dir, 'export-1080p.mp4') === fullPath, 'round-trip: UNC path rebuilt identically');
}

{
  const fullPath = '\\\\nas\\exports\\sub\\export-4k.mp4';
  const dir = directoryFromPath(fullPath);
  assert(dir === '\\\\nas\\exports\\sub', 'round-trip: deep UNC directory extracted');
  assert(buildOutputPath(dir, 'export-4k.mp4') === fullPath, 'round-trip: deep UNC path rebuilt identically');
}

// --- Resolution preset round-trip ---

{
  reset();
  assert(getSavedResolutionPreset() === 'Source', 'default resolution preset is Source');
}

{
  reset();
  saveResolutionPreset('1080p');
  assert(getSavedResolutionPreset() === '1080p', 'saved resolution preset round-trips');
}

{
  reset();
  saveResolutionPreset('4K');
  assert(getSavedResolutionPreset() === '4K', '4K resolution preset round-trips');
}

{
  reset();
  saveResolutionPreset('1080pVertical');
  assert(getSavedResolutionPreset() === '1080pVertical', '1080pVertical resolution preset round-trips');
}

{
  reset();
  saveResolutionPreset('4KVertical');
  assert(getSavedResolutionPreset() === '4KVertical', '4KVertical resolution preset round-trips');
}

{
  reset();
  saveResolutionPreset('720p');
  saveResolutionPreset('1080p');
  assert(getSavedResolutionPreset() === '1080p', 'last save wins for resolution preset');
}

// --- Resolution preset validation ---

{
  reset();
  store.set('aerodirector:exportResolutionPreset', 'NotAValidPreset');
  assert(getSavedResolutionPreset() === 'Source', 'invalid resolution preset falls back to Source');
}

{
  reset();
  store.set('aerodirector:exportResolutionPreset', '{not json');
  assert(getSavedResolutionPreset() === 'Source', 'corrupt resolution preset storage falls back to Source');
}

// --- Resolution preset storage unavailable ---

{
  reset();
  const origGet = fakeLocalStorage.getItem;
  const origSet = fakeLocalStorage.setItem;
  fakeLocalStorage.getItem = () => { throw new Error('blocked'); };
  fakeLocalStorage.setItem = () => { throw new Error('blocked'); };
  try {
    assert(getSavedResolutionPreset() === 'Source', 'getSavedResolutionPreset falls back on storage error');
    saveResolutionPreset('4K');
    assert(true, 'saveResolutionPreset does not throw on storage error');
  } finally {
    fakeLocalStorage.getItem = origGet;
    fakeLocalStorage.setItem = origSet;
  }
}

console.log('exportPreferences.test.ts: all checks passed');
