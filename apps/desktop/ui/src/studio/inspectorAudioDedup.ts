// Pure helpers for Inspector audio gain/fade controls.
// Gain range: -60 to +12 dB. Fades: 0 to half-clip seconds.
// dedupCommit returns the value to send, or null when the rounded value
// matches the last committed value (suppresses duplicate edits from
// rapid mouseup/blur/keyup events).
import type { EditRequest } from '../bindings';

export const GAIN_MIN = -60;
export const GAIN_MAX = 12;
export const FLICKS_PER_SEC = 705600000;

export function prepareGain(raw: number): number {
  const safe = Number.isFinite(raw) ? raw : 0;
  const clamped = Math.max(GAIN_MIN, Math.min(GAIN_MAX, safe));
  return Math.round(clamped * 10) / 10;
}

export function prepareFade(seconds: number, halfDurationSec: number): number {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const capped = Math.min(safe, halfDurationSec);
  return Math.round(capped * 1000000) / 1000000;
}

export function dedupCommit(value: number, lastCommitted: number): number | null {
  if (Math.abs(value - lastCommitted) < 1e-9) return null;
  return value;
}

export function setAudioGainRequest(clipId: string, gainDb: number): EditRequest {
  return { type: 'set_audio_gain', clip_id: clipId, gain_db: gainDb };
}
