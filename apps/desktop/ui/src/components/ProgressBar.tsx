import { clampProgress } from './clampProgress';

interface ProgressBarProps {
  progress: number;
}

export function ProgressBar({ progress }: ProgressBarProps) {
  const clamped = clampProgress(progress);
  const rounded = Math.round(clamped);
  return (
    <div
      role="progressbar"
      aria-valuenow={rounded}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`Progress: ${rounded}%`}
      title={`${rounded}%`}
      style={{ width: '100%', background: '#333', height: '10px', borderRadius: 'var(--radius-sm)' }}
    >
      <div style={{
        width: `${clamped}%`,
        background: 'var(--color-primary)',
        height: '100%',
        borderRadius: 'var(--radius-sm)',
        transition: 'width 0.3s ease',
      }}></div>
    </div>
  );
}
