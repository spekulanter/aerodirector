import { formatSeqTime, computeFitZoom, formatDurationCompact, type Rational } from './time.ts';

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

// formatDurationCompact — zero duration
const rate30: Rational = { num: 30n, den: 1n };
const rate2997: Rational = { num: 30000n, den: 1001n };
assertEqual(formatDurationCompact(0n, rate30), '0:00');

// formatDurationCompact — seconds under a minute
assertEqual(formatDurationCompact(45n * 30n, rate30), '0:45');

// formatDurationCompact — minutes as M:SS
assertEqual(formatDurationCompact(83n * 30n, rate30), '1:23');

// formatDurationCompact — under 10 minutes, no leading zero
assertEqual(formatDurationCompact(5n * 60n * 30n, rate30), '5:00');

// formatDurationCompact — under 1 hour as M:SS
assertEqual(formatDurationCompact(59n * 60n * 30n, rate30), '59:00');

// formatDurationCompact — exactly 1 hour switches to H:MM:SS
assertEqual(formatDurationCompact(3600n * 30n, rate30), '1:00:00');

// formatDurationCompact — multi-hour as H:MM:SS
assertEqual(formatDurationCompact(7384n * 30n, rate30), '2:03:04');

// formatDurationCompact — fractional frame rate (29.97 fps)
const frames90s = BigInt(Math.round(90 * 29.97));
assertEqual(formatDurationCompact(frames90s, rate2997), '1:29');

// formatDurationCompact — fractional rate, one frame past 1-hour boundary
// 107893 frames at 30000/1001 fps = 107893*1001/30000 = 3600.001s → floor = 3600s → 1:00:00
assertEqual(formatDurationCompact(107893n, rate2997), '1:00:00');

// formatDurationCompact — fractional rate, exactly 1 hour
// 107892 frames at 30000/1001 fps = 107892*1001/30000 = 3599.966s → floor = 3599s → 59:59
assertEqual(formatDurationCompact(107892n, rate2997), '59:59');

// formatDurationCompact — fractional-second rounding (floor)
// 871 frames at 30000/1001 fps = 871*1001/30000 = 29.033s → floor = 29s → 0:29
assertEqual(formatDurationCompact(871n, rate2997), '0:29');

// formatDurationCompact — zero frame rate returns 0:00
const zeroRate: Rational = { num: 0n, den: 1n };
assertEqual(formatDurationCompact(100n, zeroRate), '0:00');

console.log('time.test.ts passed');
