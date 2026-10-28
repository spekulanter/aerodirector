import { useState } from 'react';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { CommandError } from '../api/adapter';
import { isTauriEnvironment } from '../env';
import type { SrtImportReport, TimelineTitleClip } from '../bindings';
import { describeSrtImport, formatCaptionTime } from './subtitleModel';

interface SubtitleImportProps {
  titleClips: TimelineTitleClip[];
  disabled?: boolean;
}

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

const box = { padding: '8px', borderTop: '1px solid #333', fontSize: '12px' } as const;

export function SubtitleImport({ titleClips, disabled }: SubtitleImportProps) {
  const { state, edit, refresh } = useProject();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [importing, setImporting] = useState(false);
  const native = isTauriEnvironment();

  const handleImport = async () => {
    if (!state || disabled || importing) return;
    setFeedback(null);
    setImporting(true);
    try {
      const path = await nativeApi.pickSrtPath();
      if (path === null) return;
      const result = await nativeApi.importSrt(state.revision.revision, path);
      await refresh();
      setFeedback({ kind: 'ok', text: describeSrtImport(result.report as SrtImportReport) });
    } catch (error) {
      const text =
        error instanceof CommandError && error.code === 'invalid_srt'
          ? `Could not import subtitles: ${error.message}`
          : error instanceof Error
            ? error.message
            : String(error);
      setFeedback({ kind: 'error', text });
    } finally {
      setImporting(false);
    }
  };

  const commitText = (clip: TimelineTitleClip, text: string) => {
    const trimmed = text.trim();
    if (!trimmed || trimmed === clip.text) return;
    void edit({ type: 'set_title_text', clip_id: clip.clip_id, text: trimmed });
  };

  return (
    <div className="SubtitleImport" style={box}>
      <div style={{ fontWeight: 600, marginBottom: '4px' }}>Subtitles</div>
      <button
        onClick={() => void handleImport()}
        disabled={disabled || importing || !native}
        title={native ? 'Import an .srt file as timed captions on the title track' : 'Available in the desktop app'}
        style={{ padding: '4px 8px', fontSize: '11px' }}
      >
        {importing ? 'Importing…' : 'Import .srt…'}
      </button>
      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          style={{ marginTop: '4px', color: feedback.kind === 'error' ? '#e07070' : '#8c8' }}
        >
          {feedback.text}
        </div>
      )}
      {titleClips.length > 1 && (
        <ul aria-label="Captions" style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, maxHeight: '180px', overflowY: 'auto' }}>
          {titleClips.map((clip) => (
            <li key={clip.clip_id} style={{ marginBottom: '4px' }}>
              <div style={{ color: '#888', fontSize: '11px' }}>
                {formatCaptionTime(clip.sequence_start)} – {formatCaptionTime(clip.sequence_start + clip.duration)}
              </div>
              <textarea
                defaultValue={clip.text}
                rows={clip.text.split('\n').length}
                disabled={disabled}
                aria-label={`Caption at ${formatCaptionTime(clip.sequence_start)}`}
                onBlur={(e) => commitText(clip, e.target.value)}
                style={{ width: '100%', fontSize: '12px', background: '#1e1e1e', color: '#eee', border: '1px solid #555', borderRadius: '3px', resize: 'none', boxSizing: 'border-box' }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
