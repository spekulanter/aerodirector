export function formatResolution(width: number, height: number): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w === 0 || h === 0) return null;
  return `${w}\u00d7${h}`;
}
