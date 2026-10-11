import type { MediaDescriptor, Thumbnail } from '../bindings';
import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';

interface MediaBinProps {
  media: MediaDescriptor[];
  thumbnails?: Thumbnail[];
  selectedId: string | null;
  onPick: (id: string) => void;
}

export function MediaBin({ media, thumbnails = [], selectedId, onPick }: MediaBinProps) {
  const getThumbnailSrc = (mediaId: string) => {
    const thumb = thumbnails.find(t => t.media_id === mediaId);
    if (!thumb) return undefined;
    if (isTauriEnvironment()) {
      return convertFileSrc(thumb.path);
    }
    return thumb.path; // mock or relative path
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)' }}>Media Bin</div>
      <div className="MediaBin">
        {media.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No media registered. Use "Import Media" to add footage.
          </div>
        )}
        {media.map((m) => (
          <div
            key={m.id}
            className={`MediaItem${selectedId === m.id ? ' selected' : ''}`}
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
