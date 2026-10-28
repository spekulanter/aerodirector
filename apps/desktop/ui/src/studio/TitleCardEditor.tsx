import { useState } from 'react';
import { useProject } from '../project/store';
import type { TimelineTitleClip, TitleStyle, TitleAlignX, TitleAlignY } from '../bindings';

interface TitleCardEditorProps {
  titleClips: TimelineTitleClip[];
  disabled?: boolean;
}

const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 200;
const COLOR_RE = /^[A-Za-z0-9]{1,32}$/;

const ALIGN_X_OPTIONS: { value: TitleAlignX; label: string }[] = [
  { value: 'left', label: '← Left' },
  { value: 'center', label: '↔ Center' },
  { value: 'right', label: 'Right →' },
];

const ALIGN_Y_OPTIONS: { value: TitleAlignY; label: string }[] = [
  { value: 'top', label: '↑ Top' },
  { value: 'center', label: '↕ Center' },
  { value: 'bottom', label: '↓ Bottom' },
];

function clampFontSize(v: number): number {
  if (!Number.isFinite(v)) return 48;
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(v)));
}

function sanitizeColor(raw: string): string {
  const stripped = raw.replace(/^#/, '');
  return COLOR_RE.test(stripped) ? stripped : 'white';
}

function previewPositionStyle(alignX: TitleAlignX, alignY: TitleAlignY): React.CSSProperties {
  const justify: Record<TitleAlignX, string> = {
    left: 'flex-start',
    center: 'center',
    right: 'flex-end',
  };
  const align: Record<TitleAlignY, string> = {
    top: 'flex-start',
    center: 'center',
    bottom: 'flex-end',
  };
  return {
    display: 'flex',
    justifyContent: justify[alignX],
    alignItems: align[alignY],
    padding: '8px',
  };
}

export function TitleCardEditor({ titleClips, disabled }: TitleCardEditorProps) {
  const { state, edit } = useProject();
  const [text, setText] = useState('My Title');
  const [fontSize, setFontSize] = useState(48);
  const [color, setColor] = useState('white');
  const [alignX, setAlignX] = useState<TitleAlignX>('center');
  const [alignY, setAlignY] = useState<TitleAlignY>('center');
  const existing = titleClips[0] ?? null;

  const currentStyle: TitleStyle = existing
    ? existing.style
    : { font_size: fontSize, color, align_x: alignX, align_y: alignY };

  const handleAdd = async () => {
    if (!state || !text.trim() || disabled) return;
    if (existing) {
      await edit({
        type: 'set_title_text',
        clip_id: existing.clip_id,
        text: text.trim(),
      });
    } else {
      const durationFlicks = 5 * 705_600_000;
      const clipId = `clp_${Date.now().toString(16).padStart(16, '0')}`;
      await edit({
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
    await edit({
      type: 'delete',
      clip_id: existing.clip_id,
    });
  };

  const handleStyleApply = async () => {
    if (!state || !existing || disabled) return;
    const validated: TitleStyle = {
      font_size: clampFontSize(fontSize),
      color: sanitizeColor(color),
      align_x: alignX,
      align_y: alignY,
    };
    await edit({
      type: 'set_title_style',
      clip_id: existing.clip_id,
      style: validated,
    });
  };

  const styleChanged = existing && (
    currentStyle.font_size !== clampFontSize(fontSize) ||
    currentStyle.color !== sanitizeColor(color) ||
    currentStyle.align_x !== alignX ||
    currentStyle.align_y !== alignY
  );

  const inputStyle: React.CSSProperties = {
    padding: '4px 6px',
    fontSize: '12px',
    border: '1px solid #555',
    borderRadius: '3px',
    background: '#1e1e1e',
    color: '#eee',
  };

  const btnStyle = (bg: string): React.CSSProperties => ({
    padding: '4px 8px',
    fontSize: '11px',
    border: '1px solid #555',
    borderRadius: '3px',
    background: bg,
    color: '#fff',
    cursor: disabled ? 'not-allowed' : 'pointer',
  });

  return (
    <div className="TitleCardEditor" style={{ padding: '8px', borderTop: '1px solid #333', fontSize: '12px' }}>
      <div style={{ fontWeight: 600, marginBottom: '4px' }}>Title Overlay</div>

      {/* Text input row */}
      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Enter title text..."
          disabled={disabled}
          style={{ ...inputStyle, flex: 1 }}
          aria-label="Title text"
        />
        <button
          onClick={handleAdd}
          disabled={disabled || !text.trim()}
          style={btnStyle(existing ? '#2a6e2a' : '#1a5a8a')}
          title={existing ? 'Update title text' : 'Add title overlay (5s at start)'}
        >
          {existing ? 'Update' : 'Add'}
        </button>
        {existing && (
          <button
            onClick={handleDelete}
            disabled={disabled}
            style={btnStyle('#6e2a2a')}
            title="Remove title overlay"
          >
            ✕
          </button>
        )}
      </div>

      {/* Style controls — only shown when a title clip exists */}
      {existing && (
        <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {/* Font size */}
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <label htmlFor="title-font-size" style={{ width: '60px', color: '#aaa' }}>
              Size
            </label>
            <input
              id="title-font-size"
              type="number"
              min={FONT_SIZE_MIN}
              max={FONT_SIZE_MAX}
              value={fontSize}
              onChange={(e) => setFontSize(clampFontSize(Number(e.target.value)))}
              disabled={disabled}
              style={{ ...inputStyle, width: '60px' }}
              aria-label="Font size"
            />
            <span style={{ color: '#888', fontSize: '11px' }}>
              ({FONT_SIZE_MIN}–{FONT_SIZE_MAX}px)
            </span>
          </div>

          {/* Color */}
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <label htmlFor="title-color" style={{ width: '60px', color: '#aaa' }}>
              Color
            </label>
            <input
              id="title-color"
              type="text"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              placeholder="white or FF0000"
              disabled={disabled}
              style={{ ...inputStyle, width: '120px' }}
              aria-label="Font color"
            />
            <div
              style={{
                width: '20px',
                height: '20px',
                border: '1px solid #555',
                borderRadius: '2px',
                background: `#${sanitizeColor(color) === 'white' ? 'ffffff' : sanitizeColor(color)}`,
              }}
              aria-label="Color preview"
            />
          </div>

          {/* Horizontal alignment */}
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <span style={{ width: '60px', color: '#aaa' }}>H-Align</span>
            {ALIGN_X_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setAlignX(opt.value)}
                disabled={disabled}
                style={btnStyle(
                  (existing ? currentStyle.align_x : alignX) === opt.value ? '#2a5a8a' : '#333'
                )}
                aria-label={`Align ${opt.value}`}
                aria-pressed={(existing ? currentStyle.align_x : alignX) === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Vertical alignment */}
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <span style={{ width: '60px', color: '#aaa' }}>V-Align</span>
            {ALIGN_Y_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setAlignY(opt.value)}
                disabled={disabled}
                style={btnStyle(
                  (existing ? currentStyle.align_y : alignY) === opt.value ? '#2a5a8a' : '#333'
                )}
                aria-label={`Align ${opt.value}`}
                aria-pressed={(existing ? currentStyle.align_y : alignY) === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Apply style button */}
          <button
            onClick={handleStyleApply}
            disabled={disabled || !styleChanged}
            style={btnStyle(styleChanged ? '#1a5a8a' : '#444')}
            title="Apply style changes to title overlay"
          >
            Apply Style
          </button>
        </div>
      )}

      {/* Preview box */}
      {existing && (
        <div
          style={{
            marginTop: '6px',
            height: '60px',
            border: '1px solid #444',
            borderRadius: '3px',
            background: '#111',
            ...previewPositionStyle(currentStyle.align_x, currentStyle.align_y),
          }}
          aria-label="Title preview"
        >
          <span
            style={{
              fontSize: `${Math.min(currentStyle.font_size, 28)}px`,
              color: `#${currentStyle.color === 'white' ? 'fff' : currentStyle.color}`,
              fontWeight: 600,
              lineHeight: 1,
            }}
          >
            {existing.text}
          </span>
        </div>
      )}

      {existing && (
        <div style={{ marginTop: '4px', color: '#888', fontSize: '11px' }}>
          Active: "{existing.text}" ({existing.clip_id})
        </div>
      )}
    </div>
  );
}
