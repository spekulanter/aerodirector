// True inside the Tauri host; false in a plain browser (demo mode).
export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
