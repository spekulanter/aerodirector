interface ProgressBarProps {
  progress: number;
}

export function ProgressBar({ progress }: ProgressBarProps) {
  return (
    <div style={{ width: '100%', background: '#333', height: '10px' }}>
      <div style={{ width: `${progress}%`, background: 'var(--color-primary)', height: '100%' }}></div>
    </div>
  );
}
