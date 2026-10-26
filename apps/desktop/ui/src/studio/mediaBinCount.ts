export function formatMediaCount(total: number): string {
  if (total <= 0) return '';
  return `(${total})`;
}
