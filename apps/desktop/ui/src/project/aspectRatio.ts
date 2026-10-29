// Pure aspect-ratio computation for the New Project modal. Reduces arbitrary
// integer dimensions to their simplest integer ratio (e.g. 1920×1080 → "16:9")
// so users can confirm their project shape without mental math.
export function gcd(a: number, b: number): number {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b !== 0) {
    const t = b;
    b = a % b;
    a = t;
  }
  return a;
}

export function computeAspectRatio(width: number, height: number): string {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return '';
  if (width < 1 || height < 1) return '';
  const g = gcd(width, height);
  return `${width / g}:${height / g}`;
}
