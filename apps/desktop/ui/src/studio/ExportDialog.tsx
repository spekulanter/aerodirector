import { useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { exportVideo } from '../api/mock';

interface ExportDialogProps {
  onClose: () => void;
}

export function ExportDialog({ onClose }: ExportDialogProps) {
  const [progress, setProgress] = useState(-1);
  const handleExport = async () => {
    setProgress(0);
    await exportVideo(setProgress);
  };
  return (
    <Modal>
      <h2>Export Video</h2>
      {progress >= 0 ? (
        <div>Progress: {progress}%<ProgressBar progress={progress} /></div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label><input type="radio" name="res" defaultChecked /> 1080p (H.264)</label>
          <label><input type="radio" name="res" /> 4K30 (H.264)</label>
          <Button onClick={() => {}}>Choose Output...</Button>
        </div>
      )}
      <div className="Modal-actions">
        <Button onClick={onClose} disabled={progress >= 0 && progress < 100}>Close</Button>
        <Button primary disabled={progress >= 0} onClick={handleExport}>Start Export</Button>
      </div>
    </Modal>
  );
}
