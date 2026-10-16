import { timeToFrame, frameToTime, frameTimecode, clampFrame } from './previewTransport.ts';
import { parseFrameRate } from '../api/time.ts';
import type { Rational } from '../api/time.ts';

function assert(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL: ${label}`);
}

function assertEqual(actual: unknown, expected: unknown, label: string) {
  const a = String(actual);
  const e = String(expected);
  if (a !== e) throw new Error(`FAIL: ${label} — expected ${e} but got ${a}`);
}

const r30 = parseFrameRate('30/1');
if (!r30) throw new Error('parseFrameRate 30/1');

const r2997 = parseFrameRate('30000/1001');
if (!r2997) throw new Error('parseFrameRate 30000/1001');

const r25 = parseFrameRate('25/1');
if (!r25) throw new Error('parseFrameRate 25/1');

// timeToFrame: zero and negative positions
assertEqual(timeToFrame(0, r30), 0n, 'timeToFrame(0) = 0');
assertEqual(timeToFrame(-1, r30), 0n, 'timeToFrame(-1) clamped to 0');

// timeToFrame: exact frame boundaries at 30 fps
assertEqual(timeToFrame(1 / 30, r30), 1n, 'timeToFrame(1/30s at 30fps) = frame 1');
assertEqual(timeToFrame(1.0, r30), 30n, 'timeToFrame(1.0s at 30fps) = frame 30');
assertEqual(timeToFrame(2.5, r30), 75n, 'timeToFrame(2.5s at 30fps) = frame 75');

// timeToFrame: floor behavior within a frame
assertEqual(timeToFrame(0.01, r30), 0n, 'timeToFrame(0.01s at 30fps) = frame 0 (within first frame)');
assertEqual(timeToFrame(0.033, r30), 0n, 'timeToFrame(0.033s at 30fps) = frame 0 (just under 1 frame)');

// timeToFrame: 29.97 fps (30000/1001) — rational arithmetic, not ceiling
assertEqual(timeToFrame(1.0, r2997), 29n, 'timeToFrame(1.0s at 29.97fps) = frame 29 (rational, not 30)');

// timeToFrame: 25 fps
assertEqual(timeToFrame(1.0, r25), 25n, 'timeToFrame(1.0s at 25fps) = frame 25');
assertEqual(timeToFrame(0.5, r25), 12n, 'timeToFrame(0.5s at 25fps) = frame 12 (floor)');

// frameToTime: inverse of timeToFrame at frame boundaries
assertEqual(frameToTime(0n, r30), 0, 'frameToTime(0) = 0s');
assertEqual(frameToTime(30n, r30), 1.0, 'frameToTime(30 at 30fps) = 1.0s');
assertEqual(frameToTime(75n, r30), 2.5, 'frameToTime(75 at 30fps) = 2.5s');
assertEqual(frameToTime(25n, r25), 1.0, 'frameToTime(25 at 25fps) = 1.0s');

// frameTimecode: HH:MM:SS:FF format
assertEqual(frameTimecode(0n, r30), '00:00:00:00', 'timecode frame 0');
assertEqual(frameTimecode(30n, r30), '00:00:01:00', 'timecode frame 30 at 30fps = 1s');
assertEqual(frameTimecode(60n, r30), '00:00:02:00', 'timecode frame 60 at 30fps = 2s');
assertEqual(frameTimecode(1n, r30), '00:00:00:01', 'timecode frame 1 at 30fps');

// frameTimecode: minutes and hours
assertEqual(frameTimecode(30n * 60n, r30), '00:01:00:00', 'timecode 1 minute at 30fps');
assertEqual(frameTimecode(30n * 3600n, r30), '01:00:00:00', 'timecode 1 hour at 30fps');

// frameTimecode: 25 fps sub-second frames
assertEqual(frameTimecode(25n, r25), '00:00:01:00', 'timecode frame 25 at 25fps = 1s');
assertEqual(frameTimecode(12n, r25), '00:00:00:12', 'timecode frame 12 at 25fps');

// clampFrame: negative clamped to 0
assertEqual(clampFrame(-5n, 10.0, r30), 0n, 'clampFrame negative → 0');

// clampFrame: within bounds unchanged
assertEqual(clampFrame(10n, 10.0, r30), 10n, 'clampFrame within bounds');

// clampFrame: beyond duration clamped to max frame
assertEqual(clampFrame(999n, 2.0, r30), 60n, 'clampFrame beyond duration → max (2s at 30fps = 60)');

// clampFrame: infinite duration does not clamp
assertEqual(clampFrame(1000n, Infinity, r30), 1000n, 'clampFrame Infinity duration = no clamp');

// clampFrame: zero duration does not clamp (duration unknown)
assertEqual(clampFrame(5n, 0, r30), 5n, 'clampFrame 0 duration = no clamp');

// clampFrame: NaN duration does not clamp
assertEqual(clampFrame(5n, NaN, r30), 5n, 'clampFrame NaN duration = no clamp');

// Round-trip: frameToTime(timeToFrame(t)) ≈ t at frame boundaries
const roundTrip = frameToTime(timeToFrame(1.5, r30), r30);
assert(Math.abs(roundTrip - 1.5) < 1 / 30, 'round-trip 1.5s at 30fps within one frame');

// ── NTSC rational frame math (30000/1001) ──────────────────────────

// 1s at 30000/1001 → frame 29 (floor(30000/1001) = floor(29.97…) = 29)
assertEqual(timeToFrame(1.0, r2997), 29n, 'NTSC: 1.0s → frame 29');

// frame 30 at 30000/1001 → 30 * 1001 / 30000 = 30030 / 30000 = 1.001s
const f30time = frameToTime(30n, r2997);
assert(Math.abs(f30time - 1.001) < 1e-10, `NTSC: frame 30 → 1.001s (got ${f30time})`);

// Exact one-frame duration: 1001/30000 ≈ 0.0333667s
const oneFrameDur = frameToTime(1n, r2997);
const expectedOneFrame = 1001 / 30000;
assert(Math.abs(oneFrameDur - expectedOneFrame) < 1e-12, `NTSC: one-frame duration = 1001/30000 (got ${oneFrameDur})`);

// Multi-second drift: at 1001s the old ceil(30) math gives 30030 frames,
// but the true rational answer is 30000 * 1001 / 1001 = 30000 frames
assertEqual(timeToFrame(1001.0, r2997), 30000n, 'NTSC: 1001s → frame 30000 (no drift)');

// Round-trip at NTSC: frameToTime(timeToFrame(1.0)) should be ≤ 1 frame from 1.0s
const ntscRoundTrip = frameToTime(timeToFrame(1.0, r2997), r2997);
const ntscFrameDur = 1001 / 30000;
assert(Math.abs(ntscRoundTrip - 1.0) < ntscFrameDur, 'NTSC: round-trip 1.0s within one frame');

// Quantization: simulate browser currentTime with float imprecision.
// currentTime = 1.0005 (slightly past frame 29 boundary at ~0.9676s, before frame 30 at 1.001s)
// Should quantize to frame 29, not 30.
assertEqual(timeToFrame(1.0005, r2997), 29n, 'NTSC: currentTime 1.0005 → frame 29 (quantized)');

// currentTime just past frame 30 boundary (1.001s)
assertEqual(timeToFrame(1.0011, r2997), 30n, 'NTSC: currentTime 1.0011 → frame 30');

// Round-trip identity: frameToTime(timeToFrame(t)) == frameToTime(frame) for the quantized frame
const ntscFrame = timeToFrame(5.0, r2997);
const ntscBack = frameToTime(ntscFrame, r2997);
const ntscExpected = Number(ntscFrame * 1001n) / 30000;
assert(Math.abs(ntscBack - ntscExpected) < 1e-12, 'NTSC: round-trip identity frame→time→frame');

// 10s NTSC: floor(10 * 30000/1001) = floor(299.700…) = 299
assertEqual(timeToFrame(10.0, r2997), 299n, 'NTSC: 10s → frame 299');

// 100s NTSC: floor(100 * 30000/1001) = floor(2997.003…) = 2997
assertEqual(timeToFrame(100.0, r2997), 2997n, 'NTSC: 100s → frame 2997');

// frameToTime(2997) at NTSC = 2997 * 1001 / 30000 = 2999997 / 30000 = 99.9999
const f2997time = frameToTime(2997n, r2997);
assert(Math.abs(f2997time - 99.9999) < 1e-6, `NTSC: frame 2997 → ~99.9999s (got ${f2997time})`);

console.log('previewTransport.test.ts passed');
