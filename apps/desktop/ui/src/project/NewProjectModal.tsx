// New Project dialog: collects the exact command parameters (frame rate,
// width, height) and forwards them to the real project_new command.
import { useState, useEffect, useRef } from 'react';
import type { FrameRate } from '../bindings';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';

export const FRAME_RATES: FrameRate[] = [
  '24000/1001',
  '24/1',
  '25/1',
  '30000/1001',
  '30/1',
  '48/1',
  '50/1',
  '60000/1001',
  '60/1',
  '100/1',
  '120000/1001',
  '120/1',
  '240/1',
];

const FRAME_RATE_LABELS: Record<FrameRate, string> = {
  '24000/1001': '23.976 (24000/1001)',
  '24/1': '24',
  '25/1': '25',
  '30000/1001': '29.97 (30000/1001)',
  '30/1': '30',
  '48/1': '48',
  '50/1': '50',
  '60000/1001': '59.94 (60000/1001)',
  '60/1': '60',
  '100/1': '100',
  '120000/1001': '119.88 (120000/1001)',
  '120/1': '120',
  '240/1': '240',
};

interface NewProjectModalProps {
  busy: boolean;
  onCreate: (frameRate: FrameRate, width: number, height: number) => void;
  onCancel: () => void;
}

interface ResolutionPreset {
  label: string;
  width: number;
  height: number;
}

const RESOLUTION_PRESETS: ResolutionPreset[] = [
  { label: '4K (3840×2160)', width: 3840, height: 2160 },
  { label: '1080p (1920×1080)', width: 1920, height: 1080 },
  { label: '720p (1280×720)', width: 1280, height: 720 },
];

export function NewProjectModal({ busy, onCreate, onCancel }: NewProjectModalProps) {
  const [frameRate, setFrameRate] = useState<FrameRate>('30000/1001');
  const [width, setWidth] = useState(3840);
  const [height, setHeight] = useState(2160);
  const dialogRef = useRef<HTMLDivElement>(null);
  const invalid =
    !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4294967295 || height > 4294967295;

  useEffect(() => {
    const container = dialogRef.current;
    if (!container) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || busy || invalid) return;
      const target = e.target as HTMLElement;
      const tag = target.tagName;
      if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (tag === 'INPUT' && (target as HTMLInputElement).type !== 'number') return;
      if (target.closest('form')) return;
      e.preventDefault();
      onCreate(frameRate, width, height);
    };
    container.addEventListener('keydown', handleKeyDown);
    return () => container.removeEventListener('keydown', handleKeyDown);
  }, [busy, invalid, frameRate, width, height, onCreate]);

  return (
    <Modal onClose={busy ? undefined : onCancel}>
      <div ref={dialogRef}>
      <h2>New Project</h2>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        Frame rate
        <select value={frameRate} onChange={(e) => setFrameRate(e.target.value as FrameRate)}>
          {FRAME_RATES.map((f) => (
            <option key={f} value={f}>
              {FRAME_RATE_LABELS[f]}
            </option>
          ))}
        </select>
      </label>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span style={{ fontSize: '0.9em', color: 'var(--color-text-muted)' }}>Resolution preset</span>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {RESOLUTION_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setWidth(preset.width);
                setHeight(preset.height);
              }}
              style={{
                padding: '6px 12px',
                border: '1px solid var(--color-border)',
                borderRadius: '4px',
                background: width === preset.width && height === preset.height ? 'var(--color-primary)' : 'var(--color-bg-secondary)',
                color: width === preset.width && height === preset.height ? 'white' : 'var(--color-text)',
                cursor: 'pointer',
                fontSize: '0.85em',
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
          Width
          <input type="number" min={1} step={1} value={width} onChange={(e) => setWidth(e.target.valueAsNumber)} />
        </label>
        <button
          type="button"
          onClick={() => {
            const w = width;
            setWidth(height);
            setHeight(w);
          }}
          style={{
            padding: '8px 12px',
            border: '1px solid var(--color-border)',
            borderRadius: '4px',
            background: 'var(--color-bg-secondary)',
            color: 'var(--color-text)',
            cursor: 'pointer',
            fontSize: '1.2em',
            lineHeight: 1,
            marginBottom: '2px',
          }}
          title="Swap width and height"
          aria-label="Swap width and height"
        >
          ⇄
        </button>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
          Height
          <input type="number" min={1} step={1} value={height} onChange={(e) => setHeight(e.target.valueAsNumber)} />
        </label>
      </div>
      {invalid && <div style={{ color: 'var(--color-danger)' }}>Width and height must be positive integers.</div>}
      <div className="Modal-actions">
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button primary disabled={busy || invalid} onClick={() => onCreate(frameRate, width, height)}>
          Create
        </Button>
      </div>
      </div>
    </Modal>
  );
}
