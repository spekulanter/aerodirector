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

export function unwrapResult<T>(result: Result<T, ApiError>): T {
  if (result.status === 'ok') return result.data;
  throw new CommandError(result.error.code, result.error.message);
}
