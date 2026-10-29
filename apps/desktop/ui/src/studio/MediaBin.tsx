import { Button } from '../components/Button';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MediaDescriptor, Thumbnail } from '../bindings';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { actionForKey } from './mediaBinKeys';
import { nextMediaIndex } from './mediaBinNav';
import { formatMediaCount } from './mediaBinCount';
import { formatFrameTimecode, parseFrameRate } from '../api/time';
import { computeTotalDuration } from './mediaBinTotalDuration';

export async function copyFilenameToClipboard(filename: string): Promise<{ ok: boolean }> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { ok: false };
  }
  try {
    await navigator.clipboard.writeText(filename);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

interface MediaBinProps {
  media: MediaDescriptor[];
  thumbnails?: Thumbnail[];
  selectedId: string | null;
  onPick: (id: string) => void;
  onImport?: () => void;
  importDisabled?: boolean;
}

function formatDuration(frameCount: number, rateNum: number, rateDen: number): string {
  const rate = parseFrameRate(`${rateNum}/${rateDen}`);
  if (!rate) return '—';
  return formatFrameTimecode(BigInt(Math.max(0, frameCount)), rate);
}

export function MediaBin({ media, thumbnails = [], selectedId, onPick, onImport, importDisabled }: MediaBinProps) {
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const [focusedId, setFocusedId] = useState<string | null>(selectedId ?? (media.length > 0 ? media[0].id : null));
  const prevFocusedId = useRef(focusedId);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [sortAsc, setSortAsc] = useState(true);

  const sortedMedia = useMemo(() => {
    return [...media].sort((a, b) => {
      const aName = a.original_path.split(/[\\/]/).pop() || '';
      const bName = b.original_path.split(/[\\/]/).pop() || '';
      const cmp = aName.localeCompare(bName);
      return sortAsc ? cmp : -cmp;
    });
  }, [media, sortAsc]);

  const totalDuration = useMemo(() => computeTotalDuration(media), [media]);

  useEffect(() => {
    if (focusedId && focusedId !== prevFocusedId.current) {
      itemRefs.current.get(focusedId)?.focus();
    }
    prevFocusedId.current = focusedId;
  }, [focusedId]);

  const selectedMedia = selectedId ? media.find(m => m.id === selectedId) : null;
  const selectedFilename = selectedMedia ? selectedMedia.original_path.split(/[\\/]/).pop() ?? '' : '';

  const handleCopyFilename = async () => {
    if (!selectedFilename) return;
    const result = await copyFilenameToClipboard(selectedFilename);
    setCopyStatus(result.ok ? 'copied' : 'failed');
    setTimeout(() => setCopyStatus('idle'), 2000);
  };

  const getThumbnailSrc = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of thumbnails) {
      if (!map.has(t.media_id)) {
        const src = isTauriEnvironment() ? convertFileSrc(t.path) : t.path;
        map.set(t.media_id, src);
      }
    }
    return (mediaId: string) => map.get(mediaId);
  }, [thumbnails]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const action = actionForKey(e);
    if (action.kind === 'ignore') return;

    if (action.kind === 'activate') {
      if (selectedId) onPick(selectedId);
      return;
    }

    if (action.kind === 'jump') {
      if (sortedMedia.length === 0) return;
      const targetIndex = action.target === 'start' ? 0 : sortedMedia.length - 1;
      const targetId = sortedMedia[targetIndex].id;
      setFocusedId(targetId);
      onPick(targetId);
      return;
    }

    const currentIndex = selectedId ? sortedMedia.findIndex(m => m.id === selectedId) : -1;
    const next = nextMediaIndex(currentIndex, action.direction === -1 ? 'up' : 'down', sortedMedia.length);
    if (next >= 0 && next < sortedMedia.length) {
      const nextId = sortedMedia[next].id;
      setFocusedId(nextId);
      onPick(nextId);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {onImport && (
          <Button onClick={onImport} disabled={importDisabled}>Import</Button>
        )}
        <span>Media Bin {formatMediaCount(sortedMedia.length)}
          {sortedMedia.length > 0 && (
            <span style={{ color: 'var(--color-text-muted)', fontSize: '10px', marginLeft: 'var(--space-2)' }}>
              ↑↓ navigate
            </span>
          )}
          {sortedMedia.length > 0 && totalDuration !== '—' && (
            <span style={{ color: 'var(--color-text-muted)', fontSize: '10px', marginLeft: 'var(--space-2)' }}>
              · Total elapsed: {totalDuration}
            </span>
          )}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2, 8px)' }}>
          {sortedMedia.length > 0 && (
            <button
              onClick={() => setSortAsc(!sortAsc)}
              style={{
                fontSize: '10px',
                padding: '2px 6px',
                background: 'var(--color-bg-secondary, #f0f0f0)',
                border: '1px solid var(--color-border)',
                borderRadius: '3px',
                cursor: 'pointer',
                color: 'var(--color-text)'
              }}
              title={sortAsc ? 'Zoradené vzostupne (A→Z)' : 'Zoradené zostupne (Z→A)'}
            >
              {sortAsc ? '↑ A-Z' : '↓ Z-A'}
            </button>
          )}
          {selectedFilename && (
            <button
              onClick={handleCopyFilename}
              aria-label="Copy selected clip filename"
              aria-live="polite"
              style={{
                padding: '2px 6px',
                fontSize: '11px',
                borderRadius: '3px',
                border: '1px solid var(--color-border, #ccc)',
                background: 'transparent',
                cursor: 'pointer',
                color: copyStatus === 'copied' ? 'var(--color-text-success, #4caf50)'
                  : copyStatus === 'failed' ? 'var(--color-text-error, #f44336)'
                  : 'var(--color-text-muted, #666)',
              }}
            >
              {copyStatus === 'copied' ? '✓ Copied' : copyStatus === 'failed' ? '✗ Failed' : 'Copy name'}
            </button>
          )}
        </div>
      </div>
      <div className="MediaBin" role="listbox" aria-label="Media Bin" onKeyDown={handleKeyDown}>
        {sortedMedia.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            <p>No media registered.</p>
            {onImport && (
              <Button onClick={onImport} disabled={importDisabled}>Import Media</Button>
            )}
          </div>
        )}
        {sortedMedia.map((m) => {
          const duration = formatDuration(m.frame_count, m.frame_rate.num, m.frame_rate.den);
          const resolution = `${m.resolution.width}\u00D7${m.resolution.height}`;
          return (
            <div
              key={m.id}
              ref={(el) => {
                if (el) itemRefs.current.set(m.id, el);
                else itemRefs.current.delete(m.id);
              }}
              className={`MediaItem${selectedId === m.id ? ' selected' : ''}`}
              role="option"
              aria-selected={selectedId === m.id}
              tabIndex={focusedId === m.id ? 0 : -1}
              onClick={() => { setFocusedId(m.id); onPick(m.id); }}
              title={m.original_path}
            >
              <div className="MediaItem-thumb" style={{
                backgroundImage: getThumbnailSrc(m.id) ? `url("${getThumbnailSrc(m.id)}")` : 'none',
                backgroundSize: 'cover',
                backgroundPosition: 'center'
              }} />
              <div className="MediaItem-title">{m.original_path.split(/[\\/]/).pop()}</div>
              <div className="MediaItem-sub">
                {duration} · {resolution}{m.has_audio ? ' · 🔊' : ''}
              </div>
              <div className="MediaItem-sub">
                {m.frame_count} frames · {m.frame_rate.num}/{m.frame_rate.den} fps
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
