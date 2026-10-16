export type MediaBinKeyAction =
  | { kind: 'move'; direction: -1 | 1 }
  | { kind: 'activate' }
  | { kind: 'ignore' };

export function actionForKey(e: { key: string; preventDefault: () => void }): MediaBinKeyAction {
  switch (e.key) {
    case 'ArrowUp':
      e.preventDefault();
      return { kind: 'move', direction: -1 };
    case 'ArrowDown':
      e.preventDefault();
      return { kind: 'move', direction: 1 };
    case 'Enter':
    case ' ':
      e.preventDefault();
      return { kind: 'activate' };
    default:
      return { kind: 'ignore' };
  }
}
