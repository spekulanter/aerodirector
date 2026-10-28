export type RecentKeyAction =
  | { kind: 'move'; direction: -1 | 1 }
  | { kind: 'activate' }
  | { kind: 'ignore' };

export function actionForRecentKey(e: { key: string; preventDefault: () => void }): RecentKeyAction {
  switch (e.key) {
    case 'ArrowUp':
      e.preventDefault();
      return { kind: 'move', direction: -1 };
    case 'ArrowDown':
      e.preventDefault();
      return { kind: 'move', direction: 1 };
    case 'Enter':
      e.preventDefault();
      return { kind: 'activate' };
    default:
      return { kind: 'ignore' };
  }
}

export function nextRecentIndex(current: number, direction: -1 | 1, total: number): number {
  if (total === 0) return -1;
  const next = current + direction;
  if (next < 0) return total - 1;
  if (next >= total) return 0;
  return next;
}
