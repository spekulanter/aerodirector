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

// Format bytes into human-readable file size (e.g., "1.5 MB", "320 KB").
// Uses binary prefixes (1 KB = 1024 bytes) for consistency with OS file managers.
// Negative values are treated as 0; non-finite values return "0 B".
// Values beyond YB are capped at the largest unit to avoid undefined output.
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
  const k = 1024;
  let i = Math.floor(Math.log(bytes) / Math.log(k));

  // Cap at the largest unit to avoid undefined for extremely large values
  if (i >= units.length) {
    i = units.length - 1;
  }

  let size = bytes / Math.pow(k, i);

  // Use up to 2 decimal places, but drop trailing zeros
  let formatted = size < 10 ? size.toFixed(2) : size < 100 ? size.toFixed(1) : size.toFixed(0);
  let rounded = parseFloat(formatted);

  // Promote to next unit when rounding crosses threshold (e.g., 1023.99 B → 1 KB)
  // Only promote if we haven't reached the largest unit
  while (rounded >= 1024 && i < units.length - 1) {
    i++;
    size = bytes / Math.pow(k, i);
    formatted = size < 10 ? size.toFixed(2) : size < 100 ? size.toFixed(1) : size.toFixed(0);
    rounded = parseFloat(formatted);
  }

  return `${rounded} ${units[i]}`;
}
