import { formatSeqTime, computeFitZoom, computeZoomStep, ZOOM_STEP, MIN_ZOOM, MAX_ZOOM } from './time.ts';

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

// computeZoomStep — zoom in from 1.0
assertClose(computeZoomStep(1.0, 'in'), 1.25);

// computeZoomStep — zoom out from 1.0
assertClose(computeZoomStep(1.0, 'out'), 0.8);

// computeZoomStep — zoom in clamps to MAX_ZOOM
assertClose(computeZoomStep(9.0, 'in'), MAX_ZOOM);

// computeZoomStep — zoom out clamps to MIN_ZOOM
assertClose(computeZoomStep(0.12, 'out'), MIN_ZOOM);

// computeZoomStep — multiple zoom in steps
let zoom = 1.0;
zoom = computeZoomStep(zoom, 'in'); // 1.25
assertClose(zoom, 1.25);
zoom = computeZoomStep(zoom, 'in'); // 1.5625
assertClose(zoom, 1.5625);

// computeZoomStep — zoom in then out returns to original (within epsilon)
zoom = 1.0;
zoom = computeZoomStep(zoom, 'in'); // 1.25
zoom = computeZoomStep(zoom, 'out'); // 1.0
assertClose(zoom, 1.0);

// ZOOM_STEP constant is 1.25
assertClose(ZOOM_STEP, 1.25);

// MIN_ZOOM and MAX_ZOOM bounds
assertClose(MIN_ZOOM, 0.1);
assertClose(MAX_ZOOM, 10.0);

console.log('time.test.ts passed');
