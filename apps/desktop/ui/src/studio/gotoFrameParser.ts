import type { Rational } from '../api/time';

export type GotoParseResult =
  | { ok: true; frame: number }
  | { ok: false; error: string };

export function parseGotoFrameInput(raw: string, rate: Rational, lastFrame: number): GotoParseResult {
  const value = raw.trim();
  if (!value) return { ok: false, error: 'Enter a frame number or HH:MM:SS:FF.' };

  if (/^\d+$/.test(value)) {
    const frameNumber = Number(value);
    if (!Number.isSafeInteger(frameNumber)) {
      return { ok: false, error: 'Frame number is too large.' };
    }
    if (frameNumber > lastFrame) {
      return { ok: false, error: `Frame must be between 0 and ${lastFrame}.` };
    }
    return { ok: true, frame: frameNumber };
  }

  const match = /^(\d{1,2}):(\d{2}):(\d{2}):(\d{1,2})$/.exec(value);
  if (!match) return { ok: false, error: 'Enter a frame number or HH:MM:SS:FF.' };

  const fps = Number((rate.num + rate.den - 1n) / rate.den);
  if (fps <= 0) return { ok: false, error: 'Frame rate is not available.' };

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[4]);
  if (minutes >= 60 || seconds >= 60) {
    return { ok: false, error: 'Minutes and seconds must be less than 60.' };
  }
  if (frames >= fps) {
    return { ok: false, error: `Frame number must be less than ${fps}.` };
  }

  const frame = (hours * 3600 + minutes * 60 + seconds) * fps + frames;
  return frame > lastFrame
    ? { ok: false, error: 'Timecode exceeds clip duration.' }
    : { ok: true, frame };
}
