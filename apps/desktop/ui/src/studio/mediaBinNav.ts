export function nextMediaIndex(currentIndex: number, direction: 'up' | 'down', total: number): number {
  if (total === 0) return 0;
  if (direction === 'up') {
    return currentIndex <= 0 ? 0 : currentIndex - 1;
  }
  return currentIndex < 0 ? 0 : Math.min(total - 1, currentIndex + 1);
}
