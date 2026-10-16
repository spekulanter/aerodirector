import { clampProgress } from './clampProgress';

interface ProgressBarProps {
  progress: number;
}

export function ProgressBar({ progress }: ProgressBarProps) {
  const clamped = clampProgress(progress);
  return (
    <div style={{ width: '100%', background: '#333', height: '10px' }}>
      <div style={{ width: `${clamped}%`, background: 'var(--color-primary)', height: '100%' }}></div>
    </div>
  );
}
