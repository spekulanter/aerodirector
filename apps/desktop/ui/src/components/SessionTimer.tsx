import { useEffect, useRef, useState } from 'react';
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

const srOnlyStyle: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  borderWidth: 0,
};

export function SessionTimer() {
  const startRef = useRef(performance.now());
  const [elapsed, setElapsed] = useState(0);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [srText, setSrText] = useState('Session started');

  useEffect(() => {
    const el = document.createElement('div');
    el.id = 'session-timer-root';
    document.body.appendChild(el);
    setHost(el);
    return () => {
      el.remove();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const secs = Math.floor((performance.now() - startRef.current) / 1000);
      setElapsed(secs);
      if (secs > 0 && secs % 60 === 0) {
        setSrText(`Session duration ${formatElapsed(secs)}`);
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  if (!host) return null;

  return createPortal(
    <div style={containerStyle} role="timer" aria-label="Session timer">
      <span aria-hidden="true">{formatElapsed(elapsed)}</span>
      <span style={srOnlyStyle} role="status" aria-live="polite" aria-atomic="true">
        {srText}
      </span>
    </div>,
    host,
  );
}
