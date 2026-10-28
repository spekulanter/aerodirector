import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { MediaDescriptor, Thumbnail } from '../bindings';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { actionForKey } from './mediaBinKeys';
import { nextMediaIndex } from './mediaBinNav';
import { formatFrameTimecode, parseFrameRate } from '../api/time';
import { nativeApi } from '../api/native';
import { Button } from '../components/Button';
import { sortMedia, type SortMode, type SortOrder } from './mediaBinSort';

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
  onRelinkSuccess?: () => void;
}

function formatDuration(frameCount: number, rateNum: number, rateDen: number): string {
  const rate = parseFrameRate(`${rateNum}/${rateDen}`);
  if (!rate) return '—';
  return formatFrameTimecode(BigInt(Math.max(0, frameCount)), rate);
}

export function MediaBin({ media, thumbnails = [], selectedId, onPick, onRelinkSuccess }: MediaBinProps) {
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const [focusedId, setFocusedId] = useState<string | null>(selectedId ?? (media.length > 0 ? media[0].id : null));
  const prevFocusedId = useRef(focusedId);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [sortMode, setSortMode] = useState<SortMode>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [missingMap, setMissingMap] = useState<Record<string, boolean>>({});
  const [relinkError, setRelinkError] = useState<string | null>(null);
  const [relinkingId, setRelinkingId] = useState<string | null>(null);

  useEffect(() => {
    if (media.length === 0) {
      setMissingMap({});
      return;
    }
    nativeApi.mediaCheckExist().then((map) => {
      setMissingMap(map);
    }).catch(() => {
      setMissingMap({});
    });
  }, [media]);

  const handleRelink = async (mediaId: string) => {
    setRelinkError(null);
    setRelinkingId(mediaId);
    try {
      const paths = await nativeApi.pickMediaPaths();
      if (paths.length === 0) {
        setRelinkingId(null);
        return;
      }
      const newPath = paths[0];
      await nativeApi.mediaRelink(mediaId, newPath);
      const updatedMap = await nativeApi.mediaCheckExist();
      setMissingMap(updatedMap);
      onRelinkSuccess?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes('relink_mismatch')) {
        setRelinkError('File does not match original media identity (frame rate, resolution, duration, or audio must match).');
      } else if (message.includes('probe_failed')) {
        setRelinkError('Failed to probe the selected file. Please choose a valid video file.');
      } else if (message.includes('not_found')) {
        setRelinkError('Selected file not found.');
      } else {
        setRelinkError(message);
      }
    } finally {
      setRelinkingId(null);
    }
  };

  const sortedMedia = useMemo(() => {
    return sortMedia(media, sortMode, sortOrder);
  }, [media, sortMode, sortOrder]);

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
        <span>Media Bin
          {sortedMedia.length > 0 && (
            <span style={{ color: 'var(--color-text-muted)', fontSize: '10px', marginLeft: 'var(--space-2)' }}>
              ↑↓ navigate
            </span>
          )}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2, 8px)' }}>
          {sortedMedia.length > 0 && (
            <>
              <button
                onClick={() => setSortMode(sortMode === 'name' ? 'duration' : 'name')}
                style={{
                  fontSize: '10px',
                  padding: '2px 6px',
                  background: 'var(--color-bg-secondary, #f0f0f0)',
                  border: '1px solid var(--color-border)',
                  borderRadius: '3px',
                  cursor: 'pointer',
                  color: 'var(--color-text)'
                }}
                title={sortMode === 'name' ? 'Zoradené podľa názvu' : 'Zoradené podľa dĺžky'}
              >
                {sortMode === 'name' ? '📝 Názov' : '⏱️ Dĺžka'}
              </button>
              <button
                onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
                style={{
                  fontSize: '10px',
                  padding: '2px 6px',
                  background: 'var(--color-bg-secondary, #f0f0f0)',
                  border: '1px solid var(--color-border)',
                  borderRadius: '3px',
                  cursor: 'pointer',
                  color: 'var(--color-text)'
                }}
                title={sortOrder === 'asc' ? 'Zoradené vzostupne' : 'Zoradené zostupne'}
              >
                {sortOrder === 'asc' ? '↑' : '↓'}
              </button>
            </>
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
      {relinkError && (
        <div style={{
          padding: 'var(--space-2)',
          backgroundColor: 'var(--color-error-bg, #fee)',
          color: 'var(--color-error, #c00)',
          fontSize: '12px',
          borderBottom: '1px solid var(--color-border)'
        }} role="alert">
          {relinkError}
        </div>
      )}
      <div className="MediaBin" role="listbox" aria-label="Media Bin" onKeyDown={handleKeyDown}>
        {sortedMedia.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No media registered. Use "Import Media" to add footage.
          </div>
        )}
        {sortedMedia.map((m) => {
          const duration = formatDuration(m.frame_count, m.frame_rate.num, m.frame_rate.den);
          const resolution = `${m.resolution.width}\u00D7${m.resolution.height}`;
          const isMissing = missingMap[m.id] === false;
          const isRelinking = relinkingId === m.id;
          return (
            <div
              key={m.id}
              ref={(el) => {
                if (el) itemRefs.current.set(m.id, el);
                else itemRefs.current.delete(m.id);
              }}
              className={`MediaItem${selectedId === m.id ? ' selected' : ''}${isMissing ? ' missing' : ''}`}
              role="option"
              aria-selected={selectedId === m.id}
              tabIndex={focusedId === m.id ? 0 : -1}
              onClick={() => { setFocusedId(m.id); onPick(m.id); }}
              title={m.original_path}
              style={isMissing ? { opacity: 0.6 } : undefined}
            >
              <div className="MediaItem-thumb" style={{
                backgroundImage: getThumbnailSrc(m.id) ? `url("${getThumbnailSrc(m.id)}")` : 'none',
                backgroundSize: 'cover',
                backgroundPosition: 'center'
              }} />
              <div className="MediaItem-title">
                {m.original_path.split(/[\\/]/).pop()}
                {isMissing && <span style={{ color: 'var(--color-error, #c00)', marginLeft: 'var(--space-1)', fontSize: '10px' }}>⚠ MISSING</span>}
              </div>
              <div className="MediaItem-sub">
                {duration} · {resolution}{m.has_audio ? ' · 🔊' : ''}
              </div>
              <div className="MediaItem-sub">
                {m.frame_count} frames · {m.frame_rate.num}/{m.frame_rate.den} fps
              </div>
              {isMissing && (
                <Button
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleRelink(m.id);
                  }}
                  disabled={isRelinking}
                  style={{ marginTop: 'var(--space-1)', fontSize: '11px', padding: '2px 6px' }}
                >
                  {isRelinking ? 'Relinking...' : 'Relink'}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
