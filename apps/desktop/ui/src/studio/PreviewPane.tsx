import { useState, useEffect } from 'react';
import { renderPreview } from '../api/mock';
import { ProgressBar } from '../components/ProgressBar';
import { useProject } from '../project/store';

// Preview rendering/proxy playback is wired in A0.5b2: the native pane never
// fakes a render; it reports real timeline size instead.
export function PreviewPane() {
  const { mode, state } = useProject();
  const [rendering, setRendering] = useState(false);
  const revision = state?.revision.revision ?? '0';

  useEffect(() => {
    if (mode !== 'demo' || revision === '0') return;
    setRendering(true);
    let cancelled = false;
    renderPreview().then(() => {
      if (!cancelled) setRendering(false);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, revision]);

  if (mode === 'native') {
    const clips = state?.timeline.clips.length ?? 0;
    return (
      <div className="Monitor" style={{ flexDirection: 'column' }}>
        Preview — {clips} clip{clips === 1 ? '' : 's'} in timeline
        <br />
        <span style={{ fontSize: '11px' }}>Rendered preview playback arrives with A0.5b2.</span>
      </div>
    );
  }

  return (
    <div className="Monitor" style={{ flex: 1 }}>
      {rendering ? (
        <div style={{ width: '80%' }}>Rendering preview (demo)…<ProgressBar progress={50} /></div>
      ) : (
        <video style={{ width: '100%', height: '100%', background: '#111' }} poster="" />
      )}
    </div>
  );
}
