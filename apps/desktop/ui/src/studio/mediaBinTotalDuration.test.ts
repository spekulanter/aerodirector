import { computeTotalDuration } from './mediaBinTotalDuration.ts';

interface Rational32 {
  num: number;
  den: number;
}

interface Resolution {
  width: number;
  height: number;
}

interface MediaDescriptor {
  id: string;
  original_path: string;
  proxy_path: string | null;
  frame_rate: Rational32;
  time_base: Rational32;
  frame_count: number;
  duration: { num: string; den: string };
  resolution: Resolution;
  has_audio: boolean;
  dji_summary: unknown;
  srt_path: string | null;
}

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function makeMedia(frameCount: number, rateNum: number, rateDen: number): MediaDescriptor {
  return {
    id: `media-${Math.random()}`,
    original_path: `/test/clip-${frameCount}.mp4`,
    proxy_path: null,
    frame_rate: { num: rateNum, den: rateDen },
    time_base: { num: '1', den: '1000' },
    frame_count: frameCount,
    duration: { num: '0', den: '1' },
    resolution: { width: 1920, height: 1080 },
    has_audio: true,
    dji_summary: null,
    srt_path: null,
  };
}

// Empty list returns "—"
assert(computeTotalDuration([]) === '—', 'empty list → —');

// Single item at 30fps: 90 frames = 3 seconds = 00:00:03
const single30 = [makeMedia(90, 30, 1)];
assert(computeTotalDuration(single30) === '00:00:03', 'single 30fps item → 00:00:03');

// Multiple items at same rate: 30 + 60 = 90 frames at 30fps = 3s
const multi30 = [makeMedia(30, 30, 1), makeMedia(60, 30, 1)];
assert(computeTotalDuration(multi30) === '00:00:03', 'multiple same-rate items → summed');

// Zero frame count items
const zeroFrames = [makeMedia(0, 30, 1), makeMedia(0, 30, 1)];
assert(computeTotalDuration(zeroFrames) === '00:00:00', 'zero frames → 00:00:00');

// NTSC rate: 30000 frames at 30000/1001 fps
// elapsed = 30000 * 1001 / 30000 = 1001 seconds = 16m 41s
const ntsc = [makeMedia(30000, 30000, 1001)];
assert(computeTotalDuration(ntsc) === '00:16:41', 'NTSC 30000 frames at 30000/1001 → 00:16:41 (exact rational, not 00:16:40)');

// Large frame count: 1 hour at 30fps = 108000 frames
const oneHour = [makeMedia(108000, 30, 1)];
assert(computeTotalDuration(oneHour) === '01:00:00', '1 hour → 01:00:00');

// Negative frame count clamped to 0
const negative = [makeMedia(-10, 30, 1)];
assert(computeTotalDuration(negative) === '00:00:00', 'negative frames → clamped to 0');

// Mixed-rate: 2 clips at different rates with different durations
// Clip A: 90 frames at 30/1 = 3.0 seconds
// Clip B: 48 frames at 24/1 = 2.0 seconds
// Total elapsed = 5.0 seconds
const mixedRate = [makeMedia(90, 30, 1), makeMedia(48, 24, 1)];
assert(computeTotalDuration(mixedRate) === '00:00:05', 'mixed-rate: 3s@30fps + 2s@24fps → 00:00:05');

// Mixed-rate with NTSC: 30000 frames at 30000/1001 (≈1001s) + 90 frames at 30/1 (3s)
// Total = 1001 + 3 = 1004 seconds = 16m 44s
const mixedNtsc = [makeMedia(30000, 30000, 1001), makeMedia(90, 30, 1)];
assert(computeTotalDuration(mixedNtsc) === '00:16:44', 'mixed NTSC+integer: 1001s + 3s → 00:16:44');

console.log('mediaBinTotalDuration: all assertions passed');
