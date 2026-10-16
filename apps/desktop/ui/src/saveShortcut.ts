export type SaveShortcutAction = 'save' | 'saveAs' | null;

export interface SaveShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  target?: unknown;
}

function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}

export function resolveSaveShortcutAction(e: SaveShortcutEvent): SaveShortcutAction {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return null;
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key !== 's') return null;
  if (isEditableTarget(e.target)) return null;
  return e.shiftKey ? 'saveAs' : 'save';
}
