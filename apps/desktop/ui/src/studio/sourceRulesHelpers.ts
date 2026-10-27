import type { ExactTime } from '../bindings';

const MAX_DIGITS = 18;
const MAX_EXPONENT = 1000;

function gcdBigInt(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a;
}

export function compareExactTime(a: ExactTime, b: ExactTime): number {
  const lhs = BigInt(a.num) * BigInt(b.den);
  const rhs = BigInt(b.num) * BigInt(a.den);
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function parseDecimalExactTime(input: string): ExactTime | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  if (/^[+-]?(infinity|nan)$/i.test(trimmed)) return null;

  const match = trimmed.match(/^([+-]?\d*\.?\d+)(?:[eE]([+-]?\d+))?$/);
  if (!match) return null;

  const rawMantissa = match[1];
  const rawExponentStr = match[2];

  if (rawMantissa.startsWith('-')) return null;

  const mantissa = rawMantissa.startsWith('+') ? rawMantissa.slice(1) : rawMantissa;

  if (rawExponentStr !== undefined) {
    const expDigits = rawExponentStr.replace(/^[+-]/, '');
    if (expDigits.length > 4) return null;
    const exponent = parseInt(rawExponentStr, 10);
    if (!Number.isFinite(exponent) || exponent < -MAX_EXPONENT || exponent > MAX_EXPONENT) return null;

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
  if (!/^[+]?\d*\.?\d+([eE][+-]?\d+)?$/.test(trimmed)) return 'Must be a number';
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
  const num = BigInt(time.num);
  const den = BigInt(time.den);
  if (den === 0n) return '0';
  if (den === 1n) return num.toString();

  let k = 0;
  while (k <= 18 && (num * (10n ** BigInt(k))) % den !== 0n) {
    k++;
  }

  if (k > 18) {
    // Non-terminating decimal — render a bounded approximation for display.
    // Callers that need lossless edit/resave must use resolveEditedTime
    // to retain the original ExactTime when the field is unchanged.
    const value = Number(num) / Number(den);
    if (Number.isInteger(value)) return String(value);
    return value.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
  }

  if (k === 0) return num.toString();

  const scaled = num * (10n ** BigInt(k)) / den;
  const scaledStr = scaled.toString();
  const intPart = scaledStr.length > k ? scaledStr.slice(0, scaledStr.length - k) : '0';
  let fracPart = scaledStr.length > k ? scaledStr.slice(scaledStr.length - k) : scaledStr.padStart(k, '0');
  fracPart = fracPart.replace(/0+$/, '');

  if (fracPart === '') return intPart;
  return `${intPart}.${fracPart}`;
}

/**
 * Resolve an edited time field back to an ExactTime.
 * If the user did not change the rendered text, return the original exact value
 * (preserving non-terminating rationals like 1/3 that cannot survive a
 * Number round-trip). Otherwise parse the new text.
 */
export function resolveEditedTime(
  currentInput: string,
  originalDisplay: string,
  originalExact: ExactTime | null,
): ExactTime | null {
  if (originalExact !== null && currentInput === originalDisplay) {
    return originalExact;
  }
  return parseDecimalExactTime(currentInput);
}
