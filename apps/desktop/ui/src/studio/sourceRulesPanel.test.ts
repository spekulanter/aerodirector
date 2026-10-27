import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  parseDecimalExactTime,
  validateTimeInput,
  formatTime,
  formatRange,
  exactTimeToInputValue,
  compareExactTime,
  resolveEditedTime,
} from './sourceRulesHelpers.ts';

describe('formatTime', () => {
  it('formats integer seconds as MM:SS', () => {
    assert.strictEqual(formatTime({ num: '0', den: '1' }), '0:00');
    assert.strictEqual(formatTime({ num: '30', den: '1' }), '0:30');
    assert.strictEqual(formatTime({ num: '60', den: '1' }), '1:00');
    assert.strictEqual(formatTime({ num: '90', den: '1' }), '1:30');
  });

  it('formats rational seconds via num/den division', () => {
    assert.strictEqual(formatTime({ num: '30000', den: '1001' }), '0:29');
  });

  it('returns 0:00 for zero denominator', () => {
    assert.strictEqual(formatTime({ num: '5', den: '0' }), '0:00');
  });
});

describe('formatRange', () => {
  it('formats start–end pair', () => {
    assert.strictEqual(
      formatRange({ num: '0', den: '1' }, { num: '10', den: '1' }),
      '0:00 – 0:10',
    );
    assert.strictEqual(
      formatRange({ num: '30', den: '1' }, { num: '60', den: '1' }),
      '0:30 – 1:00',
    );
  });
});

