// localStorage-backed export preferences: last-selected preset, last-selected
// resolution preset, and last output directory. Pure functions over storage
// keys — no React dependency, same convention as ./exportModel.ts and
// ../project/recentProjects.ts.
//
// The output *directory* is persisted, never the full file path. The OS save
// dialog returns a full path (dir + filename), but reusing a stale filename
// across sessions risks silent overwrites. On restore the directory is
// combined with the current preset's default name (supplied by the caller)
// so the user sees a fresh filename in the same location.
import type { ExportPreset, ExportQuality } from '../bindings';
import type { ExportResolutionPreset, DeliveryTarget } from './exportModel';

const PRESET_KEY = 'aerodirector:exportPreset';
const RESOLUTION_PRESET_KEY = 'aerodirector:exportResolutionPreset';
const QUALITY_KEY = 'aerodirector:exportQuality';
const DELIVERY_TARGET_KEY = 'aerodirector:exportDeliveryTarget';
const OUTPUT_DIR_KEY = 'aerodirector:exportOutputDir';

const VALID_PRESETS: ReadonlySet<string> = new Set(['Export720p', 'Export1080p', 'Export4K30', 'Export1080pVertical', 'Export4KVertical']);
const DEFAULT_PRESET: ExportPreset = 'Export1080p';

const VALID_RESOLUTION_PRESETS: ReadonlySet<string> = new Set([
  'Source', '720p', '1080p', '4K', '1080pVertical', '4KVertical',
]);
const DEFAULT_RESOLUTION_PRESET: ExportResolutionPreset = 'Source';

const VALID_QUALITIES: ReadonlySet<string> = new Set(['SmallerFile', 'Balanced', 'HigherQuality']);
const DEFAULT_QUALITY: ExportQuality = 'Balanced';

const VALID_DELIVERY_TARGETS: ReadonlySet<string> = new Set([
  'YouTubeLandscape', 'YouTubeShorts', 'TikTokVertical', 'InstagramReels',
]);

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

// Resolution preset persistence: last-selected output resolution preset.
// Defaults to 'Source' (project resolution) for backward compatibility.
export function getSavedResolutionPreset(): ExportResolutionPreset {
  try {
    const raw = safeGetItem(RESOLUTION_PRESET_KEY);
    if (raw !== null && VALID_RESOLUTION_PRESETS.has(raw)) return raw as ExportResolutionPreset;
  } catch { /* storage unavailable — fall through */ }
  return DEFAULT_RESOLUTION_PRESET;
}

export function saveResolutionPreset(preset: ExportResolutionPreset): void {
  if (!VALID_RESOLUTION_PRESETS.has(preset)) return;
  safeSetItem(RESOLUTION_PRESET_KEY, preset);
}

// Quality persistence: last-selected export quality.
// Defaults to 'Balanced' for backward compatibility.
export function getSavedQuality(): ExportQuality {
  try {
    const raw = safeGetItem(QUALITY_KEY);
    if (raw !== null && VALID_QUALITIES.has(raw)) return raw as ExportQuality;
  } catch { /* storage unavailable — fall through */ }
  return DEFAULT_QUALITY;
}

export function saveQuality(quality: ExportQuality): void {
  if (!VALID_QUALITIES.has(quality)) return;
  safeSetItem(QUALITY_KEY, quality);
}

// Delivery target persistence: last-selected social delivery preset.
// Returns null when none has been chosen (the user is in manual mode).
export function getSavedDeliveryTarget(): DeliveryTarget | null {
  try {
    const raw = safeGetItem(DELIVERY_TARGET_KEY);
    if (raw !== null && VALID_DELIVERY_TARGETS.has(raw)) return raw as DeliveryTarget;
  } catch { /* storage unavailable — fall through */ }
  return null;
}

export function saveDeliveryTarget(target: DeliveryTarget | null): void {
  if (target === null) {
    safeSetItem(DELIVERY_TARGET_KEY, '');
    return;
  }
  if (!VALID_DELIVERY_TARGETS.has(target)) return;
  safeSetItem(DELIVERY_TARGET_KEY, target);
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
