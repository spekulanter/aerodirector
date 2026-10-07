import React, { useState } from 'react';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
export function Import({ setScreen }: { setScreen: (s: string) => void }) {
  const [files, setFiles] = useState<unknown[]>([]);
  const [error, setError] = useState<string | null>(null);
  const handleImport = async () => {
    const mockFiles = [{name: 'DJI_001.MP4', stage: 'probing', progress: 0}, {name: 'DJI_002.MP4', stage: 'probing', progress: 0}];
    setFiles(mockFiles);
    // Mock progression
    setTimeout(() => { setFiles([...mockFiles]); mockFiles[0].stage = 'thumbnail'; mockFiles[1].stage = 'error'; setError('Failed on DJI_002.MP4'); }, 500);
    setTimeout(() => { mockFiles[0].stage = 'proxy'; mockFiles[0].progress = 50; setFiles([...mockFiles]); }, 1000);
    setTimeout(() => { mockFiles[0].stage = 'ready'; mockFiles[0].progress = 100; setFiles([...mockFiles]); }, 1500);
  };
  return <div className="Home"><h2>Import Media</h2>{error && <ErrorBanner message={error} />}{files.length === 0 && <EmptyState message="No files." />}{files.map((f, i) => <div key={i}>{f.name} - {f.stage} {f.progress > 0 && <ProgressBar progress={f.progress} />}</div>)}<div className="Home-actions"><Button onClick={handleImport}>Choose Files</Button><Button onClick={() => setScreen('Studio')}>Done</Button></div></div>;
}