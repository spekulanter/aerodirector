import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { isTauriEnvironment } from '../env';

/**
 * Opens or focuses a utility window by its label.
 * Returns null on success, or an error message string on failure.
 */
export async function openUtilityWindow(label: string): Promise<string | null> {
  if (!isTauriEnvironment()) {
    return 'Utility windows are only available in the native desktop app';
  }

  try {
    const window = await WebviewWindow.getByLabel(label);
    if (!window) {
      return `Utility window "${label}" is not available`;
    }

    await window.show();
    await window.setFocus();
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `Failed to open utility window: ${message}`;
  }
}
