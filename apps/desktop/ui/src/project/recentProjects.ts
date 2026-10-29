// localStorage-backed recent projects list. Pure functions over a fixed-size,
// deduplicated, most-recent-first list of {path, lastOpened} entries. No React
// dependency — the store calls record/remove after lifecycle events and Home
// reads the list on render.
const STORAGE_KEY = 'aerodirector:recentProjects';
const MAX_ENTRIES = 10;

export interface RecentEntry {
  path: string;
  lastOpened: number;
  favorite?: boolean;
}

// Parse raw JSON safely; return [] on any corruption. Entries must have a
// string path and a finite epoch-ms lastOpened; anything else is dropped.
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
        typeof (e as RecentEntry).lastOpened === 'number' &&
        Number.isFinite((e as RecentEntry).lastOpened),
    );
  } catch {
    return [];
  }
}

// Storage can hold stale shapes (hand-edited or written by an older build):
// normalise every read to valid, exact-path-deduped, MAX_ENTRIES
// most-recent-first entries. Duplicates keep the newest lastOpened. The
// write path (record/remove) reads through this, so writes self-heal.
function normalize(entries: RecentEntry[]): RecentEntry[] {
  const sorted = [...entries].sort((a, b) => b.lastOpened - a.lastOpened);
  const seen = new Set<string>();
  const out: RecentEntry[] = [];
  for (const entry of sorted) {
    if (seen.has(entry.path) || !isValidPath(entry.path)) continue;
    seen.add(entry.path);
    out.push(entry);
    if (out.length === MAX_ENTRIES) break;
  }
  return out;
}

export function getRecentProjects(): RecentEntry[] {
  try {
    return normalize(parse(safeGetItem(STORAGE_KEY)));
  } catch {
    return [];
  }
}

// Add or refresh an entry. Deduplicates by exact path, moves it to the front,
// and caps at MAX_ENTRIES. Ignores non-absolute / demo paths. Preserves the
// favorite flag when refreshing an existing entry.
export function recordRecentProject(path: string): void {
  if (!isValidPath(path)) return;
  const list = getRecentProjects();
  const existing = list.find((e) => e.path === path);
  const favorite = existing?.favorite ?? false;
  const filtered = list.filter((e) => e.path !== path);
  filtered.unshift({ path, lastOpened: Date.now(), favorite });
  if (filtered.length > MAX_ENTRIES) filtered.length = MAX_ENTRIES;
  safeSetItem(STORAGE_KEY, JSON.stringify(filtered));
}

export function removeRecentProject(path: string): void {
  const list = getRecentProjects().filter((e) => e.path !== path);
  safeSetItem(STORAGE_KEY, JSON.stringify(list));
}

// Toggle the favorite flag on an entry. No-op if the path is not in the list.
// Favorites survive re-recording (recordRecentProject preserves the flag).
export function toggleFavoriteProject(path: string): void {
  const list = getRecentProjects();
  const entry = list.find((e) => e.path === path);
  if (!entry) return;
  entry.favorite = !entry.favorite;
  safeSetItem(STORAGE_KEY, JSON.stringify(list));
}

// Remove all non-favorited entries. Favorites are preserved intact. Returns
// the number of entries removed so callers can show feedback or skip no-ops.
export function clearAllRecentProjects(): number {
  const before = getRecentProjects();
  const kept = before.filter((e) => e.favorite);
  if (kept.length === before.length) return 0;
  safeSetItem(STORAGE_KEY, JSON.stringify(kept));
  return before.length - kept.length;
}

// Paths must be absolute-looking and not the demo sentinel. The native host
// always produces absolute paths; this guard keeps demo / bogus entries out.
function isValidPath(path: string): boolean {
  if (path === '' || path === 'demo://browser-only') return false;
  // Accept Windows (C:\…) and POSIX (/…) absolute paths.
  if (/^[A-Za-z]:[\\/]/.test(path)) return true;
  if (path.startsWith('/')) return true;
  // UNC (\\server\share\…) and extended-length (\\?\C:\…, \\?\UNC\server\…)
  // forms. Confirmed against the native contract: project_open passes the
  // string straight to std::fs::File::open, which accepts both on Windows.
  return /^\\\\[^\\/]+[\\/]/.test(path);
}

export function isNetworkPath(path: string): boolean {
  const p = path.replace(/\//g, '\\');
  if (p.startsWith('\\\\?\\UNC\\')) return p.length > '\\\\?\\UNC\\'.length;
  if (p.startsWith('\\\\?\\')) return false;
  return /^\\\\[^\\]+/.test(p);
}

// Whether a failed project_open result confirms the recent entry is stale
// (file gone) rather than transient. The native contract maps every
// std::fs failure — NotFound AND permission / network-share errors — to the
// single ApiError code "io" (main.rs From<SessionError>), and every other
// open failure (invalid_project, unknown_format_version, invalid_edit, ipc)
// implies the file was reachable. No code currently distinguishes
// "missing file" from "transient I/O", so entries are preserved on all
// failures and the error is surfaced instead. If the host later exposes a
// distinct not-found code, match it here to re-enable targeted removal.
//
// A UNC / network path is never treated as confirmed-missing: an offline host
// or share can surface NotFound (Win32 53/67), so those entries are kept even
// when the code is "not_found".
export function shouldRemoveRecentOnOpenFailure(error: unknown, path?: string): boolean {
  if (path !== undefined && isNetworkPath(path)) return false;
  const code =
    typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : null;
  return code === 'not_found';
}

// Display helpers for Recent Projects UI. Pure functions, no React dependency.
// These helpers are used by the Home screen to format recent project entries
// for display. Extracted here so they can be unit tested and reused.

// Extract the project display name from a full path. Takes the basename and
// strips the .json extension (case-insensitive). Falls back to the full path
// if no basename can be extracted.
export function displayName(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.json$/i, '');
}

// Extract the parent folder name from a full path. Returns the immediate
// parent directory name, or empty string if the path has fewer than 2 segments.
export function parentFolder(path: string): string {
  const segments = path.split(/[\\/]/);
  if (segments.length < 2) return '';
  return segments[segments.length - 2];
}

// Format an epoch-ms timestamp as a human-readable relative time string.
// Returns "just now" for <1 min, "Nm ago" for <1 hour, "Nh ago" for <1 day,
// or "Nd ago" for older timestamps.
export function relativeTime(epochMs: number): string {
  const diff = Date.now() - epochMs;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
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
