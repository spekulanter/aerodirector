import { useState, useMemo, useRef, useEffect } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { formatShortcutsAsText, type ShortcutSection } from './keyboardShortcutsFormat.ts';

interface KeyboardShortcutsDialogProps {
  onClose: () => void;
}

interface ShortcutRow {
  keys: string;
  description: string;
}

async function copyShortcutsToClipboard(text: string): Promise<{ ok: boolean }> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { ok: false };
  }
  try {
    await navigator.clipboard.writeText(text);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

const sections: ShortcutSection[] = [
  {
    title: 'Timeline',
    shortcuts: [
      { keys: ',', description: 'Playhead back one frame' },
      { keys: '.', description: 'Playhead forward one frame' },
      { keys: 'S', description: 'Split selected clip at playhead' },
      { keys: 'M', description: 'Move selected clip to playhead' },
      { keys: '[ / ]', description: 'Trim start edge ±1 frame' },
      { keys: '{ / }', description: 'Trim start edge ±1 second' },
      { keys: 'Shift + [ / ]', description: 'Trim end edge ±1 frame' },
      { keys: 'Shift + { / }', description: 'Trim end edge ±1 second' },
      { keys: 'Delete', description: 'Delete selected clip (leave gap)' },
      { keys: 'Shift + Delete', description: 'Ripple delete selected clip' },
      { keys: 'Alt + Shift + ←/→', description: 'Reorder selected clip' },
      { keys: 'Drag clip', description: 'Reorder by drag and drop' },
    ],
  },
  {
    title: 'Source Monitor',
    shortcuts: [
      { keys: '← / →', description: 'Step one frame' },
      { keys: 'I', description: 'Set mark in' },
      { keys: 'O', description: 'Set mark out' },
      { keys: 'E', description: 'Append selection to timeline' },
    ],
  },
  {
    title: 'Global',
    shortcuts: [
      { keys: 'Ctrl + Z', description: 'Undo' },
      { keys: 'Ctrl + Y', description: 'Redo' },
      { keys: 'Ctrl + Shift + Z', description: 'Redo (alternate)' },
      { keys: '?', description: 'Show this dialog' },
    ],
  },
];

export function KeyboardShortcutsDialog({ onClose }: KeyboardShortcutsDialogProps) {
  const [search, setSearch] = useState('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const genRef = useRef(0);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const filteredSections = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return sections;
    return sections
      .map((section) => ({
        ...section,
        shortcuts: section.shortcuts.filter(
          (s) => s.description.toLowerCase().includes(q) || s.keys.toLowerCase().includes(q)
        ),
      }))
      .filter((section) => section.shortcuts.length > 0);
  }, [search]);

  const totalMatches = filteredSections.reduce((sum, s) => sum + s.shortcuts.length, 0);

  const handleCopyShortcuts = async () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const thisGen = ++genRef.current;
    const text = formatShortcutsAsText(filteredSections);
    const result = await copyShortcutsToClipboard(text);
    if (genRef.current !== thisGen) return;
    setCopyStatus(result.ok ? 'copied' : 'failed');
    timerRef.current = setTimeout(() => {
      if (genRef.current === thisGen) {
        setCopyStatus('idle');
        timerRef.current = null;
      }
    }, 2000);
  };

  return (
    <Modal onClose={onClose} aria-label="Keyboard shortcuts reference">
      <h2 style={{ margin: 0, fontSize: 'var(--font-lg)' }}>Keyboard Shortcuts</h2>
      <input
        type="text"
        placeholder="Search shortcuts..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (search) {
              setSearch('');
              e.stopPropagation();
            }
          }
        }}
        autoFocus
        style={{
          width: '100%',
          padding: '6px 10px',
          fontSize: '12px',
          border: '1px solid var(--color-border)',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--color-bg-panel)',
          color: 'var(--color-text-base)',
          outline: 'none',
        }}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', maxHeight: '60vh', overflowY: 'auto' }}>
        {totalMatches === 0 ? (
          <div style={{ textAlign: 'center', padding: 'var(--space-4)', color: 'var(--color-text-muted)', fontSize: '12px' }}>
            No shortcuts match "{search}"
          </div>
        ) : (
          filteredSections.map((section) => (
            <div key={section.title}>
              <h3 style={{ fontSize: '13px', margin: '0 0 var(--space-2) 0', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                {section.title}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {section.shortcuts.map((s) => (
                  <div key={s.keys} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0', fontSize: '12px' }}>
                    <span style={{ color: 'var(--color-text-base)' }}>{s.description}</span>
                    <kbd style={{
                      fontFamily: 'monospace',
                      fontSize: '11px',
                      background: 'var(--color-bg-panel)',
                      border: '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '1px 6px',
                      whiteSpace: 'nowrap',
                      marginLeft: 'var(--space-3)',
                    }}>{s.keys}</kbd>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
      <div className="Modal-actions">
        <Button
          size="small"
          onClick={handleCopyShortcuts}
          disabled={totalMatches === 0}
          aria-label="Copy shortcuts to clipboard"
        >
          <span style={{
            color: copyStatus === 'copied' ? 'var(--color-text-success, #4caf50)'
              : copyStatus === 'failed' ? 'var(--color-text-error, #f44336)'
              : undefined
          }}>
            {copyStatus === 'copied' ? '✓ Copied' : copyStatus === 'failed' ? '✗ Failed' : 'Copy shortcuts'}
          </span>
        </Button>
        <Button size="small" onClick={onClose}>Close</Button>
      </div>
      <span
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          left: '-9999px',
          width: '1px',
          height: '1px',
          overflow: 'hidden',
        }}
      >
        {copyStatus === 'copied' ? 'Shortcuts copied to clipboard' : copyStatus === 'failed' ? 'Failed to copy shortcuts' : ''}
      </span>
    </Modal>
  );
}
