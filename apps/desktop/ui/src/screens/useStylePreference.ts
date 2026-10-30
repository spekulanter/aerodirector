import { useCallback, useState, useEffect } from 'react';
import type { OneTapStyle } from '../bindings';

export const STORAGE_KEY = 'aerodirector.onetap.style';
export const DEFAULT_STYLE: OneTapStyle = 'Highlight';

function safeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readStoredStyle(): OneTapStyle {
  const storage = safeLocalStorage();
  if (!storage) return DEFAULT_STYLE;
  try {
    const stored = storage.getItem(STORAGE_KEY);
    if (stored === 'Highlight' || stored === 'Cinematic') return stored;
  } catch {
    // localStorage access denied
  }
  return DEFAULT_STYLE;
}

export function writeStoredStyle(style: OneTapStyle): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, style);
  } catch {
    // localStorage unavailable or quota exceeded
  }
}

export function useStylePreference(): [OneTapStyle, (style: OneTapStyle) => void] {
  const [style, setStyleState] = useState<OneTapStyle>(readStoredStyle);

  const setStyle = useCallback((newStyle: OneTapStyle) => {
    setStyleState(newStyle);
    writeStoredStyle(newStyle);
  }, []);

  useEffect(() => {
    // Sync with localStorage on mount in case it changed elsewhere
    const stored = readStoredStyle();
    if (stored !== style) {
      setStyleState(stored);
    }
  }, []);

  return [style, setStyle];
}
