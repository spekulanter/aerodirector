import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  parseDecimalExactTime,
  validateTimeInput,
  formatTime,
  formatRange,
  exactTimeToInputValue,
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
    assert.strictEqual(parseDecimalExactTime('1e99999'), null);
  });

  it('trims whitespace', () => {
    assert.deepStrictEqual(parseDecimalExactTime('  10  '), { num: '10', den: '1' });
    assert.strictEqual(parseDecimalExactTime('   '), null);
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
});

export {};
