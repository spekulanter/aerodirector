// Pure helpers for project-save success notice text.
// Kept free of React so the mapping is trivially testable.

export type SaveKind = 'save' | 'saveAs';

export function saveSuccessNoticeText(kind: SaveKind): string {
  return kind === 'saveAs' ? 'Saved As.' : 'Saved.';
}
