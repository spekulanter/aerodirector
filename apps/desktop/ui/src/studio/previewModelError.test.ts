import { formatPreviewError } from './previewModelError.ts';

function assert(condition: boolean, label: string) {
  if (!condition) {
    throw new Error(`FAIL: ${label}`);
  }
}

function assertEqual(actual: string, expected: string, label: string) {
  if (actual !== expected) {
    throw new Error(`FAIL: ${label} — expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  }
}

// Known code: RenderFailed — returns safe message, omits code
assertEqual(
  formatPreviewError({ code: 'RenderFailed', message: 'GPU timeout' }),
  'Preview rendering failed.',
  'RenderFailed maps to safe message',
);

// Known code: IpcError — returns safe message, omits code
assertEqual(
  formatPreviewError({ code: 'IpcError', message: 'pipe closed' }),
  'Communication with the render process failed.',
  'IpcError maps to safe message',
);

// Known code: Cancelled — returns safe message, omits code
assertEqual(
  formatPreviewError({ code: 'Cancelled', message: 'user requested stop' }),
  'Preview was cancelled.',
  'Cancelled maps to safe message',
);

// Unknown code — omits the code, retains useful message
assertEqual(
  formatPreviewError({ code: 'DiskFull', message: 'no space left on device' }),
  'Preview failed: no space left on device',
  'unknown code falls back with message only',
);

// Code omission: no known code appears in its own output
for (const code of ['RenderFailed', 'IpcError', 'Cancelled']) {
  const result = formatPreviewError({ code, message: 'anything' });
  assert(!result.includes(code), `${code} must not appear in formatted output`);
}

// Unknown code omission: the code token must not leak into the fallback
const unknown = formatPreviewError({ code: 'WeirdError', message: 'something broke' });
assert(!unknown.includes('WeirdError'), 'unknown code must not appear in fallback output');
assert(unknown.includes('something broke'), 'fallback must retain the original message');

console.log('previewModelError.test.ts passed');
