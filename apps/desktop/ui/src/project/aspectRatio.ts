// Pure helper: compute the simplified aspect-ratio label for given dimensions.

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}

/**
 * Reduce width:height to the simplest integer ratio string (e.g. "16:9").
 * Returns null for non-positive or non-integer inputs.
 */
export function computeAspectRatio(width: number, height: number): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width < 1 || height < 1) return null;
  const g = gcd(width, height);
  return `${width / g}:${height / g}`;
}
