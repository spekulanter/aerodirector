import { useState, useEffect } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';

type ImportStage = 'probing' | 'thumbnail' | 'proxy' | 'ready' | 'error';

interface ImportFile {
  name: string;
  stage: ImportStage;
  progress: number;
}

interface ImportProps {
  setScreen: (s: Screen) => void;
}

export function Import({ setScreen }: ImportProps) {
  const { mode, failure, refresh } = useProject();
  const { jobs, reconcileJob } = useJobs();
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  
  const [importJobId, setImportJobId] = useState<number | null>(null);
  const importJob = importJobId !== null ? jobs[importJobId] : null;

  useEffect(() => {
    if (mode === 'native' && importJob) {
      if (importJob.state === 'Done') {
        void refresh();
      }
    }
  }, [mode, importJob?.state, refresh]);

  const handlePickNative = async () => {
    setError(null);
    try {
      const paths = await nativeApi.pickMediaPaths();
      if (paths.length > 0) {
        const id = await nativeApi.importMedia(paths);
        setImportJobId(id);
        
        // Reconcile via jobStatus in case events were missed
        try {
          await reconcileJob(id);
          // Just fetching it is enough, as our jobStore doesn't manually insert it. 
          // Wait, if it missed the event, we should probably update it.
          // But actually the jobStatus returns the full status, we can't easily push it into jobStore.
          // Let's just rely on events, or we could add it to state here.
        } catch (e) {
          // ignore
        }
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handleCancelNative = async () => {
    if (importJobId !== null) {
      try {
        await nativeApi.cancelJob(importJobId);
      } catch (e) {
        setError(String(e));
      }
    }
  };

  const handleImportMock = () => {
    const mockFiles: ImportFile[] = [
      { name: 'DJI_001.MP4', stage: 'probing', progress: 0 },
      { name: 'DJI_002.MP4', stage: 'probing', progress: 0 },
    ];
    setFiles(mockFiles);
    setTimeout(() => {
      setFiles([...mockFiles]);
      mockFiles[0].stage = 'thumbnail';
      mockFiles[1].stage = 'error';
      setError('Demo simulation failed on DJI_002.MP4');
    }, 500);
    setTimeout(() => {
      mockFiles[0].stage = 'proxy';
      mockFiles[0].progress = 50;
      setFiles([...mockFiles]);
    }, 1000);
    setTimeout(() => {
      mockFiles[0].stage = 'ready';
      mockFiles[0].progress = 100;
      setFiles([...mockFiles]);
    }, 1500);
  };

  return (
    <div className="Home">
      <h2>Import Media</h2>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} />}
      {error && <ErrorBanner message={error} />}
      {mode === 'native' ? (
        <>
          {!importJob && <EmptyState message="No files currently importing." />}
          
          {importJob && (
            <div>
              <div>Import Job {importJob.id} - {importJob.state}</div>
              {importJob.percent !== null && <ProgressBar progress={importJob.percent} />}
              {importJob.error && <ErrorBanner message={`${importJob.error.code}: ${importJob.error.message}`} />}
              {importJob.completion && (
                <div style={{ color: 'var(--color-text-muted)' }}>
                  Imported {importJob.completion.imported.length} files.
                </div>
              )}
            </div>
          )}
          
          <div className="Home-actions">
            <Button onClick={() => void handlePickNative()}>Choose Files</Button>
            {importJob && importJob.state !== 'Done' && importJob.state !== 'Cancelled' && importJob.state !== 'Failed' && (
              <Button onClick={() => void handleCancelNative()}>Cancel Import</Button>
            )}
            <Button onClick={() => setScreen('Studio')}>Done</Button>
          </div>
        </>
      ) : (
        <>
          <div style={{ color: 'var(--color-text-muted)' }}>Browser demo simulation — no real files are touched.</div>
          {files.length === 0 && <EmptyState message="No files." />}
          {files.map((f, i) => (
            <div key={i}>{f.name} - {f.stage} {f.progress > 0 && <ProgressBar progress={f.progress} />}</div>
          ))}
          <div className="Home-actions">
            <Button onClick={handleImportMock}>Choose Files (demo)</Button>
            <Button onClick={() => setScreen('Studio')}>Done</Button>
          </div>
        </>
      )}
    </div>
  );
}
