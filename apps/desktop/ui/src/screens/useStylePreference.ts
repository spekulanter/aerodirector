import { useState, useEffect } from 'react';
import type { OneTapStyle } from '../bindings';

export const STORAGE_KEY = 'aerodirector.onetap.style';
export const DEFAULT_STYLE: OneTapStyle = 'Highlight';

export function readStoredStyle(): OneTapStyle {
  if (typeof localStorage === 'undefined') return DEFAULT_STYLE;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'Highlight' || stored === 'Cinematic') return stored;
  } catch {
    // localStorage unavailable or access denied
  }
  return DEFAULT_STYLE;
}

export function writeStoredStyle(style: OneTapStyle): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, style);
  } catch {
    // localStorage unavailable or quota exceeded
  }
}

export function useStylePreference(): [OneTapStyle, (style: OneTapStyle) => void] {
  const [style, setStyleState] = useState<OneTapStyle>(readStoredStyle);

  const setStyle = (newStyle: OneTapStyle) => {
    setStyleState(newStyle);
    writeStoredStyle(newStyle);
  };

  useEffect(() => {
    // Sync with localStorage on mount in case it changed elsewhere
    const stored = readStoredStyle();
    if (stored !== style) {
      setStyleState(stored);
    }
  }, []);

  return [style, setStyle];
}
