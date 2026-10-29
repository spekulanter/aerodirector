import { formatSeqTime, computeFitZoom, formatFileSize } from './time.ts';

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

// formatFileSize — zero bytes
assertEqual(formatFileSize(0), '0 B');

// formatFileSize — bytes
assertEqual(formatFileSize(500), '500 B');

// formatFileSize — kilobytes
assertEqual(formatFileSize(1024), '1 KB');
assertEqual(formatFileSize(1536), '1.5 KB');
assertEqual(formatFileSize(320 * 1024), '320 KB');

// formatFileSize — megabytes
assertEqual(formatFileSize(1024 * 1024), '1 MB');
assertEqual(formatFileSize(1.5 * 1024 * 1024), '1.5 MB');
assertEqual(formatFileSize(10 * 1024 * 1024), '10 MB');

// formatFileSize — gigabytes
assertEqual(formatFileSize(1024 * 1024 * 1024), '1 GB');
assertEqual(formatFileSize(2.5 * 1024 * 1024 * 1024), '2.5 GB');

// formatFileSize — negative values treated as 0
assertEqual(formatFileSize(-100), '0 B');

// formatFileSize — non-finite values
assertEqual(formatFileSize(NaN), '0 B');
assertEqual(formatFileSize(Infinity), '0 B');

// formatFileSize — boundary: 1023.99 bytes should promote to 1 KB, not display 1024 B
assertEqual(formatFileSize(1023.99), '1 KB');

// formatFileSize — boundary: exactly 1024 bytes
assertEqual(formatFileSize(1024), '1 KB');

// formatFileSize — boundary: just below 10 KB (10239 bytes rounds to 10 KB)
assertEqual(formatFileSize(10239), '10 KB');

// formatFileSize — boundary: 10239.9 bytes should promote correctly
assertEqual(formatFileSize(10239.9), '10 KB');

// formatFileSize — boundary: just below 1 MB (1048575 bytes) rounds to 1024 KB then promotes to 1 MB
assertEqual(formatFileSize(1048575), '1 MB');

// formatFileSize — boundary: exactly 1 MB
assertEqual(formatFileSize(1048576), '1 MB');

// formatFileSize — beyond TB: petabytes
assertEqual(formatFileSize(1024 * 1024 * 1024 * 1024 * 1024), '1 PB');
assertEqual(formatFileSize(2.5 * 1024 * 1024 * 1024 * 1024 * 1024), '2.5 PB');

// formatFileSize — extreme finite values (exabytes)
assertEqual(formatFileSize(1024 * 1024 * 1024 * 1024 * 1024 * 1024), '1 EB');

// formatFileSize — extreme finite values (zettabytes)
assertEqual(formatFileSize(1024 * 1024 * 1024 * 1024 * 1024 * 1024 * 1024), '1 ZB');

// formatFileSize — extreme finite values (yottabytes)
assertEqual(formatFileSize(1024 * 1024 * 1024 * 1024 * 1024 * 1024 * 1024 * 1024), '1 YB');

// formatFileSize — beyond YB should cap at YB without undefined
assertEqual(formatFileSize(1024 * 1024 * 1024 * 1024 * 1024 * 1024 * 1024 * 1024 * 1024), '1024 YB');

// formatFileSize — Number.MAX_SAFE_INTEGER (about 8 PB)
assertEqual(formatFileSize(Number.MAX_SAFE_INTEGER), '8 PB');

console.log('time.test.ts passed');
