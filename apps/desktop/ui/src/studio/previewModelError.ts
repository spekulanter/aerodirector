import type { ApiError } from '../bindings';

const KNOWN_MESSAGES: Record<string, string> = {
  RenderFailed: 'Preview rendering failed.',
  IpcError: 'Communication with the render process failed.',
  Cancelled: 'Preview was cancelled.',
};

export function formatPreviewError(error: ApiError): string {
  const known = KNOWN_MESSAGES[error.code];
  if (known) return known;
  return `Preview failed: ${error.message}`;
}
