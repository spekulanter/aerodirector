import { useState, useEffect } from 'react';
import { renderPreview } from '../api/mock';
import { ProgressBar } from '../components/ProgressBar';

interface PreviewPaneProps {
  rev: number;
}

export function PreviewPane({ rev }: PreviewPaneProps) {
  const [rendering, setRendering] = useState(false);
  useEffect(() => {
    if (rev > 0) {
      setRendering(true);
      let cancelled = false;
      renderPreview().then(() => {
        if (!cancelled) setRendering(false);
      });
      return () => {
        cancelled = true;
      };
    }
  }, [rev]);
  return (
    <div className="Monitor" style={{ flex: 1 }}>
      {rendering ? (
        <div style={{ width: '80%' }}>Rendering preview...<ProgressBar progress={50} /></div>
      ) : (
        <video style={{ width: '100%', height: '100%', background: '#111' }} poster="" />
      )}
    </div>
  );
}
