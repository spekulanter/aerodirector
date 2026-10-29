import type { Rational } from '../api/time.ts';
import { formatFrameTimecode } from '../api/time.ts';

// Frame index (zero-based) for a video playback position in seconds.
export function timeToFrame(seconds: number, rate: Rational): bigint {
  if (seconds <= 0) return 0n;
  const fps = (rate.num + rate.den - 1n) / rate.den;
  if (fps <= 0n) return 0n;
  return BigInt(Math.floor(seconds * Number(fps)));
}

// Playback position in seconds for the start of a frame index.
export function frameToTime(frame: bigint, rate: Rational): number {
  const fps = (rate.num + rate.den - 1n) / rate.den;
  if (fps <= 0n) return 0;
  return Number(frame) / Number(fps);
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
