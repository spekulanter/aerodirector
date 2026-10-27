const KEY_PREFIX = 'aerodirector.panel.';
const KEY_SUFFIX = '.collapsed';

function storageKey(panelName: string): string {
  return `${KEY_PREFIX}${panelName}${KEY_SUFFIX}`;
}

export function readPanelCollapsed(panelName: string, defaultCollapsed: boolean): boolean {
  if (typeof localStorage === 'undefined') return defaultCollapsed;
  try {
    const stored = localStorage.getItem(storageKey(panelName));
    if (stored === 'true') return true;
    if (stored === 'false') return false;
  } catch {
    // localStorage unavailable or access denied
  }
  return defaultCollapsed;
}

export function writePanelCollapsed(panelName: string, collapsed: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey(panelName), String(collapsed));
  } catch {
    // localStorage unavailable or quota exceeded
  }
}
