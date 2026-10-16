import { clampProgress } from './clampProgress';

interface ProgressBarProps {
  progress: number;
  label?: string;
}

export function ProgressBar({ progress, label }: ProgressBarProps) {
  const clamped = clampProgress(progress);
  const intValue = Math.round(clamped);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={intValue}
      aria-label={label}
      style={{ width: '100%', background: '#333', height: '10px' }}
    >
      <div style={{ width: `${clamped}%`, background: 'var(--color-primary)', height: '100%' }}></div>
    </div>
  );
}
