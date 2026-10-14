// localStorage-backed recent projects list. Pure functions over a fixed-size,
// deduplicated, most-recent-first list of {path, lastOpened} entries. No React
// dependency — the store calls record/remove after lifecycle events and Home
// reads the list on render.
const STORAGE_KEY = 'aerodirector:recentProjects';
const MAX_ENTRIES = 10;

export interface RecentEntry {
  path: string;
  lastOpened: number;
}

// Parse raw JSON safely; return [] on any corruption.
function parse(raw: string | null): RecentEntry[] {
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e: unknown): e is RecentEntry =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as RecentEntry).path === 'string' &&
        typeof (e as RecentEntry).lastOpened === 'number',
    );
  } catch {
    return [];
  }
}

export function getRecentProjects(): RecentEntry[] {
  try {
    return parse(safeGetItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

// Add or refresh an entry. Deduplicates by exact path, moves it to the front,
// and caps at MAX_ENTRIES. Ignores non-absolute / demo paths.
export function recordRecentProject(path: string): void {
  if (!isValidPath(path)) return;
  const list = getRecentProjects().filter((e) => e.path !== path);
  list.unshift({ path, lastOpened: Date.now() });
  if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
  safeSetItem(STORAGE_KEY, JSON.stringify(list));
}

export function removeRecentProject(path: string): void {
  const list = getRecentProjects().filter((e) => e.path !== path);
  safeSetItem(STORAGE_KEY, JSON.stringify(list));
}

// Paths must be absolute-looking and not the demo sentinel. The native host
// always produces absolute paths; this guard keeps demo / bogus entries out.
function isValidPath(path: string): boolean {
  if (path === '' || path === 'demo://browser-only') return false;
  // Accept Windows (C:\…) and POSIX (/…) absolute paths.
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/');
}

function safeGetItem(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Storage full or blocked — silently degrade; the feature is best-effort.
  }
}
