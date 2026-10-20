// Pure validation for project dimension inputs (width/height).
// Both must be positive integers within the u32 range [1, 4294967295].
export function isValidDimension(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= 1 &&
    height >= 1 &&
    width <= 4294967295 &&
    height <= 4294967295
  );
}
