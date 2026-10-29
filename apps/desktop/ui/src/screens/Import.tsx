import { useState, useEffect, useRef } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { isTerminal } from '../project/jobReducer';

type ImportStage = 'probing' | 'thumbnail' | 'proxy' | 'ready' | 'error';

interface ImportFile {
  name: string;
  stage: ImportStage;
  progress: number;
}

interface ImportProps {
  setScreen: (s: Screen) => void;
}

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'mxf'];

function isVideoFile(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXTENSIONS.includes(ext);
}

export function Import({ setScreen }: ImportProps) {
  const { mode, busy, failure, refresh, state } = useProject();
  const { jobs, reconcileJob, generationBusy } = useJobs();
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const dropZoneRef = useRef<HTMLDivElement>(null);

  const [importJobId, setImportJobId] = useState<number | null>(null);
  const [lastImportPaths, setLastImportPaths] = useState<string[] | null>(null);
  const [revealStatus, setRevealStatus] = useState<Record<string, 'revealed'>>({});
  const importJob = importJobId !== null ? jobs[importJobId] : null;

  useEffect(() => {
    if (mode === 'native' && importJob?.state === 'Done') {
      // Adopt the real project state (including the thumbnail list) once the
      // import job reports Done.
      void refresh();
    }
  }, [mode, importJob?.state, refresh]);

  const handlePickNative = async () => {
    setError(null);
    try {
      const paths = await nativeApi.pickMediaPaths();
      if (paths.length > 0) {
        setLastImportPaths(paths);
        const id = await nativeApi.importMedia(paths);
        setImportJobId(id);
        // The four raw listeners are installed at provider mount and may already
        // have carried this job forward; reconcile pulls the authoritative
        // snapshot in case an event was missed or arrived before the id.
        await reconcileJob(id);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handleRetryNative = async () => {
    if (lastImportPaths === null || lastImportPaths.length === 0) return;
    setError(null);
    try {
      const id = await nativeApi.importMedia(lastImportPaths);
      setImportJobId(id);
      await reconcileJob(id);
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

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isDragOver) setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    if (busy || generationBusy || importJob) return;

    const droppedPaths: string[] = [];
    if (e.dataTransfer.files.length > 0) {
      for (const file of Array.from(e.dataTransfer.files)) {
        const path = (file as File & { path?: string }).path ?? file.name;
        if (isVideoFile(path)) {
          droppedPaths.push(path);
        }
      }
    }

    if (droppedPaths.length === 0) {
      setError('No supported video files dropped. Supported formats: MP4, MOV, MKV, AVI, MXF.');
      return;
    }

    setError(null);
    try {
      const id = await nativeApi.importMedia(droppedPaths);
      setImportJobId(id);
      await reconcileJob(id);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleDismissError = () => setError(null);

  const handleClearImport = () => {
    setImportJobId(null);
    setLastImportPaths(null);
    setError(null);
    setRevealStatus({});
  };

  const handleReveal = async (mediaId: string, filePath: string) => {
    try {
      await nativeApi.revealInExplorer(filePath);
      setRevealStatus((prev) => ({ ...prev, [mediaId]: 'revealed' }));
      setTimeout(() => {
        setRevealStatus((prev) => {
          const next = { ...prev };
          delete next[mediaId];
          return next;
        });
      }, 2000);
    } catch (e) {
      setError(`Failed to show in folder: ${String(e)}`);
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
      {error && <ErrorBanner message={error} onDismiss={handleDismissError} />}
      {mode === 'native' ? (
        <>
          {!importJob && (
            <div
              ref={dropZoneRef}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              style={{
                border: `2px dashed ${isDragOver ? 'var(--color-primary, #007acc)' : 'var(--color-border, #ccc)'}`,
                borderRadius: '8px',
                padding: '32px',
                textAlign: 'center',
                backgroundColor: isDragOver ? 'var(--color-bg-hover, rgba(0, 122, 204, 0.1))' : 'transparent',
                transition: 'all 0.2s ease',
                marginBottom: '16px',
                cursor: 'pointer',
              }}
            >
              <div style={{ fontSize: '48px', marginBottom: '12px' }}>📁</div>
              <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '8px' }}>
                {isDragOver ? 'Drop video files here' : 'Drag and drop video files here'}
              </div>
              <div style={{ fontSize: '14px', color: 'var(--color-text-muted, #666)' }}>
                or click "Choose Files" below
              </div>
              <div style={{ fontSize: '12px', color: 'var(--color-text-muted, #666)', marginTop: '8px' }}>
                Supported: MP4, MOV, MKV, AVI, MXF
              </div>
            </div>
          )}

          {importJob && (
            <div>
              <div>Import Job {importJob.id} - {importJob.state}</div>
              {importJob.percent !== null && <ProgressBar progress={importJob.percent} />}
              {importJob.error && <ErrorBanner message={`${importJob.error.code}: ${importJob.error.message}`} />}
              {importJob.completion && (
                <div>
                  <div style={{ color: 'var(--color-text-muted)', marginBottom: 'var(--space-1)' }}>
                    Imported {importJob.completion.imported.length} file{importJob.completion.imported.length !== 1 ? 's' : ''} in {(importJob.completion.wall_time_ms / 1000).toFixed(1)}s
                  </div>
                  {state && importJob.completion.imported.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: 'var(--space-3)', color: 'var(--color-text)' }}>
                      {state.media
                        .filter((m) => importJob.completion!.imported.includes(m.id))
                        .map((m) => (
                          <li key={m.id} style={{ marginBottom: '2px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {m.original_path.split(/[\\/]/).pop()}
                            </span>
                            <Button
                              onClick={() => void handleReveal(m.id, m.original_path)}
                              aria-label={`Show in folder: ${m.original_path.split(/[\\/]/).pop()}`}
                            >
                              {revealStatus[m.id] === 'revealed' ? '✓' : '📂'}
                            </Button>
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="Home-actions">
            <Button onClick={() => void handlePickNative()} disabled={busy || generationBusy}>Choose Files</Button>
            {importJob && !isTerminal(importJob.state) && (
              <Button onClick={() => void handleCancelNative()}>Cancel Import</Button>
            )}
            {importJob?.state === 'Failed' && lastImportPaths !== null && (
              <Button onClick={() => void handleRetryNative()} disabled={busy || generationBusy}>Retry Import</Button>
            )}
            {importJob && isTerminal(importJob.state) && (
              <Button onClick={handleClearImport}>Import More</Button>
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
