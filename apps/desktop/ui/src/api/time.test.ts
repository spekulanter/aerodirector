import { formatSeqTime, formatDuration, computeFitZoom } from './time.ts';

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

// formatDuration — zero and negative input
assertEqual(formatDuration(0, fpsNum, fpsDen), '0 sec');
assertEqual(formatDuration(-100, fpsNum, fpsDen), '0 sec');

// formatDuration — seconds only (45 sec at 30000/1001 fps)
// 45 seconds = 45 * 30 frames = 1350 frames = 1350 * 23543520 flicks = 31783752000
assertEqual(formatDuration(31783752000, fpsNum, fpsDen), '45 sec');

// formatDuration — minutes and seconds (2 min 30 sec)
// 150 seconds = 150 * 30 = 4500 frames = 4500 * 23543520 = 105945840000
assertEqual(formatDuration(105945840000, fpsNum, fpsDen), '2 min 30 sec');

// formatDuration — hours, minutes, seconds (1 hr 10 min)
// 4200 seconds = 4200 * 30 = 126000 frames = 126000 * 23543520 = 2966483520000
assertEqual(formatDuration(2966483520000, fpsNum, fpsDen), '1 hr 10 min');

// formatDuration — exact hours (omit minutes and seconds)
// 3600 seconds = 108000 frames = 2542700160000 flicks
assertEqual(formatDuration(2542700160000, fpsNum, fpsDen), '1 hr');

// formatDuration — exact minutes (omit seconds)
// 120 seconds = 3600 frames = 84756672000 flicks
assertEqual(formatDuration(84756672000, fpsNum, fpsDen), '2 min');

console.log('time.test.ts passed');
