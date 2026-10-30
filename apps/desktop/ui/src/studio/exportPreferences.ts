// localStorage-backed export preferences: last-selected preset and last
// output directory. Pure functions over two storage keys — no React
// dependency, same convention as ./exportModel.ts and ../project/recentProjects.ts.
//
// The output *directory* is persisted, never the full file path. The OS save
// dialog returns a full path (dir + filename), but reusing a stale filename
// across sessions risks silent overwrites. On restore the directory is
// combined with the current preset's default name (supplied by the caller)
// so the user sees a fresh filename in the same location.
import type { ExportPreset } from '../bindings';
import type { ExportResolutionPreset } from './exportModel';

const PRESET_KEY = 'aerodirector:exportPreset';
const RESOLUTION_PRESET_KEY = 'aerodirector:exportResolutionPreset';
const OUTPUT_DIR_KEY = 'aerodirector:exportOutputDir';

const VALID_PRESETS: ReadonlySet<string> = new Set(['Export1080p', 'Export4K30']);
const DEFAULT_PRESET: ExportPreset = 'Export1080p';
// Keep the pre-existing 1080p output as the default for users upgrading.
const VALID_RESOLUTION_PRESETS: ReadonlySet<string> = new Set([
  'Source', '720p', '1080p', '4K', '1080pVertical', '4KVertical',
]);
const DEFAULT_RESOLUTION_PRESET: ExportResolutionPreset = '1080p';

// Extract the directory portion of a full file path. Returns null when the
// path has no separable directory (bare filename, empty, or root-only).
// Handles POSIX (/home/user/file.mp4 → /home/user), Windows
// (C:\Users\file.mp4 → C:\Users), and UNC (\\server\share\file.mp4 →
// \\server\share). Root paths (/, C:\, \\server without share) return null
// because they are not useful as a persisted export location.
export function directoryFromPath(fullPath: string): string | null {
  if (!fullPath) return null;

  // UNC absolute: \\server\share[\…]\file — must have server + share + file
  if (fullPath.startsWith('\\\\')) {
    const uncMatch = fullPath.match(/^(\\\\[^\\/]+[\\/][^\\/]+.*)[\\/][^\\/]+$/);
    if (uncMatch) {
      const dir = uncMatch[1];
      // Reject bare \\server (no share segment)
      if (/^\\\\[^\\/]+$/.test(dir)) return null;
      return dir;
    }
    return null;
  }

  // Windows absolute: drive letter + colon + backslash segments
  const winMatch = fullPath.match(/^([A-Za-z]:[\\/].*)[\\/][^\\/]+$/);
  if (winMatch) {
    const dir = winMatch[1];
    if (/^[A-Za-z]:[\\/]$/.test(dir)) return null;
    return dir;
  }

  // POSIX absolute: / segments
  const lastSlash = fullPath.lastIndexOf('/');
  if (lastSlash <= 0) return null;
  const dir = fullPath.slice(0, lastSlash);
  // Reject Windows drive roots that slipped through with forward slashes
  // (e.g. "C:/" → dir would be "C:").
  if (/^[A-Za-z]:$/.test(dir)) return null;
  return dir;
}

// Combine a persisted directory with a filename to produce the full path the
// dialog shows and the backend exports to. The caller supplies the filename
// (typically defaultExportName(preset)) so this module has no dependency on
// exportModel — keeps it self-contained for node --experimental-strip-types
// testing. Returns null when either argument is null/empty.
export function buildOutputPath(dir: string | null, filename: string): string | null {
  if (!dir || !filename) return null;
  const sep = dir.includes('\\') ? '\\' : '/';
  const trimmed = dir.endsWith(sep) ? dir.slice(0, -1) : dir;
  return `${trimmed}${sep}${filename}`;
}

export function getSavedPreset(): ExportPreset {
  try {
    const raw = safeGetItem(PRESET_KEY);
    if (raw !== null && VALID_PRESETS.has(raw)) return raw as ExportPreset;
  } catch { /* storage unavailable — fall through */ }
  return DEFAULT_PRESET;
}

export function savePreset(preset: ExportPreset): void {
  if (!VALID_PRESETS.has(preset)) return;
  safeSetItem(PRESET_KEY, preset);
}

// Human-readable label for an export preset, shown in the Export dialog and
// anywhere the preset is displayed to the user. Covers every ExportPreset
// variant; unknown values fall back to the raw enum so a future backend
// addition is visible rather than silently blank.
export function formatPresetLabel(preset: ExportPreset): string {
  switch (preset) {
    case 'ExportSource': return 'Source (Project Resolution)';
    case 'Export720p': return '720p HD';
    case 'Export1080p': return '1080p Full HD';
    case 'Export4K30': return '4K Ultra HD (30 fps)';
    case 'Export1080pVertical': return '1080p Vertical';
    case 'Export4KVertical': return '4K Vertical (30 fps)';
    default: return preset;
  }
}

export function getSavedOutputDir(): string | null {
  try {
    const raw = safeGetItem(OUTPUT_DIR_KEY);
    if (raw !== null && isValidDir(raw)) return raw;
  } catch { /* storage unavailable — fall through */ }
  return null;
}

export function saveOutputDir(dir: string): void {
  if (!isValidDir(dir)) return;
  safeSetItem(OUTPUT_DIR_KEY, dir);
}

// Clear the persisted output directory preference. Returns true if a value
// was removed, false if no preference was stored. Silently degrades when
// localStorage is unavailable or throws.
export function clearOutputDir(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(OUTPUT_DIR_KEY) !== null) {
      localStorage.removeItem(OUTPUT_DIR_KEY);
      return true;
    }
  } catch {
    // Storage unavailable — silently degrade
  }
  return false;
}

export function getSavedResolutionPreset(): ExportResolutionPreset {
  const raw = safeGetItem(RESOLUTION_PRESET_KEY);
  if (raw !== null && VALID_RESOLUTION_PRESETS.has(raw)) return raw as ExportResolutionPreset;
  // Migrate the earlier two-preset preference without changing the user's
  // selected output size. With no stored preference, retain the old 1080p default.
  return getSavedPreset() === 'Export4K30' ? '4K' : DEFAULT_RESOLUTION_PRESET;
}

export function saveResolutionPreset(preset: ExportResolutionPreset): void {
  if (VALID_RESOLUTION_PRESETS.has(preset)) safeSetItem(RESOLUTION_PRESET_KEY, preset);
}

// Absolute-looking directory: POSIX (/…) or Windows (C:\… or \\server\share).
// Rejects empty strings and relative paths.
function isValidDir(dir: string): boolean {
  if (!dir) return false;
  if (/^[A-Za-z]:[\\/]/.test(dir)) return true;
  if (dir.startsWith('/')) return true;
  return /^\\\\[^\\/]+[\\/]/.test(dir);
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
    // Quota exceeded or storage blocked — silently degrade; the feature is
    // best-effort and the dialog falls back to current defaults.
  }
}
