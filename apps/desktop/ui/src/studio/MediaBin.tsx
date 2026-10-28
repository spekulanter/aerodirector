import type { MediaDescriptor, Thumbnail } from '../bindings.ts';
import { isTauriEnvironment } from '../env.ts';
import { convertFileSrc } from '@tauri-apps/api/core';
import React, { useState, useMemo } from 'react';
import { Button } from '../components/Button.tsx';
import { computeSelectedDurationFlicks, formatDurationFromFlicks } from './selectedDurationModel.ts';

interface MediaBinProps {
  media: MediaDescriptor[];
  thumbnails?: Thumbnail[];
  selectedIds: Set<string>;
  onPick: (id: string, event: { shiftKey: boolean; ctrlKey: boolean; rangeIds?: string[] }) => void;
  onAppendSelected?: () => void;
  busy?: boolean;
}

export function MediaBin({ media, thumbnails = [], selectedIds, onPick, onAppendSelected, busy }: MediaBinProps) {
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);

  const selectedDuration = useMemo(() => {
    const flicks = computeSelectedDurationFlicks(selectedIds, media);
    return formatDurationFromFlicks(flicks);
  }, [selectedIds, media]);

  const getThumbnailSrc = (mediaId: string) => {
    const thumb = thumbnails.find(t => t.media_id === mediaId);
    if (!thumb) return undefined;
    if (isTauriEnvironment()) {
      return convertFileSrc(thumb.path);
    }
    return thumb.path; // mock or relative path
  };

  const handleClick = (id: string, event: React.MouseEvent) => {
    if (event.shiftKey && lastClickedId !== null) {
      const lastIndex = media.findIndex(m => m.id === lastClickedId);
      const currentIndex = media.findIndex(m => m.id === id);
      if (lastIndex !== -1 && currentIndex !== -1) {
        const start = Math.min(lastIndex, currentIndex);
        const end = Math.max(lastIndex, currentIndex);
        const rangeIds = media.slice(start, end + 1).map(m => m.id);
        onPick(id, { shiftKey: true, ctrlKey: false, rangeIds });
      }
    } else if (event.ctrlKey || event.metaKey) {
      onPick(id, { shiftKey: false, ctrlKey: true });
    } else {
      onPick(id, { shiftKey: false, ctrlKey: false });
    }
    setLastClickedId(id);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <span>Media Bin</span>
          {selectedIds.size > 0 && (
            <span
              data-testid="selection-summary"
              role="status"
              aria-label={`${selectedIds.size} selected, duration ${selectedDuration}`}
              style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}
            >
              ({selectedIds.size} selected · {selectedDuration})
            </span>
          )}
          {selectedIds.size > 0 && onAppendSelected && (
            <Button onClick={onAppendSelected} disabled={busy} style={{ fontSize: '11px', padding: '2px 6px' }}>
              Append to Timeline
            </Button>
          )}
        </div>
        {selectedIds.size > 0 && (
          <div style={{ fontSize: '11px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
            <kbd>Shift</kbd>+click range · <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+click toggle
          </div>
        )}
      </div>
      <div className="MediaBin">
        {media.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No media registered. Import wiring arrives with A0.4b.
          </div>
        )}
        {media.map((m) => (
          <div
            key={m.id}
            className={`MediaItem${selectedIds.has(m.id) ? ' selected' : ''}`}
            onClick={(e) => handleClick(m.id, e)}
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
