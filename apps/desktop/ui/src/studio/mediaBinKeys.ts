export type MediaBinKeyAction =
  | { kind: 'move'; direction: -1 | 1 }
  | { kind: 'activate' }
  | { kind: 'jump'; target: 'start' | 'end' }
  | { kind: 'clear' }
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
    case 'Home':
      e.preventDefault();
      return { kind: 'jump', target: 'start' };
    case 'End':
      e.preventDefault();
      return { kind: 'jump', target: 'end' };
    case 'Escape':
      e.preventDefault();
      return { kind: 'clear' };
    default:
      return { kind: 'ignore' };
  }
}
