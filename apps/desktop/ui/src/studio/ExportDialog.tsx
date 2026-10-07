import { useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { exportVideo } from '../api/mock';
import { useProject } from '../project/store';

interface ExportDialogProps {
  onClose: () => void;
}

// Export command wiring is deferred until A0.4b rendering commands exist; the
// native dialog states this instead of pretending to export.
export function ExportDialog({ onClose }: ExportDialogProps) {
  const { mode } = useProject();
  const [progress, setProgress] = useState(-1);
  const handleExport = async () => {
    setProgress(0);
    await exportVideo(setProgress);
  };
  return (
    <Modal>
      <h2>Export Video</h2>
      {mode === 'native' ? (
        <div style={{ color: 'var(--color-text-muted)' }}>
          Media render/export jobs land with A0.4b. No export command exists yet, so nothing can run here.
        </div>
      ) : progress >= 0 ? (
        <div>Demo progress: {progress}%<ProgressBar progress={progress} /></div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label><input type="radio" name="res" defaultChecked /> 1080p (H.264) — demo only</label>
          <label><input type="radio" name="res" /> 4K30 (H.264) — demo only</label>
        </div>
      )}
      <div className="Modal-actions">
        <Button onClick={onClose} disabled={progress >= 0 && progress < 100}>Close</Button>
        {mode === 'demo' && (
          <Button primary disabled={progress >= 0} onClick={() => void handleExport()}>Start Export (demo)</Button>
        )}
      </div>
    </Modal>
  );
}
