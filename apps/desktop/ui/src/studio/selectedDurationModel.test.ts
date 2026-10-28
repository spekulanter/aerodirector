import { computeSelectedDurationFlicks, formatDurationFromFlicks } from './selectedDurationModel.ts';
import type { MediaDescriptor } from '../bindings.ts';

const makeMedia = (id: string, frameCount: number, fpsNum = 30, fpsDen = 1): MediaDescriptor => ({
  id,
  original_path: `/path/${id}.mp4`,
  frame_count: frameCount,
  frame_rate: { num: fpsNum, den: fpsDen },
  time_base: { num: fpsNum, den: fpsDen },
  duration: { ticks: String(frameCount), time_base: { num: fpsNum, den: fpsDen } },
  resolution: { width: 1920, height: 1080 },
  has_audio: true,
  proxy_path: null,
  dji_summary: null,
  srt_path: null,
});

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ ${message}`);
    failed++;
  }
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  const pass = actual === expected;
  if (pass) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ ${message}`);
    console.error(`    Expected: ${expected}`);
    console.error(`    Actual: ${actual}`);
    failed++;
  }
}

console.log('computeSelectedDurationFlicks');

assertEqual(
  computeSelectedDurationFlicks(new Set(), [makeMedia('m1', 100)]),
  0n,
  'returns 0 when no items selected'
);

assertEqual(
  computeSelectedDurationFlicks(new Set(['unknown']), [makeMedia('m1', 100)]),
  0n,
  'returns 0 when selected id does not match any media'
);

assertEqual(
  computeSelectedDurationFlicks(new Set(['m1']), [makeMedia('m1', 90, 30, 1)]),
  3n * 705600000n,
  'computes duration for single clip at 30fps (90 frames = 3 seconds)'
);

{
  const media = [
    makeMedia('m1', 30, 30, 1),
    makeMedia('m2', 60, 30, 1),
    makeMedia('m3', 90, 30, 1),
  ];
  const result = computeSelectedDurationFlicks(new Set(['m1', 'm3']), media);
  assertEqual(result, 4n * 705600000n, 'sums durations for multiple selected clips (1+3=4 seconds)');
}

{
  const media = [makeMedia('m1', 3001, 30000, 1001)];
  const result = computeSelectedDurationFlicks(new Set(['m1']), media);
  const expected = (3001n * 1001n * 705600000n) / 30000n;
  assertEqual(result, expected, 'handles rational frame rates (30000/1001 NTSC)');
}

{
  const media = [
    makeMedia('m1', 30, 30, 1),
    makeMedia('m2', 24, 24, 1),
    makeMedia('m3', 60, 60, 1),
  ];
  const result = computeSelectedDurationFlicks(new Set(['m1', 'm2', 'm3']), media);
  assertEqual(result, 3n * 705600000n, 'handles mixed frame rates correctly (all 1 second each)');
}

{
  const media = [
    makeMedia('m1', 30, 30, 1),
    makeMedia('m2', 60, 30, 1),
    makeMedia('m3', 90, 30, 1),
  ];
  const result = computeSelectedDurationFlicks(new Set(['m2']), media);
  assertEqual(result, 2n * 705600000n, 'ignores unselected media');
}

console.log('\nformatDurationFromFlicks');

assertEqual(formatDurationFromFlicks(0n), '0:00', 'formats zero as 0:00');
assertEqual(formatDurationFromFlicks(-100n), '0:00', 'formats negative flicks as 0:00');

{
  const flicks = 45n * 705600000n;
  assertEqual(formatDurationFromFlicks(flicks), '0:45', 'formats seconds only (45 seconds)');
}

{
  const flicks = (2n * 60n + 30n) * 705600000n;
  assertEqual(formatDurationFromFlicks(flicks), '2:30', 'formats minutes and seconds (2:30)');
}

{
  const flicks = (5n * 60n + 5n) * 705600000n;
  assertEqual(formatDurationFromFlicks(flicks), '5:05', 'pads seconds with leading zero (5:05)');
}

{
  const flicks = (1n * 3600n + 23n * 60n + 45n) * 705600000n;
  assertEqual(formatDurationFromFlicks(flicks), '1:23:45', 'formats hours, minutes, seconds (1:23:45)');
}

{
  const flicks = (2n * 3600n + 5n * 60n + 9n) * 705600000n;
  assertEqual(formatDurationFromFlicks(flicks), '2:05:09', 'pads minutes and seconds in hour format (2:05:09)');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
