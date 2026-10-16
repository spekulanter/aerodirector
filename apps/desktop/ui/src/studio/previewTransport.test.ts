import { timeToFrame, frameToTime, frameTimecode, clampFrame } from './previewTransport.ts';
import { parseFrameRate } from '../api/time.ts';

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

// timeToFrame: 29.97 fps
assertEqual(timeToFrame(1.0, r2997), 30n, 'timeToFrame(1.0s at 29.97fps) = frame 30 (nominal)');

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

console.log('previewTransport.test.ts passed');
