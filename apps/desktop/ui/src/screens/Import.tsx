import { useState } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';

type ImportStage = 'probing' | 'thumbnail' | 'proxy' | 'ready' | 'error';

interface ImportFile {
  name: string;
  stage: ImportStage;
  progress: number;
}

interface ImportProps {
  setScreen: (s: Screen) => void;
}

// Probing/thumbnail/proxy jobs arrive with A0.4b. Natively this screen can
// select real files and list them, but never simulates import progress.
export function Import({ setScreen }: ImportProps) {
  const { mode, failure } = useProject();
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const handlePickNative = async () => {
    setError(null);
    try {
      const paths = await nativeApi.pickMediaPaths();
      setPendingPaths(paths);
    } catch (e) {
      setError(String(e));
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
          {pendingPaths.length === 0 && <EmptyState message="No files selected." />}
          {pendingPaths.map((p) => (
            <div key={p}>{p.split(/[\\/]/).pop()} — selected, not registered</div>
          ))}
          {pendingPaths.length > 0 && (
            <div style={{ color: 'var(--color-text-muted)' }}>
              Files are listed only: probing, proxies and media registration arrive with the A0.4b import jobs.
            </div>
          )}
          <div className="Home-actions">
            <Button onClick={() => void handlePickNative()}>Choose Files</Button>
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
