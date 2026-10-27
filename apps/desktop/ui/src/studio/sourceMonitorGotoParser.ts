// Parses Go to field input for Source Monitor: accepts either a plain
// integer frame number or HH:MM:SS:FF timecode at the given frame rate.
// The fps base matches formatFrameTimecode (ceil(num/den)).
import type { Rational } from '../api/time.ts';

export type GotoParseResult =
  | { ok: true; frame: number }
  | { ok: false; error: string };

export function parseGotoFrameInput(
  raw: string,
  rate: Rational,
  lastFrame: number,
): GotoParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Enter a frame number or HH:MM:SS:FF.' };

  const asNumber = Number(trimmed);
  if (Number.isInteger(asNumber)) {
    if (asNumber < 0 || asNumber > lastFrame) {
      return { ok: false, error: `Frame must be between 0 and ${lastFrame}.` };
    }
    return { ok: true, frame: asNumber };
  }

  const tcMatch = /^(\d{1,2}):(\d{2}):(\d{2}):(\d{1,2})$/.exec(trimmed);
  if (!tcMatch) return { ok: false, error: 'Enter a frame number or HH:MM:SS:FF.' };

  const fps = Number((rate.num + rate.den - 1n) / rate.den);
  if (fps <= 0) return { ok: false, error: 'Frame rate is not available.' };

  const hours = Number(tcMatch[1]);
  const minutes = Number(tcMatch[2]);
  const seconds = Number(tcMatch[3]);
  const frames = Number(tcMatch[4]);

  if (minutes >= 60 || seconds >= 60 || frames >= fps) {
    return { ok: false, error: 'Timecode exceeds clip duration.' };
  }

  const totalFrames = (hours * 3600 + minutes * 60 + seconds) * fps + frames;
  if (totalFrames > lastFrame) {
    return { ok: false, error: 'Timecode exceeds clip duration.' };
  }
  return { ok: true, frame: totalFrames };
}
