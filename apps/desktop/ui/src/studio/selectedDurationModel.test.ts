export {};
import { describe, it, expect } from 'vitest';
import { computeSelectedDurationFlicks, formatDurationFromFlicks } from './selectedDurationModel';
import type { MediaDescriptor } from '../bindings';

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

const FLICKS = 705600000n;

describe('computeSelectedDurationFlicks', () => {
  it('returns 0 when no items selected', () => {
    expect(computeSelectedDurationFlicks(new Set(), [makeMedia('m1', 100)])).toBe(0n);
  });

  it('returns 0 when selected id does not match any media', () => {
    expect(computeSelectedDurationFlicks(new Set(['unknown']), [makeMedia('m1', 100)])).toBe(0n);
  });

  it('computes duration for single clip at 30fps', () => {
    // 90 frames at 30fps = 3 seconds
    expect(computeSelectedDurationFlicks(new Set(['m1']), [makeMedia('m1', 90, 30, 1)])).toBe(3n * FLICKS);
  });

  it('sums durations for multiple selected clips', () => {
    const media = [
      makeMedia('m1', 30, 30, 1),
      makeMedia('m2', 60, 30, 1),
      makeMedia('m3', 90, 30, 1),
    ];
    // m1 (1s) + m3 (3s) = 4s
    expect(computeSelectedDurationFlicks(new Set(['m1', 'm3']), media)).toBe(4n * FLICKS);
  });

  it('handles rational frame rates (30000/1001 NTSC)', () => {
    const media = [makeMedia('m1', 3001, 30000, 1001)];
    const result = computeSelectedDurationFlicks(new Set(['m1']), media);
    // 3001 frames at 30000/1001 fps = 3001*1001/30000 seconds
    const expected = (3001n * 1001n * FLICKS) / 30000n;
    expect(result).toBe(expected);
  });

  it('handles mixed frame rates correctly', () => {
    const media = [
      makeMedia('m1', 30, 30, 1),
      makeMedia('m2', 24, 24, 1),
      makeMedia('m3', 60, 60, 1),
    ];
    // Each is 1 second, total = 3 seconds
    expect(computeSelectedDurationFlicks(new Set(['m1', 'm2', 'm3']), media)).toBe(3n * FLICKS);
  });

  it('ignores unselected media', () => {
    const media = [
      makeMedia('m1', 30, 30, 1),
      makeMedia('m2', 60, 30, 1),
      makeMedia('m3', 90, 30, 1),
    ];
    // Only m2: 60 frames at 30fps = 2 seconds
    expect(computeSelectedDurationFlicks(new Set(['m2']), media)).toBe(2n * FLICKS);
  });

  it('preserves exact rational sum when per-clip flicks are fractional (truncation would lose a second)', () => {
    // Rate 17/1 fps: FLICKS_PER_SECOND / 17 = 41505882.352... (non-integer per-frame flicks).
    // 8 frames at 17fps = 8/17 s, 9 frames at 17fps = 9/17 s.
    // Exact sum: 17/17 = 1 second = 705600000 flicks.
    // Naive per-clip truncation: floor(8*FLICKS/17) + floor(9*FLICKS/17)
    //   = 332047058 + 373552941 = 705599999 → displays as 0:00 (off by one second).
    const media = [
      makeMedia('m1', 8, 17, 1),
      makeMedia('m2', 9, 17, 1),
    ];
    const result = computeSelectedDurationFlicks(new Set(['m1', 'm2']), media);
    expect(result).toBe(FLICKS); // exactly 1 second, not 705599999
  });
});

describe('formatDurationFromFlicks', () => {
  it('formats zero as 0:00', () => {
    expect(formatDurationFromFlicks(0n)).toBe('0:00');
  });

  it('formats negative flicks as 0:00', () => {
    expect(formatDurationFromFlicks(-100n)).toBe('0:00');
  });

  it('formats seconds only', () => {
    expect(formatDurationFromFlicks(45n * FLICKS)).toBe('0:45');
  });

  it('formats minutes and seconds', () => {
    expect(formatDurationFromFlicks((2n * 60n + 30n) * FLICKS)).toBe('2:30');
  });

  it('pads seconds with leading zero', () => {
    expect(formatDurationFromFlicks((5n * 60n + 5n) * FLICKS)).toBe('5:05');
  });

  it('formats hours, minutes, seconds', () => {
    expect(formatDurationFromFlicks((1n * 3600n + 23n * 60n + 45n) * FLICKS)).toBe('1:23:45');
  });

  it('pads minutes and seconds in hour format', () => {
    expect(formatDurationFromFlicks((2n * 3600n + 5n * 60n + 9n) * FLICKS)).toBe('2:05:09');
  });
});
