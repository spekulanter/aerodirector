// New Project dialog: collects the exact command parameters (frame rate,
// width, height) and forwards them to the real project_new command.
import { useState } from 'react';
import type { FrameRate } from '../bindings';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { computeAspectRatio } from './aspectRatio';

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
  { label: '8K (7680×4320)', width: 7680, height: 4320 },
  { label: '5K (5120×2880)', width: 5120, height: 2880 },
  { label: '4K (3840×2160)', width: 3840, height: 2160 },
  { label: '2K (2560×1440)', width: 2560, height: 1440 },
  { label: '1080p (1920×1080)', width: 1920, height: 1080 },
  { label: '720p (1280×720)', width: 1280, height: 720 },
  { label: '4K Vertical (2160×3840)', width: 2160, height: 3840 },
  { label: '1080p Vertical (1080×1920)', width: 1080, height: 1920 },
  { label: '720p Vertical (720×1280)', width: 720, height: 1280 },
];

function findResolutionLabel(w: number, h: number): string | null {
  const match = RESOLUTION_PRESETS.find((p) => p.width === w && p.height === h);
  return match ? match.label : null;
}

interface AspectRatioPreset {
  label: string;
  width: number;
  height: number;
}

const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  { label: '16:9 Landscape', width: 1920, height: 1080 },
  { label: '9:16 Vertical', width: 1080, height: 1920 },
  { label: '1:1 Square', width: 1080, height: 1080 },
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
        {(() => {
          const label = findResolutionLabel(width, height);
          return label ? (
            <div style={{ fontSize: '0.85em', color: 'var(--color-text-muted)', marginTop: '4px' }}>
              Selected: {label}
            </div>
          ) : (
            <div style={{ fontSize: '0.85em', color: 'var(--color-text-muted)', marginTop: '4px' }}>
              Custom: {width}×{height}
            </div>
          );
        })()}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <span style={{ fontSize: '0.9em', color: 'var(--color-text-muted)' }}>Aspect ratio</span>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {ASPECT_RATIO_PRESETS.map((preset) => (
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
      {!invalid && (() => {
        const ratio = computeAspectRatio(width, height);
        return ratio ? (
          <div style={{ fontSize: '0.85em', color: 'var(--color-text-muted)' }}>
            Aspect ratio: {ratio}
          </div>
        ) : null;
      })()}
      <div className="Modal-actions">
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button primary disabled={busy || invalid} onClick={() => onCreate(frameRate, width, height)}>
          Create
        </Button>
      </div>
    </Modal>
  );
}
