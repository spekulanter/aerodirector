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

// Single item at 30fps: 90 frames = 3 seconds = 00:00:03:00
const single30 = [makeMedia(90, 30, 1)];
assert(computeTotalDuration(single30) === '00:00:03:00', 'single 30fps item → 00:00:03:00');

// Multiple items at same rate: 30 + 60 = 90 frames at 30fps = 00:00:03:00
const multi30 = [makeMedia(30, 30, 1), makeMedia(60, 30, 1)];
assert(computeTotalDuration(multi30) === '00:00:03:00', 'multiple same-rate items → summed');

// Mixed rates: dominant rate wins (2 items at 24fps, 1 at 30fps)
const mixed = [makeMedia(24, 24, 1), makeMedia(48, 24, 1), makeMedia(30, 30, 1)];
// Total frames = 24 + 48 + 30 = 102, dominant = 24fps
// 102 frames at 24fps = 4 seconds + 6 frames = 00:00:04:06
assert(computeTotalDuration(mixed) === '00:00:04:06', 'mixed rates → dominant rate formatting');

// Zero frame count items
const zeroFrames = [makeMedia(0, 30, 1), makeMedia(0, 30, 1)];
assert(computeTotalDuration(zeroFrames) === '00:00:00:00', 'zero frames → 00:00:00:00');

// NTSC rate: 30000/1001 fps
const ntsc = [makeMedia(30000, 30000, 1001)];
// 30000 frames at 29.97fps (30000/1001) = ~1001 seconds
// fps = ceil(30000/1001) = 30
// totalSeconds = 30000 / 30 = 1000
// h=0, m=16, s=40, ff=0
assert(computeTotalDuration(ntsc) === '00:16:40:00', 'NTSC rate → correct timecode');

// Large frame count: 1 hour at 30fps = 108000 frames
const oneHour = [makeMedia(108000, 30, 1)];
assert(computeTotalDuration(oneHour) === '01:00:00:00', '1 hour → 01:00:00:00');

// Negative frame count clamped to 0
const negative = [makeMedia(-10, 30, 1)];
assert(computeTotalDuration(negative) === '00:00:00:00', 'negative frames → clamped to 0');

console.log('mediaBinTotalDuration: all assertions passed');
