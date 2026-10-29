// Settings model: localStorage-backed preferences for app behavior.
// Pure functions with no React dependency — same convention as
// ./recentProjects.ts and ../studio/exportPreferences.ts.

const AUTO_REOPEN_KEY = 'aerodirector:autoReopenLastProject';

// Read the auto-reopen preference. Defaults to true when no preference is
// stored (preserves existing behavior) or when localStorage is unavailable.
// Any value other than the explicit string 'false' is treated as enabled.
export function getAutoReopenPreference(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUTO_REOPEN_KEY) : null;
    return raw !== 'false';
  } catch {
    return true;
  }
}

// Persist the auto-reopen preference. Stores 'true' or 'false' as strings.
// Silently degrades when localStorage is unavailable or throws.
export function setAutoReopenPreference(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTO_REOPEN_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // Storage unavailable — silently degrade
  }
}
