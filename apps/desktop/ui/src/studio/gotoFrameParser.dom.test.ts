import { describe, expect, it } from 'vitest';
import { parseGotoFrameInput } from './gotoFrameParser';

describe('parseGotoFrameInput', () => {
  const rate = { num: 30_000n, den: 1001n };

  it('accepts frame numbers and nominal-rate timecode', () => {
    expect(parseGotoFrameInput('30', rate, 90)).toEqual({ ok: true, frame: 30 });
    expect(parseGotoFrameInput('00:00:01:00', rate, 90)).toEqual({ ok: true, frame: 30 });
  });

  it('rejects frames beyond the available range', () => {
    expect(parseGotoFrameInput('91', rate, 90)).toEqual({
      ok: false,
      error: 'Frame must be between 0 and 90.',
    });
    expect(parseGotoFrameInput('00:00:03:01', rate, 90)).toEqual({
      ok: false,
      error: 'Timecode exceeds clip duration.',
    });
  });

  it('distinguishes invalid timecode components from duration overflow', () => {
    expect(parseGotoFrameInput('00:00:00:30', rate, 90)).toEqual({
      ok: false,
      error: 'Frame number must be less than 30.',
    });
    expect(parseGotoFrameInput('00:60:00:00', rate, 90)).toEqual({
      ok: false,
      error: 'Minutes and seconds must be less than 60.',
    });
  });
});
