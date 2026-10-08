// Typed adapter surface shared by every command call: unwraps the generated
// bindings' Result and converts ApiError into a typed UI error, so failures
// (including stale revisions) stay visible without losing user context.
import type { ApiError, Result } from '../bindings';

export class CommandError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CommandError';
    this.code = code;
  }
}

function isApiError(e: unknown): e is ApiError {
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof (e as { code?: unknown }).code === 'string' &&
    typeof (e as { message?: unknown }).message === 'string'
  );
}

// Tauri rejects with a plain string for IPC-level failures (ACL denial,
// argument deserialization), not an ApiError; keep those readable.
export function normalizeError(error: unknown): CommandError {
  if (error instanceof CommandError) return error;
  if (isApiError(error)) return new CommandError(error.code, error.message);
  if (typeof error === 'string' && error !== '') return new CommandError('ipc', error);
  if (error instanceof Error && error.message !== '') return new CommandError('ipc', error.message);
  return new CommandError('ipc', 'unexpected IPC failure');
}

export function unwrapResult<T>(result: Result<T, ApiError>): T {
  if (result.status === 'ok') return result.data;
  throw normalizeError(result.error);
}
