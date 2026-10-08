import { useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { exportVideo } from '../api/mock';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import type { ExportPreset } from '../bindings';

interface ExportDialogProps {
  onClose: () => void;
}

export function ExportDialog({ onClose }: ExportDialogProps) {
  const { mode } = useProject();
  const { jobs, reconcileJob } = useJobs();
  const [demoProgress, setDemoProgress] = useState(-1);
  
  const [preset, setPreset] = useState<ExportPreset>('Export1080p');
  const [exportJobId, setExportJobId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeJob = exportJobId !== null ? jobs[exportJobId] : null;

  const handleExportDemo = async () => {
    setDemoProgress(0);
    await exportVideo(setDemoProgress);
  };

  const handleExportNative = async () => {
    setErrorMsg(null);
    try {
      const defaultName = preset === 'Export4K30' ? 'export-4k.mp4' : 'export-1080p.mp4';
      const path = await nativeApi.pickSavePath(defaultName);
      if (!path) return; // user cancelled picker
      
      // We need overwrite consent if it exists. Tauri save dialog automatically handles overwrite consent
      // but if we are passing it to the backend we must pass overwrite: true. 
      // The dialog already asked for overwrite confirmation. So we can pass overwrite: true.
      
      const id = await nativeApi.exportPreset(preset, path, true);
      setExportJobId(id);
      
      // Reconcile
      await reconcileJob(id);
    } catch (e) {
      setErrorMsg(String(e));
    }
  };
  
  const handleCancelNative = async () => {
    if (exportJobId !== null) {
      try {
        await nativeApi.cancelJob(exportJobId);
      } catch (e) {
        setErrorMsg(String(e));
      }
    }
  };

  return (
    <Modal>
      <h2>Export Video</h2>
      {mode === 'native' ? (
        <>
          {errorMsg && <ErrorBanner message={errorMsg} />}
          
          {activeJob ? (
            <div>
              <div style={{ marginBottom: '8px' }}>
                Exporting... {activeJob.state}
              </div>
              {activeJob.percent !== null && (
                <ProgressBar progress={activeJob.percent} />
              )}
              {activeJob.frames_done !== null && activeJob.total_frames !== null && (
                <ProgressBar progress={activeJob.total_frames > 0 ? (activeJob.frames_done / activeJob.total_frames) * 100 : 0} />
              )}
              {activeJob.error && (
                <ErrorBanner message={`${activeJob.error.code}: ${activeJob.error.message}`} />
              )}
              {activeJob.completion && (
                <div style={{ marginTop: '8px', color: 'var(--color-text-success)' }}>
                  Export completed! Saved to: {activeJob.completion.path}<br/>
                  Revision snapshot: {activeJob.completion.revision}
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label>
                <input 
                  type="radio" 
                  name="res" 
                  checked={preset === 'Export1080p'} 
                  onChange={() => setPreset('Export1080p')} 
                /> 
                1080p (H.264)
              </label>
              <label>
                <input 
                  type="radio" 
                  name="res" 
                  checked={preset === 'Export4K30'} 
                  onChange={() => setPreset('Export4K30')} 
                /> 
                4K30 (H.264)
              </label>
            </div>
          )}
        </>
      ) : demoProgress >= 0 ? (
        <div>Demo progress: {demoProgress}%<ProgressBar progress={demoProgress} /></div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <label><input type="radio" name="res" defaultChecked /> 1080p (H.264) — demo only</label>
          <label><input type="radio" name="res" /> 4K30 (H.264) — demo only</label>
        </div>
      )}
      <div className="Modal-actions">
        {mode === 'native' && activeJob && (activeJob.state === 'Running' || activeJob.state === 'Queued') && (
          <Button onClick={() => void handleCancelNative()}>Cancel Export</Button>
        )}
        <Button 
          onClick={onClose} 
          disabled={mode === 'native' ? (activeJob?.state === 'Running' || activeJob?.state === 'Queued') : (demoProgress >= 0 && demoProgress < 100)}
        >
          {activeJob && (activeJob.state === 'Done' || activeJob.state === 'Failed' || activeJob.state === 'Cancelled') ? 'Close' : 'Cancel'}
        </Button>
        {mode === 'native' && !activeJob && (
          <Button primary onClick={() => void handleExportNative()}>Start Export</Button>
        )}
        {mode === 'demo' && (
          <Button primary disabled={demoProgress >= 0} onClick={() => void handleExportDemo()}>Start Export (demo)</Button>
        )}
      </div>
    </Modal>
  );
}
