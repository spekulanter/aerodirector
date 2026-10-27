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

  // Semicolon separator (SMPTE drop-frame notation) — explicitly rejected
  assert(parseTimecode('00;01;00;00', fps) === null, 'semicolon separator rejected');

  // Dot separator
  assert(parseTimecode('00.01.00.00', fps) === 1800, 'dot separator accepted');

  // Mixed separators with semicolon — rejected
  assert(parseTimecode('00:01;00.00', fps) === null, 'mixed with semicolon rejected');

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

  // Invalid fps
  assert(parseTimecode('00:00:01:00', 0) === null, 'fps=0 → null');
  assert(parseTimecode('00:00:01:00', -1) === null, 'negative fps → null');
  assert(parseTimecode('00:00:01:00', NaN) === null, 'NaN fps → null');

  // Round-trip with formatFrameTimecode semantics:
  // formatFrameTimecode(108000n, {num:30n,den:1n}) → "01:00:00:00"
  // parseTimecode("01:00:00:00", 30) → 108000
  assert(parseTimecode('01:00:00:00', 30) === 108000, 'round-trip: 1 hour at 30fps');

  // Fractional frame rates — nominal integer bounds (Codex review fix)
  assert(parseTimecode('00:00:01:00', 29.97) === 30, '29.97 fps → nominal 30 for 1 second');
  assert(parseTimecode('00:00:01:00', 59.94) === 60, '59.94 fps → nominal 60 for 1 second');
  assert(parseTimecode('00:00:00:29', 29.97) === 29, '29 frames valid at 29.97 fps (nominal 30)');
  assert(parseTimecode('00:00:00:59', 59.94) === 59, '59 frames valid at 59.94 fps (nominal 60)');
  assert(parseTimecode('00:00:00:30', 29.97) === null, '30 frames invalid at 29.97 fps (nominal 30)');
  assert(parseTimecode('00:00:00:60', 59.94) === null, '60 frames invalid at 59.94 fps (nominal 60)');
  assert(parseTimecode('01:00:00:00', 29.97) === 108000, '1 hour at 29.97 fps → 108000 nominal frames');

  // Drop-frame label validation — semicolon rejected in all positions (Codex review fix)
  assert(parseTimecode('00;00;00;00', 29.97) === null, 'all semicolons rejected at 29.97');
  assert(parseTimecode('00:00;00:00', 30) === null, 'mixed colon/semicolon rejected');
  assert(parseTimecode(';00:00:00', 30) === null, 'leading semicolon rejected');
  assert(parseTimecode('00:00:00;', 30) === null, 'trailing semicolon rejected');

  // Three-part form HH:MM:SS — already covered but verify at fractional rates
  assert(parseTimecode('01:30:45', 29.97) === 5445 * 30, 'HH:MM:SS at 29.97 fps uses nominal 30');
  assert(parseTimecode('00:01:30', 59.94) === 90 * 60, 'MM:SS at 59.94 fps uses nominal 60');

  // Safe integer bounds — reject overflow (Codex review fix)
  const MAX_SAFE = Number.MAX_SAFE_INTEGER;
  // 100 billion hours at 60fps exceeds MAX_SAFE_INTEGER
  assert(parseTimecode('100000000000:00:00:00', 60) === null, 'extreme hours at 60fps overflows → null');
  // Verify a value just under MAX_SAFE_INTEGER works
  // MAX_SAFE_INTEGER = 9007199254740991
  // At 60fps, that's ~150119987579016 seconds ≈ 41700000 hours
  // Use a smaller value that's safe: 1000000 hours at 60fps = 216000000000 (safe)
  assert(parseTimecode('1000000:00:00:00', 60) === 216000000000, 'large but safe value accepted');
  // Verify large hour value at 1fps that's safe: 2000000000000 hours = 7200000000000000 seconds (safe)
  assert(parseTimecode('2000000000000:00:00', 1) === 7200000000000000, 'large hour value at 1fps accepted');
  // Verify overflow: 3000000000000 hours at 1fps = 10800000000000000 (exceeds MAX_SAFE_INTEGER)
  assert(parseTimecode('3000000000000:00:00', 1) === null, 'extreme hour value at 1fps overflows → null');

  console.log('parseTimecode.test.ts passed (43/43)');
}

run();
