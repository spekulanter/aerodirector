import { formatSeqTime, formatDurationCompact, type Rational } from './time.ts';

// 30000/1001 fps
const fpsNum = 30000;
const fpsDen = 1001;

function assertEqual(actual: string, expected: string) {
  if (actual !== expected) {
    throw new Error(`Expected ${expected} but got ${actual}`);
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

console.log('formatSeqTime tests passed');

// formatDurationCompact tests
const rate30: Rational = { num: 30n, den: 1n };
const rate2997: Rational = { num: 30000n, den: 1001n };

// zero duration
assertEqual(formatDurationCompact(0n, rate30), '0:00');

// seconds under a minute
assertEqual(formatDurationCompact(45n * 30n, rate30), '0:45');

// minutes as M:SS
assertEqual(formatDurationCompact(83n * 30n, rate30), '1:23');

// durations under 10 minutes — no leading zero on minutes
assertEqual(formatDurationCompact(5n * 60n * 30n, rate30), '5:00');

// durations under 1 hour as M:SS
assertEqual(formatDurationCompact(59n * 60n * 30n, rate30), '59:00');

// exactly 1 hour switches to H:MM:SS
assertEqual(formatDurationCompact(3600n * 30n, rate30), '1:00:00');

// multi-hour durations as H:MM:SS
assertEqual(formatDurationCompact(7384n * 30n, rate30), '2:03:04');

// fractional frame rate — 90 seconds at 29.97 fps = 2697.3 frames, rounds to 2697
// 2697 frames / 29.97 fps = 89.99... seconds, integer division = 89 seconds = 1:29
const frames90s = BigInt(Math.round(90 * 29.97));
assertEqual(formatDurationCompact(frames90s, rate2997), '1:29');

// zero frame rate returns 0:00
const zeroRate: Rational = { num: 0n, den: 1n };
assertEqual(formatDurationCompact(100n, zeroRate), '0:00');

console.log('formatDurationCompact tests passed');
console.log('time.test.ts passed');
