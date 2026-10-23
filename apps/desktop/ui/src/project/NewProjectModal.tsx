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

interface FrameRatePreset {
  label: string;
  value: FrameRate;
}

const RESOLUTION_PRESETS: ResolutionPreset[] = [
  { label: '4K (3840×2160)', width: 3840, height: 2160 },
  { label: '1080p (1920×1080)', width: 1920, height: 1080 },
  { label: '720p (1280×720)', width: 1280, height: 720 },
];

const FRAME_RATE_PRESETS: FrameRatePreset[] = [
  { label: '23.976', value: '24000/1001' },
  { label: '24', value: '24/1' },
  { label: '25', value: '25/1' },
  { label: '29.97', value: '30000/1001' },
  { label: '30', value: '30/1' },
  { label: '59.94', value: '60000/1001' },
  { label: '60', value: '60/1' },
];

export function NewProjectModal({ busy, onCreate, onCancel }: NewProjectModalProps) {
  const [frameRate, setFrameRate] = useState<FrameRate>('30000/1001');
  const [width, setWidth] = useState(3840);
  const [height, setHeight] = useState(2160);
  const invalid =
    !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4294967295 || height > 4294967295;
  return (
    <Modal>
      <h2>New Project</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span style={{ fontSize: '0.9em', color: 'var(--color-text-muted)' }}>Frame rate preset</span>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {FRAME_RATE_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              aria-pressed={frameRate === preset.value}
              onClick={() => setFrameRate(preset.value)}
              style={{
                padding: '6px 12px',
                border: '1px solid var(--color-border)',
                borderRadius: '4px',
                background: frameRate === preset.value ? 'var(--color-primary)' : 'var(--color-bg-secondary)',
                color: frameRate === preset.value ? 'white' : 'var(--color-text)',
                cursor: 'pointer',
                fontSize: '0.85em',
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        Frame rate (custom)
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