describe('parseDecimalExactTime', () => {
  it('converts integer strings to num/den with den=1', () => {
    assert.deepStrictEqual(parseDecimalExactTime('0'), { num: '0', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('10'), { num: '10', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('100'), { num: '100', den: '1' });
  });

  it('converts decimal strings to reduced integer rational', () => {
    assert.deepStrictEqual(parseDecimalExactTime('1.5'), { num: '3', den: '2' });
    assert.deepStrictEqual(parseDecimalExactTime('0.1'), { num: '1', den: '10' });
    assert.deepStrictEqual(parseDecimalExactTime('2.25'), { num: '9', den: '4' });
    assert.deepStrictEqual(parseDecimalExactTime('100.5'), { num: '201', den: '2' });
  });

  it('handles exponent notation preserving precision', () => {
    assert.deepStrictEqual(parseDecimalExactTime('1e-7'), { num: '1', den: '10000000' });
    assert.deepStrictEqual(parseDecimalExactTime('1e3'), { num: '1000', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('5e2'), { num: '500', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('1.5e2'), { num: '150', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('1.23e-4'), { num: '123', den: '1000000' });
  });

  it('rejects invalid inputs', () => {
    assert.strictEqual(parseDecimalExactTime(''), null);
    assert.strictEqual(parseDecimalExactTime('abc'), null);
    assert.strictEqual(parseDecimalExactTime('-1'), null);
    assert.strictEqual(parseDecimalExactTime('Infinity'), null);
    assert.strictEqual(parseDecimalExactTime('NaN'), null);
  });

  it('trims whitespace', () => {
    assert.deepStrictEqual(parseDecimalExactTime('  10  '), { num: '10', den: '1' });
    assert.strictEqual(parseDecimalExactTime('   '), null);
  });

  it('accepts leading + sign (aligned with validation)', () => {
    assert.deepStrictEqual(parseDecimalExactTime('+5'), { num: '5', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('+1.5'), { num: '3', den: '2' });
    assert.deepStrictEqual(parseDecimalExactTime('+0.1'), { num: '1', den: '10' });
  });

  it('rejects huge exponent strings before BigInt conversion', () => {
    assert.strictEqual(parseDecimalExactTime('1e99999'), null);
    assert.strictEqual(parseDecimalExactTime('1e9999999999999999'), null);
    assert.strictEqual(parseDecimalExactTime('1e-9999999999999999'), null);
    assert.strictEqual(parseDecimalExactTime('1e10000'), null);
  });

  it('rejects exponent exceeding MAX_EXPONENT bound', () => {
    assert.strictEqual(parseDecimalExactTime('1e1001'), null);
    assert.strictEqual(parseDecimalExactTime('1e-1001'), null);
  });

  it('accepts exponent at boundary of MAX_EXPONENT when result fits', () => {
    assert.deepStrictEqual(parseDecimalExactTime('1e2'), { num: '100', den: '1' });
    assert.deepStrictEqual(parseDecimalExactTime('1e-2'), { num: '1', den: '100' });
  });
});

describe('validateTimeInput', () => {
  it('returns Required for empty', () => {
    assert.strictEqual(validateTimeInput(''), 'Required');
  });

  it('returns Must be ≥ 0 for negative', () => {
    assert.strictEqual(validateTimeInput('-5'), 'Must be ≥ 0');
  });

  it('returns Must be finite for Infinity/NaN', () => {
    assert.strictEqual(validateTimeInput('Infinity'), 'Must be finite');
    assert.strictEqual(validateTimeInput('NaN'), 'Must be finite');
  });

  it('returns Must be a number for non-numeric', () => {
    assert.strictEqual(validateTimeInput('abc'), 'Must be a number');
  });

  it('returns null for valid inputs', () => {
    assert.strictEqual(validateTimeInput('0'), null);
    assert.strictEqual(validateTimeInput('10'), null);
    assert.strictEqual(validateTimeInput('1.5'), null);
    assert.strictEqual(validateTimeInput('1e-7'), null);
  });

  it('accepts leading + sign (aligned with parser)', () => {
    assert.strictEqual(validateTimeInput('+5'), null);
    assert.strictEqual(validateTimeInput('+1.5'), null);
    assert.strictEqual(validateTimeInput('+0.1'), null);
    assert.strictEqual(validateTimeInput('+1e-7'), null);
  });

  it('rejects huge exponent as Value too large', () => {
    assert.strictEqual(validateTimeInput('1e99999'), 'Value too large');
    assert.strictEqual(validateTimeInput('1e9999999999999999'), 'Value too large');
  });
});

describe('compareExactTime', () => {
  it('returns 0 for equal rationals', () => {
    assert.strictEqual(compareExactTime({ num: '1', den: '2' }, { num: '1', den: '2' }), 0);
    assert.strictEqual(compareExactTime({ num: '2', den: '4' }, { num: '1', den: '2' }), 0);
  });

  it('returns -1 when a < b', () => {
    assert.strictEqual(compareExactTime({ num: '1', den: '3' }, { num: '1', den: '2' }), -1);
    assert.strictEqual(compareExactTime({ num: '0', den: '1' }, { num: '1', den: '1' }), -1);
  });

  it('returns 1 when a > b', () => {
    assert.strictEqual(compareExactTime({ num: '1', den: '2' }, { num: '1', den: '3' }), 1);
    assert.strictEqual(compareExactTime({ num: '1', den: '1' }, { num: '0', den: '1' }), 1);
  });

  it('orders close rationals beyond Number.MAX_SAFE_INTEGER correctly', () => {
    const a = { num: '9007199254740993', den: '1' };
    const b = { num: '9007199254740994', den: '1' };
    assert.strictEqual(compareExactTime(a, b), -1);
    assert.strictEqual(compareExactTime(b, a), 1);
    assert.strictEqual(compareExactTime(a, a), 0);
  });

  it('distinguishes rationals that Number division conflates', () => {
    const a = { num: '999999999999999999', den: '1000000000000000000' };
    const b = { num: '1', den: '1' };
    assert.strictEqual(compareExactTime(a, b), -1);
  });

  it('handles cross-multiplication without precision loss', () => {
    const a = { num: '1', den: '999999999999999989' };
    const b = { num: '1', den: '999999999999999990' };
    assert.strictEqual(compareExactTime(a, b), 1);
  });
});

describe('exactTimeToInputValue', () => {
  it('returns integer string for den=1', () => {
    assert.strictEqual(exactTimeToInputValue({ num: '10', den: '1' }), '10');
    assert.strictEqual(exactTimeToInputValue({ num: '0', den: '1' }), '0');
  });

  it('returns decimal string for rational values', () => {
    assert.strictEqual(exactTimeToInputValue({ num: '3', den: '2' }), '1.5');
    assert.strictEqual(exactTimeToInputValue({ num: '1', den: '10' }), '0.1');
  });

  it('returns 0 for zero denominator', () => {
    assert.strictEqual(exactTimeToInputValue({ num: '5', den: '0' }), '0');
  });

  it('preserves high-precision rationals exactly (edit/resave round-trip)', () => {
    const original = '0.123456789';
    const parsed = parseDecimalExactTime(original);
    assert.notStrictEqual(parsed, null);
    const display = exactTimeToInputValue(parsed!);
    const reparsed = parseDecimalExactTime(display);
    assert.deepStrictEqual(reparsed, parsed);
  });

  it('round-trips 0.1 exactly through display and re-parse', () => {
    const parsed = parseDecimalExactTime('0.1')!;
    const display = exactTimeToInputValue(parsed);
    assert.strictEqual(display, '0.1');
    const reparsed = parseDecimalExactTime(display)!;
    assert.strictEqual(reparsed.num, parsed.num);
    assert.strictEqual(reparsed.den, parsed.den);
  });

  it('round-trips 1.5 exactly through display and re-parse', () => {
    const parsed = parseDecimalExactTime('1.5')!;
    const display = exactTimeToInputValue(parsed);
    assert.strictEqual(display, '1.5');
    const reparsed = parseDecimalExactTime(display)!;
    assert.strictEqual(reparsed.num, parsed.num);
    assert.strictEqual(reparsed.den, parsed.den);
  });

  it('round-trips large integer exactly', () => {
    const parsed = parseDecimalExactTime('999999999999999999')!;
    const display = exactTimeToInputValue(parsed);
    assert.strictEqual(display, '999999999999999999');
    const reparsed = parseDecimalExactTime(display)!;
    assert.strictEqual(reparsed.num, parsed.num);
    assert.strictEqual(reparsed.den, parsed.den);
  });

  it('round-trips 1e-7 exactly through display and re-parse', () => {
    const parsed = parseDecimalExactTime('1e-7')!;
    const display = exactTimeToInputValue(parsed);
    const reparsed = parseDecimalExactTime(display)!;
    assert.strictEqual(reparsed.num, parsed.num);
    assert.strictEqual(reparsed.den, parsed.den);
  });

  it('round-trips 2.25 exactly through display and re-parse', () => {
    const parsed = parseDecimalExactTime('2.25')!;
    const display = exactTimeToInputValue(parsed);
    assert.strictEqual(display, '2.25');
    const reparsed = parseDecimalExactTime(display)!;
    assert.strictEqual(reparsed.num, parsed.num);
    assert.strictEqual(reparsed.den, parsed.den);
  });
});

describe('huge exponent never throws', () => {
  it('returns null for pathologically large exponent digits', () => {
    assert.strictEqual(parseDecimalExactTime('1e99999999999999999999999999'), null);
    assert.strictEqual(parseDecimalExactTime('1e-99999999999999999999999999'), null);
  });

  it('returns null for exponent at 5 digits', () => {
    assert.strictEqual(parseDecimalExactTime('1e10000'), null);
    assert.strictEqual(parseDecimalExactTime('1e-10000'), null);
  });

  it('validateTimeInput returns error for huge exponents instead of throwing', () => {
    assert.strictEqual(validateTimeInput('1e9999999999999999'), 'Value too large');
    assert.strictEqual(validateTimeInput('1e-9999999999999999'), 'Value too large');
  });
});

describe('resolveEditedTime — lossless edit/resave for non-terminating rationals', () => {
  it('preserves 1/3 exactly when field is unchanged', () => {
    const original = { num: '1', den: '3' };
    const display = exactTimeToInputValue(original);
    // 1/3 is non-terminating; display is an approximation
    const reparsed_naive = parseDecimalExactTime(display);
    // Naive re-parse MUST differ from original (this is the bug we fix)
    assert.notDeepStrictEqual(reparsed_naive, original);
    // resolveEditedTime preserves the original when text is unchanged
    const resolved = resolveEditedTime(display, display, original);
    assert.deepStrictEqual(resolved, original);
  });

  it('preserves 10/3 exactly when field is unchanged', () => {
    const original = { num: '10', den: '3' };
    const display = exactTimeToInputValue(original);
    const resolved = resolveEditedTime(display, display, original);
    assert.deepStrictEqual(resolved, original);
  });

  it('preserves rational with large non-terminating denominator when unchanged', () => {
    // 1/999999999999999989 — non-terminating, denominator near MAX_DIGITS
    const original = { num: '1', den: '999999999999999989' };
    const display = exactTimeToInputValue(original);
    const resolved = resolveEditedTime(display, display, original);
    assert.deepStrictEqual(resolved, original);
  });

  it('preserves 1/7 (repeating) exactly when field is unchanged', () => {
    const original = { num: '1', den: '7' };
    const display = exactTimeToInputValue(original);
    const resolved = resolveEditedTime(display, display, original);
    assert.deepStrictEqual(resolved, original);
  });

  it('parses new input when user edits the field', () => {
    const original = { num: '1', den: '3' };
    const display = exactTimeToInputValue(original);
    // User changed the field to a new value
    const resolved = resolveEditedTime('2.5', display, original);
    assert.deepStrictEqual(resolved, { num: '5', den: '2' });
  });

  it('parses when originalExact is null (add form, not edit)', () => {
    const resolved = resolveEditedTime('1.5', '', null);
    assert.deepStrictEqual(resolved, { num: '3', den: '2' });
  });

  it('returns null for invalid input when field was edited', () => {
    const original = { num: '1', den: '3' };
    const display = exactTimeToInputValue(original);
    const resolved = resolveEditedTime('', display, original);
    assert.strictEqual(resolved, null);
  });

  it('still preserves terminating rationals exactly via display round-trip', () => {
    const original = { num: '3', den: '2' }; // 1.5
    const display = exactTimeToInputValue(original);
    assert.strictEqual(display, '1.5');
    // Even though parseDecimalExactTime can round-trip 1.5, resolveEditedTime
    // takes the fast path and returns the original directly
    const resolved = resolveEditedTime(display, display, original);
    assert.deepStrictEqual(resolved, original);
  });
});

export {};
