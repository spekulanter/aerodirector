import { useState, useEffect, useRef, useCallback } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { isTerminal } from '../project/jobReducer';
import { removeAtIndex, addUnique, fileDisplayName } from '../importQueue.ts';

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

  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const [importJobId, setImportJobId] = useState<number | null>(null);
  const [lastImportPaths, setLastImportPaths] = useState<string[] | null>(null);
  const importJob = importJobId !== null ? jobs[importJobId] : null;
  const pendingListRef = useRef<HTMLUListElement>(null);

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
        setPendingPaths((prev) => addUnique(prev, paths));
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
    setPendingPaths((prev) => addUnique(prev, droppedPaths));
  };

  const handleClearImport = () => {
    setImportJobId(null);
    setLastImportPaths(null);
    setPendingPaths([]);
    setError(null);
  };

  const handleRemovePending = useCallback((index: number) => {
    setPendingPaths((prev) => removeAtIndex(prev, index));
  }, []);

  const handlePendingKeyDown = useCallback((e: React.KeyboardEvent<HTMLLIElement>, index: number) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      setPendingPaths((prev) => {
        const next = removeAtIndex(prev, index);
        // Focus the next item, or the previous if the last was removed
        requestAnimationFrame(() => {
          const list = pendingListRef.current;
          if (!list) return;
          const items = list.querySelectorAll<HTMLButtonElement>('[data-pending-remove]');
          const focusIdx = index < next.length ? index : index - 1;
          items[focusIdx]?.focus();
        });
        return next;
      });
    }
  }, []);

  const handleStartImport = async () => {
    if (pendingPaths.length === 0) return;
    setError(null);
    try {
      setLastImportPaths(pendingPaths);
      const id = await nativeApi.importMedia(pendingPaths);
      setImportJobId(id);
      setPendingPaths([]);
      await reconcileJob(id);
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

          {!importJob && pendingPaths.length > 0 && (
            <div style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontWeight: 500 }}>
                  {pendingPaths.length} file{pendingPaths.length !== 1 ? 's' : ''} queued
                </span>
              </div>
              <ul
                ref={pendingListRef}
                role="list"
                aria-label="Pending import files"
                style={{ listStyle: 'none', margin: 0, padding: 0 }}
              >
                {pendingPaths.map((p, i) => (
                  <li
                    key={p}
                    tabIndex={0}
                    onKeyDown={(e) => handlePendingKeyDown(e, i)}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 8px',
                      borderRadius: '4px',
                      marginBottom: '4px',
                      backgroundColor: 'var(--color-bg-secondary, #f5f5f5)',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p}>
                      {fileDisplayName(p)}
                    </span>
                    <button
                      data-pending-remove
                      type="button"
                      onClick={() => handleRemovePending(i)}
                      aria-label={`Remove ${fileDisplayName(p)} from queue`}
                      title="Remove from queue"
                      style={{
                        background: 'none',
                        border: '1px solid var(--color-border, #ccc)',
                        borderRadius: '4px',
                        cursor: 'pointer',
                        padding: '2px 8px',
                        fontSize: '14px',
                        lineHeight: 1,
                        color: 'var(--color-text-muted, #666)',
                        flexShrink: 0,
                        marginLeft: '8px',
                      }}
                    >
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!importJob && pendingPaths.length === 0 && (
            <EmptyState message="No files queued. Choose files or drag and drop to get started." />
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
                          <li key={m.id} style={{ marginBottom: '2px' }}>
                            {m.original_path.split(/[\\/]/).pop()}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="Home-actions">
            <Button onClick={() => void handlePickNative()} disabled={!!importJob || busy || generationBusy}>Choose Files</Button>
            {!importJob && pendingPaths.length > 0 && (
              <Button onClick={() => void handleStartImport()}>Start Import</Button>
            )}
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
