import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const containerStyle: React.CSSProperties = {
  position: 'fixed',
  bottom: 8,
  right: 12,
  fontSize: 11,
  fontFamily: 'monospace',
  color: '#6b7a8d',
  background: 'rgba(16, 21, 29, 0.85)',
  padding: '2px 8px',
  borderRadius: 4,
  pointerEvents: 'none',
  userSelect: 'none',
  zIndex: 9999,
};

export function SessionTimer() {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const container = document.getElementById('session-timer-root');
  if (!container) return null;

  return createPortal(
    <div style={containerStyle} aria-label={`Session duration ${formatElapsed(elapsed)}`}>
      {formatElapsed(elapsed)}
    </div>,
    container,
  );
}
