// New Project dialog: collects the exact command parameters (frame rate,
// width, height) and forwards them to the real project_new command.
import { useState } from 'react';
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

const RESOLUTION_PRESETS = [
  { label: '4K UHD', width: 3840, height: 2160 },
  { label: '1080p', width: 1920, height: 1080 },
  { label: '720p', width: 1280, height: 720 },
  { label: '480p', width: 854, height: 480 },
];

interface NewProjectModalProps {
  busy: boolean;
  onCreate: (frameRate: FrameRate, width: number, height: number) => void;
  onCancel: () => void;
}

export function NewProjectModal({ busy, onCreate, onCancel }: NewProjectModalProps) {
  const [frameRate, setFrameRate] = useState<FrameRate>('30000/1001');
  const [width, setWidth] = useState(3840);
  const [height, setHeight] = useState(2160);
  const invalid =
    !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4294967295 || height > 4294967295;
  return (
    <Modal>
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
        <span>Resolution</span>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {RESOLUTION_PRESETS.map((p) => {
            const active = width === p.width && height === p.height;
            return (
              <button
                key={p.label}
                type="button"
                onClick={() => { setWidth(p.width); setHeight(p.height); }}
                style={{
                  padding: '4px 10px',
                  borderRadius: '4px',
                  border: active ? '1px solid var(--color-primary, #4a9eff)' : '1px solid var(--color-border, #555)',
                  background: active ? 'var(--color-primary-bg, rgba(74,158,255,0.15))' : 'var(--color-surface, #2a2a2a)',
                  color: 'inherit',
                  cursor: 'pointer',
                  fontSize: '0.85em',
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        Width
        <input type="number" value={width} onChange={(e) => setWidth(e.target.valueAsNumber)} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        Height
        <input type="number" value={height} onChange={(e) => setHeight(e.target.valueAsNumber)} />
      </label>
      {invalid && <div style={{ color: 'var(--color-danger)' }}>Width and height must be positive integers.</div>}
      <div className="Modal-actions">
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button primary disabled={busy || invalid} onClick={() => onCreate(frameRate, width, height)}>
          Create
        </Button>
      </div>
    </Modal>
  );
}
