import { parseTimecode } from './parseTimecode.ts';

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL: ${label}`);
}

function run() {
  const fps = 30;

  // Full SMPTE: HH:MM:SS:FF
  assert(parseTimecode('00:00:00:00', fps) === 0, 'zero timecode → 0 frames');
  assert(parseTimecode('00:00:01:00', fps) === 30, '1 second → 30 frames at 30fps');
  assert(parseTimecode('00:01:00:00', fps) === 1800, '1 minute → 1800 frames');
  assert(parseTimecode('01:00:00:00', fps) === 108000, '1 hour → 108000 frames');
  assert(parseTimecode('00:00:00:15', fps) === 15, '15 frames at 30fps');
  assert(parseTimecode('01:30:45:10', fps) === 5400 * 30 + 45 * 30 + 10, '1h30m45s10f');

  // Short forms
  assert(parseTimecode('00:01:00', fps) === 60 * 30, 'MM:SS:00 → 1 minute');
  assert(parseTimecode('01:30', fps) === 90 * 30, 'MM:SS → 1m30s');
  assert(parseTimecode('45', fps) === 45 * 30, 'SS → 45 seconds');

  // Dot separator
  assert(parseTimecode('00.01.00.00', fps) === 1800, 'dot separator accepted');

  // Mixed colon and dot separators (both accepted, no semicolons)
  assert(parseTimecode('00:01.00:00', fps) === 1800, 'mixed colon+dot accepted');

  // Leading/trailing whitespace
  assert(parseTimecode('  00:00:01:00  ', fps) === 30, 'whitespace trimmed');

  // Different frame rates
  assert(parseTimecode('00:00:01:00', 24) === 24, '1 second at 24fps');
  assert(parseTimecode('00:00:01:00', 25) === 25, '1 second at 25fps');
  assert(parseTimecode('00:00:01:00', 60) === 60, '1 second at 60fps');
  assert(parseTimecode('00:00:00:23', 24) === 23, '23 frames at 24fps (max valid)');

  // Frames field must be < fps
  assert(parseTimecode('00:00:00:30', 30) === null, 'frames=30 invalid at 30fps');
  assert(parseTimecode('00:00:00:24', 24) === null, 'frames=24 invalid at 24fps');
  assert(parseTimecode('00:00:00:29', 30) === 29, 'frames=29 valid at 30fps');

  // Minutes/seconds range
  assert(parseTimecode('00:60:00', fps) === null, 'minutes=60 rejected');
  assert(parseTimecode('00:00:60', fps) === null, 'seconds=60 rejected');

  // Invalid inputs
  assert(parseTimecode('', fps) === null, 'empty string → null');
  assert(parseTimecode('   ', fps) === null, 'whitespace only → null');
  assert(parseTimecode('abc', fps) === null, 'non-numeric → null');
  assert(parseTimecode('00:00:00:00:00', fps) === null, '5 parts → null');
  assert(parseTimecode(':::', fps) === null, 'empty parts → null');
  assert(parseTimecode('00:00:00:', fps) === null, 'trailing separator → null');
  assert(parseTimecode(':00:00:00', fps) === null, 'leading separator → null');
  assert(parseTimecode('00:00:00:-1', fps) === null, 'negative frames → null');
  assert(parseTimecode('00:00:01:00', Infinity) === null, 'Infinity fps → null');
  assert(parseTimecode('+00:00:01:00', fps) === null, 'leading plus → null');

  // Invalid fps
  assert(parseTimecode('00:00:01:00', 0) === null, 'fps=0 → null');
  assert(parseTimecode('00:00:01:00', -1) === null, 'negative fps → null');
  assert(parseTimecode('00:00:01:00', NaN) === null, 'NaN fps → null');

  // FPS contract: fps must be >= 1
  assert(parseTimecode('00:00:01:00', 0.1) === null, 'fps=0.1 → null');
  assert(parseTimecode('00:00:01:00', 0.4) === null, 'fps=0.4 → null');
  assert(parseTimecode('00:00:01:00', 0.49) === null, 'fps=0.49 → null');
  assert(parseTimecode('00:00:01:00', 0.5) === null, 'fps=0.5 → null (below 1)');
  assert(parseTimecode('00:00:01:00', 0.99) === null, 'fps=0.99 → null (below 1)');
  assert(parseTimecode('00:00:01:00', 1) === 1, 'fps=1 → accepted, 1s = 1 frame');
  assert(parseTimecode('00:00:00:00', 1) === 0, 'fps=1 zero timecode → 0');

  // Semicolon rejection (drop-frame notation not implemented)
  assert(parseTimecode('00;01;00;00', fps) === null, 'semicolon separator rejected');
  assert(parseTimecode('00:01;00:00', fps) === null, 'mixed colon+semicolon rejected');
  assert(parseTimecode('00;01.00:00', fps) === null, 'mixed semicolon+dot rejected');
  assert(parseTimecode('00;00', fps) === null, 'semicolon in short form rejected');

  // Safe integer boundary at 60fps
  // 41699996549 * 216000 = 9007199254584000 (< MAX_SAFE_INTEGER 9007199254740991)
  assert(
    parseTimecode('41699996549:00:00:00', 60) === 41699996549 * 3600 * 60,
    'largest safe output at 60fps → safe integer result',
  );
  // 41699996550 * 216000 = 9007199254800000 (> MAX_SAFE_INTEGER, not representable)
  assert(
    parseTimecode('41699996550:00:00:00', 60) === null,
    'first unsafe output at 60fps → null',
  );

  // Round-trip with formatFrameTimecode semantics:
  // formatFrameTimecode(108000n, {num:30n,den:1n}) → "01:00:00:00"
  // parseTimecode("01:00:00:00", 30) → 108000
  assert(parseTimecode('01:00:00:00', 30) === 108000, 'round-trip: 1 hour at 30fps');

  console.log('parseTimecode.test.ts passed');
}

run();

export {};
