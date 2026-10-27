import type { ExactTime, TimelineClip } from '../bindings';

export const FLICKS_PER_SECOND = 705600000n;

export function formatSeqTime(flicks: number, fpsNum: number, fpsDen: number): string {
  const f = BigInt(flicks);
  const num = BigInt(fpsNum);
  const den = BigInt(fpsDen);
  
  // frames = floor(flicks × fpsNum / (705600000 × fpsDen))
  const frames = (f * num) / (FLICKS_PER_SECOND * den);
  
  // the nominal timecode base = ceil(fpsNum / fpsDen)
  const fps = (num + den - 1n) / den;
  
  const totalSeconds = frames / fps;
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;
  const ff = frames % fps;
  
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${ff.toString().padStart(2, '0')}`;
}

export interface Rational {
  num: bigint;
  den: bigint;
}

export function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function reduceRational(num: bigint, den: bigint): Rational {
  if (den === 0n) throw new RangeError('rational denominator is zero');
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return g === 0n ? { num: 0n, den: 1n } : { num: n / g, den: d / g };
}

// Parses a supported sequence frame rate such as "30000/1001".
export function parseFrameRate(rate: string): Rational | null {
  const m = /^(\d+)\/(\d+)$/.exec(rate);
  if (!m) return null;
  const r = reduceRational(BigInt(m[1]), BigInt(m[2]));
  return r.num === 0n || r.den === 0n ? null : r;
}

// Exact flicks per frame; throws unless the rate divides FLICKS_PER_SECOND * den.
export function frameFlicks(rate: Rational): bigint {
  const f = (FLICKS_PER_SECOND * rate.den) / rate.num;
  if (f * rate.num !== FLICKS_PER_SECOND * rate.den) {
    throw new RangeError('frame rate has no integer flick grid');
  }
  return f;
}

// Source time of frame index `k` at `rate`, in canonical reduced form.
export function frameToExactTime(k: bigint, rate: Rational): ExactTime {
  const r = reduceRational(k * rate.den, rate.num);
  return { num: r.num.toString(), den: r.den.toString() };
}

// Floor of the frame index for a source ExactTime at `rate`.
export function exactTimeToFrame(t: ExactTime, rate: Rational): bigint {
  const num = BigInt(t.num);
  const den = BigInt(t.den);
  if (den === 0n) throw new RangeError('exact time denominator is zero');
  return (num * rate.num) / (den * rate.den);
}

export function cmpExactTime(a: ExactTime, b: ExactTime): -1 | 0 | 1 {
  const an = BigInt(a.num) * BigInt(b.den);
  const bn = BigInt(b.num) * BigInt(a.den);
  return an < bn ? -1 : an > bn ? 1 : 0;
}

export function snapToFlicks(flicks: bigint, grid: bigint): bigint {
  if (grid <= 0n) throw new RangeError('grid must be positive');
  const neg = flicks < 0n;
  const abs = neg ? -flicks : flicks;
  const snapped = ((abs + grid / 2n) / grid) * grid;
  return neg ? -snapped : snapped;
}

// Browser-demo fallback only: the standalone demo has no host project rate, so it
// stays coherent by using the gcd of clip starts and durations. That gcd is always
// a whole multiple of the true frame grid, never a substitute for it — the native
// timeline takes its frame from the authoritative sequence rate (gridForRate), since
// the host now exposes ProjectSettings.sequence_rate. Do not use this as a native grid.
export function deriveGridFlicks(clips: readonly TimelineClip[]): bigint | null {
  let g = 0n;
  for (const c of clips) {
    for (const v of [BigInt(c.sequence_start), BigInt(c.duration)]) {
      if (v !== 0n) g = gcd(g, v);
    }
  }
  return g > 0n ? g : null;
}

// Pixels per flick needed to fit all clips within a container width.
// Returns null when the inputs cannot produce a meaningful zoom (no clips,
// zero-length sequence, non-positive container, or padding eats all space).
export interface FitZoomClip {
  sequence_start: number;
  duration: number;
}

export function computeFitZoom(
  clips: readonly FitZoomClip[],
  containerWidth: number,
  padding = 0,
): number | null {
  if (clips.length === 0 || containerWidth <= 0) return null;
  let minStart = clips[0].sequence_start;
  let maxEnd = clips[0].sequence_start + clips[0].duration;
  for (let i = 1; i < clips.length; i++) {
    const c = clips[i];
    if (c.sequence_start < minStart) minStart = c.sequence_start;
    const end = c.sequence_start + c.duration;
    if (end > maxEnd) maxEnd = end;
  }
  const span = maxEnd - minStart;
  if (span <= 0) return null;
  const available = containerWidth - 2 * padding;
  if (available <= 0) return null;
  return available / span;
}

// Nominal timecode for a frame index, matching formatSeqTime's base = ceil(fps).
export function formatFrameTimecode(frames: bigint, rate: Rational): string {
  const fps = (rate.num + rate.den - 1n) / rate.den;
  if (fps === 0n) return '00:00:00:00';
  const totalSeconds = frames / fps;
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;
  const ff = frames % fps;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${ff.toString().padStart(2, '0')}`;
}

