import { useState, useEffect } from 'react';
import { listMedia } from '../api/mock';
import type { MediaDescriptor } from '../api/types';

export function MediaBin() {
  const [media, setMedia] = useState<MediaDescriptor[]>([]);
  useEffect(() => {
    listMedia().then(setMedia);
  }, []);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)' }}>Media Bin</div>
      <div className="MediaBin">
        {media.map(m => (
          <div key={m.id} className="MediaItem">
            <div className="MediaItem-thumb" />
            <div className="MediaItem-title">{m.original_path}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
