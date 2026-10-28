import { useState } from 'react';
import { useProject } from '../project/store';
import type { TimelineTitleClip } from '../bindings';

interface TitleCardEditorProps {
  titleClips: TimelineTitleClip[];
  disabled?: boolean;
}

export function TitleCardEditor({ titleClips, disabled }: TitleCardEditorProps) {
  const { state, applyEdit } = useProject();
  const [text, setText] = useState('My Title');
  const existing = titleClips[0] ?? null;

  const handleAdd = async () => {
    if (!state || !text.trim() || disabled) return;
    const revision = state.revision.revision;
    if (existing) {
      await applyEdit(revision, {
        type: 'set_title_text',
        clip_id: existing.clip_id,
        text: text.trim(),
      });
    } else {
      const durationFlicks = 5 * 705_600_000;
      const clipId = `clp_${Date.now().toString(16).padStart(16, '0')}`;
      await applyEdit(revision, {
        type: 'add_title',
        clip_id: clipId,
        text: text.trim(),
        at: 0,
        duration: durationFlicks,
      });
    }
  };

  const handleDelete = async () => {
    if (!state || !existing || disabled) return;
    await applyEdit(state.revision.revision, {
      type: 'delete',
      clip_id: existing.clip_id,
    });
  };

  return (
    <div className="TitleCardEditor" style={{ padding: '8px', borderTop: '1px solid #333', fontSize: '12px' }}>
      <div style={{ fontWeight: 600, marginBottom: '4px' }}>Title Overlay</div>
      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Enter title text..."
          disabled={disabled}
          style={{
            flex: 1,
            padding: '4px 6px',
            fontSize: '12px',
            border: '1px solid #555',
            borderRadius: '3px',
            background: '#1e1e1e',
            color: '#eee',
          }}
          aria-label="Title text"
        />
        <button
          onClick={handleAdd}
          disabled={disabled || !text.trim()}
          style={{
            padding: '4px 8px',
            fontSize: '11px',
            border: '1px solid #555',
            borderRadius: '3px',
            background: existing ? '#2a6e2a' : '#1a5a8a',
            color: '#fff',
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
          title={existing ? 'Update title text' : 'Add title overlay (5s at start)'}
        >
          {existing ? 'Update' : 'Add'}
        </button>
        {existing && (
          <button
            onClick={handleDelete}
            disabled={disabled}
            style={{
              padding: '4px 8px',
              fontSize: '11px',
              border: '1px solid #555',
              borderRadius: '3px',
              background: '#6e2a2a',
              color: '#fff',
              cursor: disabled ? 'not-allowed' : 'pointer',
            }}
            title="Remove title overlay"
          >
            ✕
          </button>
        )}
      </div>
      {existing && (
        <div style={{ marginTop: '4px', color: '#888', fontSize: '11px' }}>
          Active: "{existing.text}" ({existing.clip_id})
        </div>
      )}
    </div>
  );
}
