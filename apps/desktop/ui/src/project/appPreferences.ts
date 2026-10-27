// Unified app preferences clearing utility. Provides a single function to
// reset all user preferences to defaults — useful for troubleshooting or
// when users want a clean slate.
//
// This module coordinates clearing across multiple preference stores:
// - Export preferences (preset and output directory)
// - Auto-reopen last project preference
//
// Each preference store manages its own localStorage keys; this module
// provides the orchestration layer. Silently degrades when localStorage
// is unavailable — best-effort cleanup, not critical path.

const EXPORT_PRESET_KEY = 'aerodirector:exportPreset';
const EXPORT_OUTPUT_DIR_KEY = 'aerodirector:exportOutputDir';
const AUTO_REOPEN_KEY = 'aerodirector:autoReopenLastProject';

// Clear all app preferences. Returns the number of preferences that were
// actually removed (0 if none were set or storage unavailable). Useful for
// showing user feedback ("Cleared N preferences") or skipping no-ops.
export function clearAllPreferences(): number {
  let cleared = 0;

  if (safeRemoveItem(EXPORT_PRESET_KEY)) cleared++;
  if (safeRemoveItem(EXPORT_OUTPUT_DIR_KEY)) cleared++;
  if (safeRemoveItem(AUTO_REOPEN_KEY)) cleared++;

  return cleared;
}

// Remove a single localStorage key. Returns true if the key existed and was
// removed, false if it didn't exist or storage is unavailable.
function safeRemoveItem(key: string): boolean {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(key) !== null) {
      localStorage.removeItem(key);
      return true;
    }
  } catch {
    // Storage unavailable — silently degrade
  }
  return false;
}
