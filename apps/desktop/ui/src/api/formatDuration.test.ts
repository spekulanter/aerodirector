import { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatDuration } from './time.ts';

// 1 second = 705600000 flicks (FLICKS_PER_SECOND), regardless of frame rate
const FLICKS_PER_SECOND = 705600000n;

describe('formatDuration', () => {
  it('returns "0s" for zero flicks', () => {
    assert.strictEqual(formatDuration(0n), '0s');
  });

  it('returns "0s" for negative flicks', () => {
    assert.strictEqual(formatDuration(-1000n), '0s');
  });

  it('formats seconds only when duration < 1 minute', () => {
    assert.strictEqual(formatDuration(FLICKS_PER_SECOND), '1s');
    assert.strictEqual(formatDuration(45n * FLICKS_PER_SECOND), '45s');
    assert.strictEqual(formatDuration(59n * FLICKS_PER_SECOND), '59s');
  });

  it('formats minutes and seconds when duration >= 1 minute and < 1 hour', () => {
    const oneMinute = 60n * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(oneMinute), '1m 0s');

    const twoThirty = (2n * 60n + 30n) * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(twoThirty), '2m 30s');

    const fiftyNineFiftyNine = (59n * 60n + 59n) * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(fiftyNineFiftyNine), '59m 59s');
  });

  it('formats hours, minutes, and seconds when duration >= 1 hour', () => {
    const oneHour = 3600n * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(oneHour), '1h 0m 0s');

    const hms = (1n * 3600n + 23n * 60n + 45n) * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(hms), '1h 23m 45s');

    const tenHours = 10n * 3600n * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(tenHours), '10h 0m 0s');
  });

  it('handles very large durations', () => {
    const hundredHours = 100n * 3600n * FLICKS_PER_SECOND;
    assert.strictEqual(formatDuration(hundredHours), '100h 0m 0s');
  });

  it('rounds down partial seconds', () => {
    // 1.5 seconds = 1.5 * 705600000 = 1058400000 flicks
    const oneAndHalf = 1058400000n;
    assert.strictEqual(formatDuration(oneAndHalf), '1s');
  });
});
