import type { ExactTime } from '../bindings';

const MAX_DIGITS = 18;

function gcdBigInt(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a;
}

export function parseDecimalExactTime(input: string): ExactTime | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  if (/^[+-]?(infinity|nan)$/i.test(trimmed)) return null;

  const match = trimmed.match(/^([+-]?\d*\.?\d+)(?:[eE]([+-]?\d+))?$/);
  if (!match) return null;

  const mantissa = match[1];
  const exponent = match[2] ? parseInt(match[2], 10) : 0;

  if (mantissa.startsWith('-')) return null;

  const dotIndex = mantissa.indexOf('.');
  let intPart: string;
  let fracPart: string;

  if (dotIndex === -1) {
    intPart = mantissa;
    fracPart = '';
  } else {
    intPart = mantissa.slice(0, dotIndex) || '0';
    fracPart = mantissa.slice(dotIndex + 1);
  }

  const ten = 10n;
  const fracDigits = BigInt(fracPart.length);

  let num = BigInt(intPart) * (ten ** fracDigits) + (fracPart.length > 0 ? BigInt(fracPart) : 0n);
  let den = ten ** fracDigits;

  if (exponent > 0) {
    num *= ten ** BigInt(exponent);
  } else if (exponent < 0) {
    den *= ten ** BigInt(-exponent);
  }

  if (num.toString().length > MAX_DIGITS || den.toString().length > MAX_DIGITS) return null;

  if (num === 0n) return { num: '0', den: '1' };

  const g = gcdBigInt(num, den);
  num /= g;
  den /= g;

  return { num: num.toString(), den: den.toString() };
}

export function validateTimeInput(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') return 'Required';
  if (/^-/.test(trimmed)) return 'Must be ≥ 0';
  if (/^[+-]?(infinity|nan)$/i.test(trimmed)) return 'Must be finite';
  if (!/^\d*\.?\d+([eE][+-]?\d+)?$/.test(trimmed)) return 'Must be a number';
  const result = parseDecimalExactTime(trimmed);
  if (result === null) return 'Value too large';
  return null;
}

export function formatTime(time: ExactTime): string {
  const num = parseFloat(time.num);
  const den = parseFloat(time.den);
  if (den === 0) return '0:00';
  const seconds = num / den;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatRange(start: ExactTime, end: ExactTime): string {
  return `${formatTime(start)} – ${formatTime(end)}`;
}

export function exactTimeToInputValue(time: ExactTime): string {
  const n = Number(time.num);
  const d = Number(time.den);
  if (d === 0) return '0';
  const value = n / d;
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
}
