import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { MediaDescriptor, Thumbnail } from '../bindings';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { actionForKey } from './mediaBinKeys';

interface MediaBinProps {
  media: MediaDescriptor[];
  thumbnails?: Thumbnail[];
  selectedId: string | null;
  onPick: (id: string) => void;
}

export function MediaBin({ media, thumbnails = [], selectedId, onPick }: MediaBinProps) {
  const itemRefs = useRef(new Map<string, HTMLDivElement>());
  const [focusedId, setFocusedId] = useState<string | null>(selectedId ?? (media.length > 0 ? media[0].id : null));
  const prevFocusedId = useRef(focusedId);

  useEffect(() => {
    if (focusedId && focusedId !== prevFocusedId.current) {
      itemRefs.current.get(focusedId)?.focus();
    }
    prevFocusedId.current = focusedId;
  }, [focusedId]);

  const getThumbnailSrc = (mediaId: string) => {
    const thumb = thumbnails.find(t => t.media_id === mediaId);
    if (!thumb) return undefined;
    if (isTauriEnvironment()) {
      return convertFileSrc(thumb.path);
    }
    return thumb.path;
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const action = actionForKey(e);
    if (action.kind === 'ignore') return;

    if (action.kind === 'activate') {
      if (selectedId) onPick(selectedId);
      return;
    }

    const currentIndex = selectedId ? media.findIndex(m => m.id === selectedId) : -1;
    const nextIndex = currentIndex === -1
      ? (action.direction === 1 ? 0 : media.length - 1)
      : Math.max(0, Math.min(media.length - 1, currentIndex + action.direction));
    if (nextIndex >= 0 && nextIndex < media.length) {
      const nextId = media[nextIndex].id;
      setFocusedId(nextId);
      onPick(nextId);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)' }}>Media Bin</div>
      <div className="MediaBin" role="listbox" aria-label="Media Bin" onKeyDown={handleKeyDown}>
        {media.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No media registered. Use "Import Media" to add footage.
          </div>
        )}
        {media.map((m) => (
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
            onClick={() => onPick(m.id)}
            title={m.original_path}
          >
            <div className="MediaItem-thumb" style={{
              backgroundImage: getThumbnailSrc(m.id) ? `url("${getThumbnailSrc(m.id)}")` : 'none',
              backgroundSize: 'cover',
              backgroundPosition: 'center'
            }} />
            <div className="MediaItem-title">{m.original_path.split(/[\\/]/).pop()}</div>
            <div className="MediaItem-sub">{m.frame_count} frames · {m.frame_rate.num}/{m.frame_rate.den} fps</div>
          </div>
        ))}
      </div>
    </div>
  );
}
