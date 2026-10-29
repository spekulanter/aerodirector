// Pure helpers for Inspector source file lookup and display.
// Extracted so the logic can be unit-tested without a DOM.
import type { MediaDescriptor } from '../bindings';

/**
 * Extract the filename (basename) from a file path.
 * Handles both forward slashes (Unix) and backslashes (Windows).
 * Returns the original string if no path separator is found.
 */
export function extractFilename(path: string): string {
  if (!path) return '';
  // Handle both Unix (/) and Windows (\) path separators
  const lastSlash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
}

/**
 * Look up a MediaDescriptor by media_id from the media array.
 * Returns undefined if not found.
 */
export function findMediaById(
  media: readonly MediaDescriptor[],
  mediaId: string,
): MediaDescriptor | undefined {
  return media.find((m) => m.id === mediaId);
}