// Human-readable duration like "2 min 30 sec" or "1 hr 15 min".
// Input: flicks (absolute time), fpsNum/fpsDen (frame rate as rational).
// Uses exact rational arithmetic: frames = floor(flicks * fpsNum / (FLICKS_PER_SECOND * fpsDen)),
// then seconds = floor(frames * fpsDen / fpsNum). No ceil(fps) approximation.
// Omits zero components (e.g., "45 sec" not "0 min 45 sec").
// Returns "0 sec" for zero or negative finite input. Throws on invalid rate or non-finite/non-integer/non-safe-integer flicks.
export function formatDurationWithRate(flicks: number, fpsNum: number, fpsDen: number): string {
  // Validate frame rate FIRST (before any early return for zero/negative flicks)
  // so invalid rates always reject, even when flicks is zero or negative.
  if (!Number.isFinite(fpsNum) || !Number.isFinite(fpsDen)) {
    throw new RangeError('frame rate must be finite');
  }
  if (!Number.isInteger(fpsNum) || !Number.isInteger(fpsDen)) {
    throw new RangeError('frame rate components must be integers');
  }
  if (fpsNum <= 0 || fpsDen <= 0) {
    throw new RangeError('frame rate must be positive');
  }

  // Validate flicks: must be finite, integer, and safe for exact BigInt conversion.
  // Reject ±Infinity, NaN, non-integers, and integers beyond MAX_SAFE_INTEGER.
  if (!Number.isFinite(flicks)) {
    throw new RangeError('flicks must be finite');
  }
  if (!Number.isInteger(flicks)) {
    throw new RangeError('flicks must be an integer');
  }
  if (!Number.isSafeInteger(flicks)) {
    throw new RangeError('flicks must be a safe integer (within ±2^53)');
  }

  // Early return for zero or negative finite input (after rate validation).
  if (flicks <= 0) return '0 sec';

  const f = BigInt(flicks);
  const num = BigInt(fpsNum);
  const den = BigInt(fpsDen);

  // frames = floor(flicks × fpsNum / (705600000 × fpsDen)) — exact rational
  const frames = (f * num) / (FLICKS_PER_SECOND * den);

  // totalSeconds = floor(frames × fpsDen / fpsNum) — exact rational back-conversion
  const totalSeconds = (frames * den) / num;

  // Keep all arithmetic in bigint to avoid Number overflow on huge durations.
  // BigInt.toString() handles arbitrarily large values without loss.
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;

  const parts: string[] = [];
  if (h > 0n) parts.push(`${h.toString()} hr`);
  if (m > 0n) parts.push(`${m.toString()} min`);
  if (s > 0n || parts.length === 0) parts.push(`${s.toString()} sec`);

  return parts.join(' ');
}
