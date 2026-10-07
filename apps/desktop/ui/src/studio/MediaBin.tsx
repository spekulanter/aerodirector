import type { MediaDescriptor } from '../bindings';

interface MediaBinProps {
  media: MediaDescriptor[];
  selectedId: string | null;
  onPick: (id: string) => void;
}

export function MediaBin({ media, selectedId, onPick }: MediaBinProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)' }}>Media Bin</div>
      <div className="MediaBin">
        {media.length === 0 && (
          <div style={{ color: 'var(--color-text-muted)', fontSize: '12px', padding: 'var(--space-2)' }}>
            No media registered. Import wiring arrives with A0.4b.
          </div>
        )}
        {media.map((m) => (
          <div
            key={m.id}
            className={`MediaItem${selectedId === m.id ? ' selected' : ''}`}
            onClick={() => onPick(m.id)}
            title={m.original_path}
          >
            <div className="MediaItem-thumb" />
            <div className="MediaItem-title">{m.original_path.split(/[\\/]/).pop()}</div>
            <div className="MediaItem-sub">{m.frame_count} frames · {m.frame_rate.num}/{m.frame_rate.den} fps</div>
          </div>
        ))}
      </div>
    </div>
  );
}
