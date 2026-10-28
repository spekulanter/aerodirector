// Pure resolution classification and labeling helpers for video frames.
// Self-contained: no imports from api/time.ts or other modules.
// Follows the same pattern as mediaBinTotalDuration.ts and projectStats.ts —
// a focused pure helper that can be unit-tested with node --experimental-strip-types.

export type ResolutionClass =
  | 'sd'
  | 'hd'
  | 'fhd'
  | 'qhd'
  | 'uhd_4k'
  | 'uhd_8k'
  | 'unknown';

export interface ResolutionInfo {
  readonly classification: ResolutionClass;
  readonly label: string;
  readonly megapixels: number;
}

// Classify a video frame by its height (rows) using threshold-based tiers.
// Any positive finite height maps to a tier: heights below 720 are SD, then
// each standard tier (HD 720, FHD 1080, QHD 1440, 4K 2160, 8K 4320) covers
// from its threshold up to the next. Non-standard heights between tiers get
// the closest lower tier — e.g. 540 → SD, 1000 → HD, 3000 → 4K UHD.
// Only non-finite or non-positive heights return 'unknown'.
export function classifyResolution(height: number): ResolutionClass {
  if (!Number.isFinite(height) || height <= 0) return 'unknown';
  if (height >= 4320) return 'uhd_8k';
  if (height >= 2160) return 'uhd_4k';
  if (height >= 1440) return 'qhd';
  if (height >= 1080) return 'fhd';
  if (height >= 720) return 'hd';
  return 'sd';
}

// Compute megapixels from width × height, rounded to one decimal.
// Returns 0 for non-finite, non-positive, or overflow-to-Infinity products.
export function resolutionMegapixels(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 0;
  const product = width * height;
  if (!Number.isFinite(product)) return 0;
  return Math.round(product / 100_000) / 10;
}

const CLASSIFICATION_LABEL: Record<ResolutionClass, string> = {
  sd: 'SD',
  hd: 'HD',
  fhd: 'Full HD',
  qhd: 'QHD',
  uhd_4k: '4K UHD',
  uhd_8k: '8K UHD',
  unknown: 'Unknown',
};

// Format a human-readable resolution label.
//
// Without options: returns the dimensions and classification, e.g.
//   "3840×2160 (4K UHD)"
//   "1920×1080 (Full HD)"
//   "640×480 (SD)"
//
// With { includeMegapixels: true }: appends megapixel count, e.g.
//   "3840×2160 (4K UHD) · 8.3 MP"
//
// With { includeAspectRatio: true }: appends reduced aspect ratio, e.g.
//   "3840×2160 (4K UHD) · 16:9"
//
// Non-standard positive dimensions are classified by the closest lower tier
// (e.g. 960×540 → "960×540 (SD)"). Only invalid dims (non-finite, zero, or
// negative) and fractional values that truncate to zero (e.g. 0.5) produce
// the "Unknown resolution" fallback.
export function formatResolutionLabel(
  width: number,
  height: number,
  options?: { includeMegapixels?: boolean; includeAspectRatio?: boolean },
): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 'Unknown resolution';
  }
  const w = Math.trunc(width);
  const h = Math.trunc(height);
  if (w <= 0 || h <= 0) {
    return 'Unknown resolution';
  }
  const cls = classifyResolution(h);
  const clsLabel = CLASSIFICATION_LABEL[cls];
  const parts: string[] = [`${w}\u00D7${h} (${clsLabel})`];
  if (options?.includeMegapixels) {
    const mp = resolutionMegapixels(w, h);
    if (mp > 0) parts.push(`${mp} MP`);
  }
  if (options?.includeAspectRatio) {
    const ratio = aspectRatio(w, h);
    if (ratio) parts.push(ratio);
  }
  return parts.join(' \u00B7 ');
}

// Reduced aspect ratio as "W:H" string, e.g. "16:9", "4:3", "21:9".
// Inputs are truncated to integers (matching video pixel grids). Returns null
// for invalid, zero, negative, or beyond-safe-integer dimensions — the GCD
// modulo arithmetic is only reliable within the safe-integer range.
export function aspectRatio(width: number, height: number): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const w = Math.trunc(width);
  const h = Math.trunc(height);
  if (w === 0 || h === 0) return null;
  if (w > Number.MAX_SAFE_INTEGER || h > Number.MAX_SAFE_INTEGER) return null;
  const g = gcd(w, h);
  return `${w / g}:${h / g}`;
}

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}
