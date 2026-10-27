import { formatSeqTime, formatDurationWithRate, computeFitZoom } from './time.ts';

// 30000/1001 fps
const fpsNum = 30000;
const fpsDen = 1001;

function assertEqual(actual: string, expected: string) {
  if (actual !== expected) {
    throw new Error(`Expected ${expected} but got ${actual}`);
  }
}

function assertClose(actual: number | null, expected: number, epsilon = 1e-9) {
  if (actual === null) throw new Error(`Expected ${expected} but got null`);
  if (Math.abs(actual - expected) > epsilon) {
    throw new Error(`Expected ${expected} but got ${actual}`);
  }
}

function assertNull(actual: number | null) {
  if (actual !== null) {
    throw new Error(`Expected null but got ${actual}`);
  }
}

// 0 frames
assertEqual(formatSeqTime(0, fpsNum, fpsDen), '00:00:00:00');

// 1 frame = 705600000 * 1001 / 30000 = 23543520 flicks
assertEqual(formatSeqTime(23543520, fpsNum, fpsDen), '00:00:00:01');

// 1 hour at 30000/1001 fps.
// nominal timecode base = ceil(30000/1001) = 30.
// 1 hour = 3600 seconds. 3600 * 30 = 108000 frames.
// flicks = 108000 * 705600000 * 1001 / 30000 = 108000 * 23543520 = 2542700160000
assertEqual(formatSeqTime(2542700160000, fpsNum, fpsDen), '01:00:00:00');

// computeFitZoom — empty clips
assertNull(computeFitZoom([], 800));

// computeFitZoom — zero container width
assertNull(computeFitZoom([{ sequence_start: 0, duration: 1000 }], 0));

// computeFitZoom — negative container width
assertNull(computeFitZoom([{ sequence_start: 0, duration: 1000 }], -100));

// computeFitZoom — single clip, span = duration
// 1 clip: start=0, duration=1000 → span=1000, available=800, zoom=800/1000=0.8
assertClose(computeFitZoom([{ sequence_start: 0, duration: 1000 }], 800), 0.8);

// computeFitZoom — two contiguous clips
// clip1: start=0, dur=500 → end=500
// clip2: start=500, dur=500 → end=1000
// span = 1000 - 0 = 1000, available = 1000, zoom = 1.0
assertClose(
  computeFitZoom(
    [
      { sequence_start: 0, duration: 500 },
      { sequence_start: 500, duration: 500 },
    ],
    1000,
  ),
  1.0,
);

// computeFitZoom — clips with gap
// clip1: start=0, dur=200 → end=200
// clip2: start=800, dur=200 → end=1000
// span = 1000 - 0 = 1000, available = 500, zoom = 0.5
assertClose(
  computeFitZoom(
    [
      { sequence_start: 0, duration: 200 },
      { sequence_start: 800, duration: 200 },
    ],
    500,
  ),
  0.5,
);

// computeFitZoom — with padding
// span=1000, container=1000, padding=100 → available=1000-200=800, zoom=0.8
assertClose(
  computeFitZoom([{ sequence_start: 0, duration: 1000 }], 1000, 100),
  0.8,
);

// computeFitZoom — padding eats all space
assertNull(computeFitZoom([{ sequence_start: 0, duration: 1000 }], 200, 100));

// computeFitZoom — zero-duration clip
assertNull(computeFitZoom([{ sequence_start: 0, duration: 0 }], 800));

// computeFitZoom — clips not starting at zero
// clip1: start=1000, dur=500 → end=1500
// span = 1500 - 1000 = 500, available = 1000, zoom = 2.0
assertClose(
  computeFitZoom([{ sequence_start: 1000, duration: 500 }], 1000),
  2.0,
);

// formatDurationWithRate — zero and negative input
assertEqual(formatDurationWithRate(0, fpsNum, fpsDen), '0 sec');
assertEqual(formatDurationWithRate(-100, fpsNum, fpsDen), '0 sec');

// formatDurationWithRate — seconds only (45 sec at 30000/1001 fps)
// Exact rational: frames = floor(flicks * 30000 / (705600000 * 1001))
// For 45 sec: min frames where floor(frames * 1001 / 30000) = 45 → frames = 1349
// flicks = 1349 * 23543520 = 31760208480
assertEqual(formatDurationWithRate(31760208480, fpsNum, fpsDen), '45 sec');

// formatDurationWithRate — minutes and seconds (2 min 30 sec = 150 sec)
// frames = 4496, flicks = 4496 * 23543520 = 105851665920
assertEqual(formatDurationWithRate(105851665920, fpsNum, fpsDen), '2 min 30 sec');

