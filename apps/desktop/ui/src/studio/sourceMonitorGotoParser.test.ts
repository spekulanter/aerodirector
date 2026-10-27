// Focused checks for the Source Monitor Go to field parser: accepts plain
// integer frame numbers and HH:MM:SS:FF timecode at the project frame rate,
// rejects malformed and out-of-range input with inline error strings.
// Self-asserting script, same convention as ./sourceMonitorPreview.test.ts.
// Run: node --experimental-strip-types src/studio/sourceMonitorGotoParser.test.ts
import { parseGotoFrameInput } from './sourceMonitorGotoParser.ts';
import type { Rational } from '../api/time.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const RATE_2997: Rational = { num: 30000n, den: 1001n };
const RATE_24: Rational = { num: 24n, den: 1n };
const RATE_25: Rational = { num: 25n, den: 1n };
const RATE_60: Rational = { num: 60n, den: 1n };

// --- Numeric input passthrough ---
{
  const r = parseGotoFrameInput('0', RATE_2997, 100);
  assert(r.ok && r.frame === 0, 'numeric 0 at 29.97');
}
{
  const r = parseGotoFrameInput('42', RATE_2997, 100);
  assert(r.ok && r.frame === 42, 'numeric 42 at 29.97');
}
{
  const r = parseGotoFrameInput('100', RATE_24, 100);
  assert(r.ok && r.frame === 100, 'numeric at lastFrame boundary');
}

// --- Numeric out-of-range ---
{
  const r = parseGotoFrameInput('101', RATE_24, 100);
  assert(!r.ok && r.error.includes('between 0 and 100'), 'numeric above lastFrame');
}
{
  const r = parseGotoFrameInput('-1', RATE_24, 100);
  assert(!r.ok && r.error.includes('between 0 and 100'), 'numeric negative');
}

// --- Timecode parsing at 29.97 (fps=30) ---
{
  const r = parseGotoFrameInput('00:00:01:00', RATE_2997, 9999);
  assert(r.ok && r.frame === 30, '00:00:01:00 at 29.97 = frame 30');
}
{
  const r = parseGotoFrameInput('00:01:00:00', RATE_2997, 99999);
  assert(r.ok && r.frame === 1800, '00:01:00:00 at 29.97 = frame 1800');
}
{
  const r = parseGotoFrameInput('01:00:00:00', RATE_2997, 999999);
  assert(r.ok && r.frame === 108000, '01:00:00:00 at 29.97 = frame 108000');
}
{
  const r = parseGotoFrameInput('00:00:00:15', RATE_2997, 9999);
  assert(r.ok && r.frame === 15, '00:00:00:15 at 29.97 = frame 15');
}

// --- Timecode parsing at 24fps ---
{
  const r = parseGotoFrameInput('00:00:01:00', RATE_24, 9999);
  assert(r.ok && r.frame === 24, '00:00:01:00 at 24 = frame 24');
}
{
  const r = parseGotoFrameInput('00:00:00:23', RATE_24, 9999);
  assert(r.ok && r.frame === 23, '00:00:00:23 at 24 = frame 23');
}

// --- Timecode parsing at 25fps ---
{
  const r = parseGotoFrameInput('00:00:01:00', RATE_25, 9999);
  assert(r.ok && r.frame === 25, '00:00:01:00 at 25 = frame 25');
}

// --- Timecode parsing at 60fps ---
{
  const r = parseGotoFrameInput('00:00:01:00', RATE_60, 9999);
  assert(r.ok && r.frame === 60, '00:00:01:00 at 60 = frame 60');
}

// --- Timecode component out-of-range ---
{
  const r = parseGotoFrameInput('00:00:00:30', RATE_2997, 9999);
  assert(!r.ok && r.error.includes('Timecode exceeds'), 'frames=30 at 29.97 (fps=30) rejected');
}
{
  const r = parseGotoFrameInput('00:00:00:24', RATE_24, 9999);
  assert(!r.ok && r.error.includes('Timecode exceeds'), 'frames=24 at 24 rejected');
}
{
  const r = parseGotoFrameInput('00:60:00:00', RATE_24, 999999);
  assert(!r.ok && r.error.includes('Timecode exceeds'), 'minutes=60 rejected');
}
{
  const r = parseGotoFrameInput('00:00:60:00', RATE_24, 999999);
  assert(!r.ok && r.error.includes('Timecode exceeds'), 'seconds=60 rejected');
}

// --- Timecode exceeds clip duration ---
{
  const r = parseGotoFrameInput('00:01:00:00', RATE_24, 100);
  assert(!r.ok && r.error.includes('Timecode exceeds'), 'timecode beyond lastFrame=100');
}

// --- Malformed input ---
{
  const r = parseGotoFrameInput('abc', RATE_24, 100);
  assert(!r.ok && r.error.includes('HH:MM:SS:FF'), 'non-numeric non-timecode rejected');
}
{
  const r = parseGotoFrameInput('00:00:00', RATE_24, 100);
  assert(!r.ok && r.error.includes('HH:MM:SS:FF'), 'three-part timecode rejected');
}
{
  const r = parseGotoFrameInput('', RATE_24, 100);
  assert(!r.ok && r.error.includes('HH:MM:SS:FF'), 'empty string rejected');
}
{
  const r = parseGotoFrameInput('  ', RATE_24, 100);
  assert(!r.ok && r.error.includes('HH:MM:SS:FF'), 'whitespace-only rejected');
}

// --- Whitespace trimming ---
{
  const r = parseGotoFrameInput('  42  ', RATE_24, 100);
  assert(r.ok && r.frame === 42, 'numeric with surrounding whitespace trimmed');
}
{
  const r = parseGotoFrameInput('  00:00:01:00  ', RATE_24, 9999);
  assert(r.ok && r.frame === 24, 'timecode with surrounding whitespace trimmed');
}

console.log('sourceMonitorGotoParser: all assertions passed');
