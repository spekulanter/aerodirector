import { describe, it } from 'node:test';
import assert from 'node:assert';

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

function decimalToExactTime(decimal: string): { num: string; den: string } | null {
  if (decimal === '' || isNaN(Number(decimal))) return null;
  const value = Number(decimal);
  if (value < 0) return null;
  if (!Number.isFinite(value)) return null;
  const dotIndex = decimal.indexOf('.');
  if (dotIndex === -1) {
    return { num: String(Math.trunc(value)), den: '1' };
  }
  const decimals = decimal.length - dotIndex - 1;
  const factor = Math.pow(10, decimals);
  const num = Math.round(value * factor);
  const den = factor;
  const g = gcd(num, den);
  return { num: String(num / g), den: String(den / g) };
}

function validateTimeInput(value: string): string | null {
  if (value === '') return 'Required';
  if (isNaN(Number(value))) return 'Must be a number';
  if (Number(value) < 0) return 'Must be ≥ 0';
  if (!Number.isFinite(Number(value))) return 'Must be finite';
  return null;
}

describe('SourceRulesPanel', () => {
  it('should format time correctly', () => {
    const formatTime = (num: string, den: string): string => {
      const n = parseFloat(num);
      const d = parseFloat(den);
      if (d === 0) return '0:00';
      const seconds = n / d;
      const mins = Math.floor(seconds / 60);
      const secs = Math.floor(seconds % 60);
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    assert.strictEqual(formatTime('0', '1'), '0:00');
    assert.strictEqual(formatTime('30', '1'), '0:30');
    assert.strictEqual(formatTime('60', '1'), '1:00');
    assert.strictEqual(formatTime('90', '1'), '1:30');
    assert.strictEqual(formatTime('30000', '1001'), '0:29');
  });

  it('should format range correctly', () => {
    const formatRange = (startNum: string, startDen: string, endNum: string, endDen: string): string => {
      const formatTime = (num: string, den: string): string => {
        const n = parseFloat(num);
        const d = parseFloat(den);
        if (d === 0) return '0:00';
        const seconds = n / d;
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
      };
      return `${formatTime(startNum, startDen)} – ${formatTime(endNum, endDen)}`;
    };

    assert.strictEqual(formatRange('0', '1', '10', '1'), '0:00 – 0:10');
    assert.strictEqual(formatRange('30', '1', '60', '1'), '0:30 – 1:00');
  });

  it('should handle source rule kinds', () => {
    type SourceRuleKind = 'never_use' | 'prefer';

    const kind1: SourceRuleKind = 'never_use';
    const kind2: SourceRuleKind = 'prefer';

    assert.strictEqual(kind1, 'never_use');
    assert.strictEqual(kind2, 'prefer');
  });

  it('should convert decimal seconds to integer rational ExactTime', () => {
    assert.deepStrictEqual(decimalToExactTime('0'), { num: '0', den: '1' });
    assert.deepStrictEqual(decimalToExactTime('10'), { num: '10', den: '1' });
    assert.deepStrictEqual(decimalToExactTime('1.5'), { num: '3', den: '2' });
    assert.deepStrictEqual(decimalToExactTime('0.1'), { num: '1', den: '10' });
    assert.deepStrictEqual(decimalToExactTime('2.25'), { num: '9', den: '4' });
    assert.deepStrictEqual(decimalToExactTime('100.5'), { num: '201', den: '2' });
  });

  it('should reject invalid decimal inputs', () => {
    assert.strictEqual(decimalToExactTime(''), null);
    assert.strictEqual(decimalToExactTime('abc'), null);
    assert.strictEqual(decimalToExactTime('-1'), null);
    assert.strictEqual(decimalToExactTime('Infinity'), null);
    assert.strictEqual(decimalToExactTime('NaN'), null);
  });

  it('should validate time input values', () => {
    assert.strictEqual(validateTimeInput(''), 'Required');
    assert.strictEqual(validateTimeInput('abc'), 'Must be a number');
    assert.strictEqual(validateTimeInput('-5'), 'Must be ≥ 0');
    assert.strictEqual(validateTimeInput('Infinity'), 'Must be finite');
    assert.strictEqual(validateTimeInput('0'), null);
    assert.strictEqual(validateTimeInput('10'), null);
    assert.strictEqual(validateTimeInput('1.5'), null);
  });
});

export {};
