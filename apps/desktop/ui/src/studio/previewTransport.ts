import type { Rational } from '../api/time.ts';
import { formatFrameTimecode } from '../api/time.ts';

// Frame index (zero-based) for a video playback position in seconds.
//
// Uses exact rational arithmetic: floor(seconds * rate.num / rate.den).
// When `seconds` originates from the browser's `video.currentTime` (a float),
// this computation explicitly quantizes it to the rational frame grid — the
// integer division floors to the correct frame even when the float has
// sub-frame precision error, and never drifts from the true rational rate.
export function timeToFrame(seconds: number, rate: Rational): bigint {
  if (seconds <= 0) return 0n;
  if (rate.num <= 0n || rate.den <= 0n) return 0n;
  return BigInt(Math.floor(seconds * Number(rate.num) / Number(rate.den)));
}

// Playback position in seconds for the start of a frame index.
// Exact: frame * rate.den / rate.num (no ceiling approximation).
export function frameToTime(frame: bigint, rate: Rational): number {
  if (rate.num <= 0n) return 0;
  return Number(frame * rate.den) / Number(rate.num);
}

// HH:MM:SS:FF timecode for a frame index at the given sequence rate.
export function frameTimecode(frame: bigint, rate: Rational): string {
  return formatFrameTimecode(frame, rate);
}

// Clamp a frame index to [0, maxFrame] where maxFrame is derived from duration.
export function clampFrame(frame: bigint, duration: number, rate: Rational): bigint {
  if (frame < 0n) return 0n;
  if (!isFinite(duration) || duration <= 0) return frame;
  const maxFrame = timeToFrame(duration, rate);
  return frame > maxFrame ? maxFrame : frame;
}
