import { clampProgress } from './clampProgress';
import { progressBarAria } from './progressBarAria';

interface ProgressBarProps {
  progress: number;
  label?: string;
}

export function ProgressBar({ progress, label }: ProgressBarProps) {
  const clamped = clampProgress(progress);
  const aria = progressBarAria(progress, label);
  return (
    <div
      {...aria}
      style={{ width: '100%', background: '#333', height: '10px' }}
    >
      <div style={{ width: `${clamped}%`, background: 'var(--color-primary)', height: '100%' }}></div>
    </div>
  );
}