// formatDurationWithRate — hours and minutes (1 hr 10 min = 4200 sec)
// frames = 125875, flicks = 125875 * 23543520 = 2963540580000
assertEqual(formatDurationWithRate(2963540580000, fpsNum, fpsDen), '1 hr 10 min');

// formatDurationWithRate — exact hours (1 hr = 3600 sec)
// frames = 107893, flicks = 107893 * 23543520 = 2540181003360
assertEqual(formatDurationWithRate(2540181003360, fpsNum, fpsDen), '1 hr');

// formatDurationWithRate — exact minutes (2 min = 120 sec)
// frames = 3597, flicks = 3597 * 23543520 = 84686041440
assertEqual(formatDurationWithRate(84686041440, fpsNum, fpsDen), '2 min');

// formatDurationWithRate — boundary: 1 frame at 30000/1001 is sub-second (0 sec)
// 1 frame = 23543520 flicks, floor(1 * 1001 / 30000) = 0
assertEqual(formatDurationWithRate(23543520, fpsNum, fpsDen), '0 sec');

// formatDurationWithRate — fractional rate 24000/1001 (23.976 fps)
// 45 sec at 24000/1001: frames = 1079, flicks = 1079 * 29429400 = 31754322600
assertEqual(formatDurationWithRate(31754322600, 24000, 1001), '45 sec');

// formatDurationWithRate — 1-hour boundary at 24000/1001
// 3600 sec: frames = 86314, flicks = 86314 * 29429400 = 2540169231600
assertEqual(formatDurationWithRate(2540169231600, 24000, 1001), '1 hr');

// formatDurationWithRate — integer rate 24/1
// 25 sec at 24 fps: frames = 600, flicks = 600 * (705600000/24) = 600 * 29400000 = 17640000000
assertEqual(formatDurationWithRate(17640000000, 24, 1), '25 sec');

// formatDurationWithRate — validation: zero fps
let threw = false;
try { formatDurationWithRate(1000, 0, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for fpsNum=0');

// formatDurationWithRate — validation: negative fps
threw = false;
try { formatDurationWithRate(1000, -30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for negative fpsNum');

// formatDurationWithRate — validation: zero denominator
threw = false;
try { formatDurationWithRate(1000, 30, 0); } catch { threw = true; }
if (!threw) throw new Error('expected throw for fpsDen=0');

// formatDurationWithRate — validation: non-integer flicks
threw = false;
try { formatDurationWithRate(1.5, 30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for non-integer flicks');

// formatDurationWithRate — validation: NaN
threw = false;
try { formatDurationWithRate(NaN, 30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for NaN flicks');

// formatDurationWithRate — validation: unsafe integer (beyond MAX_SAFE_INTEGER)
threw = false;
try { formatDurationWithRate(Number.MAX_SAFE_INTEGER + 1, 30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for unsafe integer flicks (MAX_SAFE_INTEGER + 1)');

// formatDurationWithRate — validation: negative unsafe integer
threw = false;
try { formatDurationWithRate(-Number.MAX_SAFE_INTEGER - 1, 30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for negative unsafe integer flicks');

// formatDurationWithRate — huge duration (10^15 flicks, within safe integer range)
// 10^15 flicks at 30 fps: frames = floor(10^15 * 30 / (705600000 * 1)) = 42517006
// seconds = floor(42517006 * 1 / 30) = 1417233 sec = 393 hr 40 min 33 sec
assertEqual(formatDurationWithRate(1000000000000000, 30, 1), '393 hr 40 min 33 sec');

// formatDurationWithRate — zero flicks with invalid fpsNum=0 (should throw, not return "0 sec")
threw = false;
try { formatDurationWithRate(0, 0, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for zero flicks with invalid fpsNum=0');

// formatDurationWithRate — negative flicks with invalid fpsDen=0 (should throw, not return "0 sec")
threw = false;
try { formatDurationWithRate(-100, 30, 0); } catch { threw = true; }
if (!threw) throw new Error('expected throw for negative flicks with invalid fpsDen=0');

// formatDurationWithRate — negative infinity flicks (should throw, not return "0 sec")
threw = false;
try { formatDurationWithRate(-Infinity, 30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for -Infinity flicks');

// formatDurationWithRate — positive infinity flicks (should throw)
threw = false;
try { formatDurationWithRate(Infinity, 30, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for Infinity flicks');

// formatDurationWithRate — zero flicks with Infinity fpsNum (should throw)
threw = false;
try { formatDurationWithRate(0, Infinity, 1); } catch { threw = true; }
if (!threw) throw new Error('expected throw for zero flicks with Infinity fpsNum');

console.log('time.test.ts passed');
