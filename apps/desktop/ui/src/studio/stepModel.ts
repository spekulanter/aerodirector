export function multiFrameDelta(direction: 'left' | 'right', stepSize: number, grid: number): number {
  return (direction === 'left' ? -1 : 1) * stepSize * grid;
}
