import { useState } from 'react';
import type { MediaDescriptor, Thumbnail } from '../bindings';
import { isTauriEnvironment } from '../env';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';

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
}

export function MediaBin({ media, thumbnails = [], selectedId, onPick }: MediaBinProps) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [revealStatus, setRevealStatus] = useState<'idle' | 'revealed' | 'failed'>('idle');

  const selectedMedia = selectedId ? media.find(m => m.id === selectedId) : null;
  const selectedFilename = selectedMedia ? selectedMedia.original_path.split(/[\\/]/).pop() ?? '' : '';
  const selectedFullPath = selectedMedia ? selectedMedia.original_path : '';

  const handleCopyFilename = async () => {
    if (!selectedFilename) return;
    const result = await copyFilenameToClipboard(selectedFilename);
    setCopyStatus(result.ok ? 'copied' : 'failed');
    setTimeout(() => setCopyStatus('idle'), 2000);
  };

  const handleRevealSource = async () => {
    if (!selectedFullPath || !isTauriEnvironment()) return;
    try {
      await invoke('reveal_source_file', { path: selectedFullPath });
      setRevealStatus('revealed');
    } catch {
      setRevealStatus('failed');
    }
    setTimeout(() => setRevealStatus('idle'), 2000);
  };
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
      <div style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span>Media Bin</span>
        {selectedFilename && (
          <div style={{ display: 'flex', gap: '4px' }}>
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
            {isTauriEnvironment() && (
              <button
                onClick={handleRevealSource}
                aria-label="Reveal selected clip source file in file manager"
                aria-live="polite"
                style={{
                  padding: '2px 6px',
                  fontSize: '11px',
                  borderRadius: '3px',
                  border: '1px solid var(--color-border, #ccc)',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: revealStatus === 'revealed' ? 'var(--color-text-success, #4caf50)'
                    : revealStatus === 'failed' ? 'var(--color-text-error, #f44336)'
                    : 'var(--color-text-muted, #666)',
                }}
              >
                {revealStatus === 'revealed' ? '✓ Revealed' : revealStatus === 'failed' ? '✗ Failed' : 'Reveal'}
              </button>
            )}
          </div>
        )}
      </div>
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
