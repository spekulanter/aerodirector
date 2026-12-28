import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyFilenameToClipboard } from './MediaBin';

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

describe('copyFilenameToClipboard', () => {
  const original = navigator.clipboard;
  afterEach(() => setClipboard(original));

  it('reports failure when the clipboard is unavailable', async () => {
    setClipboard(undefined);
    expect((await copyFilenameToClipboard('clip.mp4')).ok).toBe(false);
  });

  it('writes the exact file name and never returns it', async () => {
    const writeText = vi.fn(async () => undefined);
    setClipboard({ writeText });
    const result = await copyFilenameToClipboard('drone_shot.mp4');
    expect(writeText).toHaveBeenCalledWith('drone_shot.mp4');
    expect(result.ok).toBe(true);
    expect(result).not.toHaveProperty('filename');
  });

  it('reports failure when the write is refused', async () => {
    setClipboard({ writeText: async () => { throw new Error('denied'); } });
    const result = await copyFilenameToClipboard('secret.mp4');
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty('filename');
  });
});
