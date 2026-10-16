// Focused checks for Source Monitor mark In/Out timecode display.
// Verifies formatFrameTimecode renders HH:MM:SS:FF for all supported rates
// and that the null-rate fallback retains raw frame numbers.
// Self-asserting script, same convention as ./sourceMonitorPreview.test.ts.
// Run: node --experimental-strip-types src/studio/sourceMonitorMarkTimecode.test.ts
import { formatFrameTimecode, parseFrameRate, type Rational } from '../api/time.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function assertEqual(actual: string, expected: string, what: string) {
  if (actual !== expected) {
    throw new Error(`FAILED: ${what} — expected ${expected} but got ${actual}`);
  }
}

// --- Supported rates ---

const RATE_24: Rational = { num: 24n, den: 1n };
const RATE_25: Rational = { num: 25n, den: 1n };
const RATE_30: Rational = { num: 30n, den: 1n };
const RATE_2997: Rational = { num: 30000n, den: 1001n };
const RATE_50: Rational = { num: 50n, den: 1n };
const RATE_5994: Rational = { num: 60000n, den: 1001n };
const RATE_60: Rational = { num: 60n, den: 1n };

// Frame 0 is always 00:00:00:00 regardless of rate.
assertEqual(formatFrameTimecode(0n, RATE_24), '00:00:00:00', '24fps frame 0');
assertEqual(formatFrameTimecode(0n, RATE_2997), '00:00:00:00', '29.97fps frame 0');
assertEqual(formatFrameTimecode(0n, RATE_60), '00:00:00:00', '60fps frame 0');

// 24 fps: 1 second = 24 frames.
assertEqual(formatFrameTimecode(1n, RATE_24), '00:00:00:01', '24fps frame 1');
assertEqual(formatFrameTimecode(23n, RATE_24), '00:00:00:23', '24fps frame 23');
assertEqual(formatFrameTimecode(24n, RATE_24), '00:00:01:00', '24fps frame 24 = 1 second');
assertEqual(formatFrameTimecode(25n, RATE_24), '00:00:01:01', '24fps frame 25');

// 25 fps: 1 second = 25 frames.
assertEqual(formatFrameTimecode(24n, RATE_25), '00:00:00:24', '25fps frame 24');
assertEqual(formatFrameTimecode(25n, RATE_25), '00:00:01:00', '25fps frame 25 = 1 second');

// 30 fps: 1 second = 30 frames.
assertEqual(formatFrameTimecode(29n, RATE_30), '00:00:00:29', '30fps frame 29');
assertEqual(formatFrameTimecode(30n, RATE_30), '00:00:01:00', '30fps frame 30 = 1 second');

// 29.97 fps (30000/1001): nominal fps = ceil(30000/1001) = 30.
assertEqual(formatFrameTimecode(1n, RATE_2997), '00:00:00:01', '29.97fps frame 1');
assertEqual(formatFrameTimecode(29n, RATE_2997), '00:00:00:29', '29.97fps frame 29');
assertEqual(formatFrameTimecode(30n, RATE_2997), '00:00:01:00', '29.97fps frame 30 = 1s (nominal 30fps)');

// 59.94 fps (60000/1001): nominal fps = ceil(60000/1001) = 60.
assertEqual(formatFrameTimecode(59n, RATE_5994), '00:00:00:59', '59.94fps frame 59');
assertEqual(formatFrameTimecode(60n, RATE_5994), '00:00:01:00', '59.94fps frame 60 = 1s (nominal 60fps)');

// 60 fps: 1 second = 60 frames.
assertEqual(formatFrameTimecode(59n, RATE_60), '00:00:00:59', '60fps frame 59');
assertEqual(formatFrameTimecode(60n, RATE_60), '00:00:01:00', '60fps frame 60 = 1 second');

// Minute boundary: 60 seconds at 24fps = 1440 frames.
assertEqual(formatFrameTimecode(1440n, RATE_24), '00:01:00:00', '24fps 1 minute');

// Hour boundary: 3600 seconds at 30fps = 108000 frames.
assertEqual(formatFrameTimecode(108000n, RATE_30), '01:00:00:00', '30fps 1 hour');

// Large frame: 1h 2m 3s 4f at 24fps = (3600*24 + 2*60*24 + 3*24 + 4) = 86400+2880+72+4 = 89356.
assertEqual(formatFrameTimecode(89356n, RATE_24), '01:02:03:04', '24fps 1h2m3s4f');

// --- parseFrameRate integration: rate from MediaDescriptor ---

const parsed2997 = parseFrameRate('30000/1001');
assert(parsed2997 !== null, 'parseFrameRate 30000/1001 succeeds');
assertEqual(formatFrameTimecode(30n, parsed2997!), '00:00:01:00', 'parsed 29.97 rate frame 30');

const parsed24 = parseFrameRate('24/1');
assert(parsed24 !== null, 'parseFrameRate 24/1 succeeds');
assertEqual(formatFrameTimecode(48n, parsed24!), '00:00:02:00', 'parsed 24 rate frame 48');

// --- Null-rate fallback: raw frame number retained ---
// When rate is null, the header must show raw frame numbers, not timecode.
// This simulates the conditional: rate ? formatFrameTimecode(...) : markIn
function formatMarkDisplay(mark: number, rate: Rational | null): string {
  return rate ? formatFrameTimecode(BigInt(mark), rate) : String(mark);
}

assertEqual(formatMarkDisplay(0, null), '0', 'null rate mark 0 shows raw frame');
assertEqual(formatMarkDisplay(42, null), '42', 'null rate mark 42 shows raw frame');
assertEqual(formatMarkDisplay(1079, null), '1079', 'null rate mark 1079 shows raw frame');

// With rate, same marks show timecode.
assertEqual(formatMarkDisplay(0, RATE_24), '00:00:00:00', '24fps mark 0 shows timecode');
assertEqual(formatMarkDisplay(42, RATE_24), '00:00:01:18', '24fps mark 42 shows timecode');
assertEqual(formatMarkDisplay(1079, RATE_2997), '00:00:35:29', '29.97fps mark 1079 shows timecode');

// --- parseFrameRate null case: malformed rate string ---
const parsedEmpty = parseFrameRate('');
assert(parsedEmpty === null, 'parseFrameRate empty returns null');
const parsedGarbage = parseFrameRate('not-a-rate');
assert(parsedGarbage === null, 'parseFrameRate garbage returns null');

console.log('sourceMonitorMarkTimecode.test.ts: all checks passed');
