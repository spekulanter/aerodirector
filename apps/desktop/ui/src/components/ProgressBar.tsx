interface ProgressBarProps {
  progress: number;
}

export function ProgressBar({ progress }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));

  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${clamped}% complete`}
      style={{ width: '100%', background: '#333', height: '10px', position: 'relative' }}
    >
      <div style={{ width: `${clamped}%`, background: 'var(--color-primary)', height: '100%' }} />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          right: 4,
          top: -1,
          fontSize: '9px',
          lineHeight: '12px',
          color: 'var(--color-text-muted, #aaa)',
          fontFamily: 'monospace',
        }}
      >
        {clamped}%
      </span>
    </div>
  );
}
