import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MediaDescriptor, Thumbnail } from '../bindings';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { actionForKey } from './mediaBinKeys';
import { nextMediaIndex } from './mediaBinNav';
import { formatFrameTimecode, parseFrameRate } from '../api/time';
import { isVideoFile, VIDEO_EXTENSIONS } from '../api/media';
import { nativeApi } from '../api/native';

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
  onPick: (id: string | null) => void;
}

function formatDuration(frameCount: number, rateNum: number, rateDen: number): string {
  const rate = parseFrameRate(`${rateNum}/${rateDen}`);
  if (!rate) return '—';
  return formatFrameTimecode(BigInt(Math.max(0, frameCount)), rate);
}

type Density = 'compact' | 'comfortable' | 'large';
const DENSITY_CONFIG: Record<Density, { thumb: number; title: number; sub: number; pad: number; label: string }> = {
  compact:     { thumb: 48,  title: 10, sub: 9,  pad: 4, label: '▣' },
  comfortable: { thumb: 80,  title: 11, sub: 10, pad: 8, label: '▤' },
  large:       { thumb: 120, title: 12, sub: 11, pad: 12, label: '▢' },
};

export function MediaBin({ media, thumbnails = [], selectedId, onPick }: MediaBinProps) {
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const [focusedId, setFocusedId] = useState<string | null>(selectedId ?? (media.length > 0 ? media[0].id : null));
  const prevFocusedId = useRef(focusedId);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [sortAsc, setSortAsc] = useState(true);
  const [density, setDensity] = useState<'compact' | 'comfortable' | 'large'>('comfortable');
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const sortedMedia = useMemo(() => {
    return [...media].sort((a, b) => {
      const aName = a.original_path.split(/[\\/]/).pop() || '';
      const bName = b.original_path.split(/[\\/]/).pop() || '';
      const cmp = aName.localeCompare(bName);
      return sortAsc ? cmp : -cmp;
    });
  }, [media, sortAsc]);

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

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isDragOver) setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    setDropError(null);

    const droppedPaths: string[] = [];
    if (e.dataTransfer.files.length > 0) {
      for (const file of Array.from(e.dataTransfer.files)) {
        const path = (file as File & { path?: string }).path ?? file.name;
        if (isVideoFile(path)) {
          droppedPaths.push(path);
        }
      }
    }

    if (droppedPaths.length === 0) {
      setDropError(`No supported video files dropped. Supported: ${VIDEO_EXTENSIONS.map(e => e.toUpperCase()).join(', ')}`);
      return;
    }

    try {
      await nativeApi.importMedia(droppedPaths);
    } catch (err) {
      setDropError(String(err));
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        border: isDragOver ? '2px dashed var(--color-primary, #007acc)' : '2px solid transparent',
        backgroundColor: isDragOver ? 'var(--color-bg-hover, rgba(0, 122, 204, 0.1))' : 'transparent',
        transition: 'all 0.2s ease',
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span>Media Bin
          {sortedMedia.length > 0 && (
            <span style={{ color: 'var(--color-text-muted)', fontSize: '10px', marginLeft: 'var(--space-2)' }}>
              ↑↓ navigate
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
          {sortedMedia.length > 0 && (
            <div style={{ display: 'flex', gap: '2px' }} role="group" aria-label="Thumbnail density">
              {(['compact', 'comfortable', 'large'] as const).map((d) => (
                <button
                  key={d}
                  onClick={() => setDensity(d)}
                  aria-pressed={density === d}
                  style={{
                    fontSize: '12px',
                    padding: '2px 6px',
                    background: density === d ? 'var(--color-focus, #2196f3)' : 'var(--color-bg-secondary, #f0f0f0)',
                    color: density === d ? '#fff' : 'var(--color-text)',
                    border: '1px solid var(--color-border)',
                    borderRadius: '3px',
                    cursor: 'pointer',
                    lineHeight: 1,
                  }}
                  title={`${d} density`}
                >
                  {DENSITY_CONFIG[d].label}
                </button>
              ))}
            </div>
          )}
          {selectedFilename && (
            <>
              <button
                onClick={() => onPick(null)}
                aria-label="Clear selection"
                title="Clear selection"
                style={{
                  padding: '2px 6px',
                  fontSize: '11px',
                  borderRadius: '3px',
                  border: '1px solid var(--color-border, #ccc)',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: 'var(--color-text-muted, #666)',
                }}
              >
                ✕
              </button>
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
            </>
          )}
        </div>
      </div>
      <div className="MediaBin" role="listbox" aria-label="Media Bin" onKeyDown={handleKeyDown}>
        {dropError && (
          <div style={{
            padding: 'var(--space-2)',
            margin: 'var(--space-2)',
            backgroundColor: 'var(--color-bg-error, rgba(244, 67, 54, 0.1))',
            border: '1px solid var(--color-error, #f44336)',
            borderRadius: '4px',
            color: 'var(--color-text-error, #f44336)',
            fontSize: '12px',
          }}>
            {dropError}
          </div>
        )}
        {sortedMedia.length === 0 && !dropError && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No media registered. Use "Import Media" to add footage.
          </div>
        )}
        {sortedMedia.map((m) => {
          const duration = formatDuration(m.frame_count, m.frame_rate.num, m.frame_rate.den);
          const resolution = `${m.resolution.width}\u00D7${m.resolution.height}`;
          const dc = DENSITY_CONFIG[density];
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
              style={{ padding: `${dc.pad}px` }}
            >
              <div className="MediaItem-thumb" style={{
                height: `${dc.thumb}px`,
                backgroundImage: getThumbnailSrc(m.id) ? `url("${getThumbnailSrc(m.id)}")` : 'none',
                backgroundSize: 'cover',
                backgroundPosition: 'center'
              }} />
              <div className="MediaItem-title" style={{ fontSize: `${dc.title}px` }}>{m.original_path.split(/[\\/]/).pop()}</div>
              <div className="MediaItem-sub" style={{ fontSize: `${dc.sub}px` }}>
                {duration} · {resolution}{m.has_audio ? ' · 🔊' : ''}
              </div>
              <div className="MediaItem-sub" style={{ fontSize: `${dc.sub}px` }}>
                {m.frame_count} frames · {m.frame_rate.num}/{m.frame_rate.den} fps
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
