import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import type { Screen } from './types';
import { Button } from '../components/Button';
import { ErrorBanner } from '../components/ErrorBanner';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { isTerminal } from '../project/jobReducer';
import { formatWallTime, importStatusLabel, importCompletionLabel, importStateIcon } from './importFeedbackModel';
import { chooseFilesDisabled } from './importModel';
import { addUnique, fileDisplayName, removeAtIndex } from '../importQueue';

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
  const [pendingPaths, setPendingPaths] = useState<string[]>([]);
  const [importStarting, setImportStarting] = useState(false);
  const dropZoneRef = useRef<HTMLDivElement>(null);
  const pendingListRef = useRef<HTMLUListElement>(null);
  const focusPendingIndexRef = useRef<number | null>(null);
  const startingRef = useRef(false);

  const [importJobId, setImportJobId] = useState<number | null>(null);
  const [lastImportPaths, setLastImportPaths] = useState<string[] | null>(null);
  const [revealStatus, setRevealStatus] = useState<Record<string, 'revealed'>>({});
  const importJob = importJobId !== null ? jobs[importJobId] : null;

  useLayoutEffect(() => {
    const focusIndex = focusPendingIndexRef.current;
    if (focusIndex === null) return;
    focusPendingIndexRef.current = null;
    if (pendingPaths.length === 0) document.getElementById('import-choose-files')?.focus();
    else {
      const items = pendingListRef.current?.querySelectorAll<HTMLLIElement>('li');
      items?.[Math.min(focusIndex, pendingPaths.length - 1)]?.focus();
    }
  }, [pendingPaths]);

  // Live elapsed timer: tracks wall time since the import job was queued or started.
  // Resets when the job reaches a terminal state or is cleared.
  const [elapsedMs, setElapsedMs] = useState(0);
  const importStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (!importJob || isTerminal(importJob.state)) {
      importStartRef.current = null;
      return;
    }
    // Start timing when queued OR running (not just running).
    if ((importJob.state === 'Running' || importJob.state === 'Queued') && importStartRef.current === null) {
      importStartRef.current = Date.now();
    }
    if (importStartRef.current === null) return;
    const tick = () => setElapsedMs(Date.now() - importStartRef.current!);
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [importJob?.state, importJob?.id]);

  // Reset elapsed when the import job is cleared or changes.
  useEffect(() => {
    if (!importJob) {
      setElapsedMs(0);
      importStartRef.current = null;
    }
  }, [importJob]);

  const queuePaths = (paths: string[]) => {
    if (paths.length === 0) return;
    setPendingPaths((current) => addUnique(current, paths));
  };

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
      queuePaths(paths);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleStartImport = async () => {
    if (startingRef.current || pendingPaths.length === 0) return;
    startingRef.current = true;
    setImportStarting(true);
    setError(null);
    const paths = [...pendingPaths];
    try {
      const id = await nativeApi.importMedia(paths);
      setImportJobId(id);
      setLastImportPaths(paths);
      setPendingPaths([]);
      // Reconcile in case a job event arrived before the id was known.
      await reconcileJob(id);
    } catch (e) {
      setError(String(e));
    } finally {
      startingRef.current = false;
      setImportStarting(false);
    }
  };

  const handleRemovePending = (index: number) => {
    focusPendingIndexRef.current = index;
    setPendingPaths((current) => removeAtIndex(current, index));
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

    if (chooseFilesDisabled(busy || importStarting, generationBusy, importJob?.state ?? null)) return;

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
    queuePaths(droppedPaths);
  };

  const handleDismissError = () => setError(null);

  const handleClearImport = () => {
    setImportJobId(null);
    setLastImportPaths(null);
    setError(null);
    setRevealStatus({});
    setPendingPaths([]);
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
          {(!importJob || isTerminal(importJob.state)) && (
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

          {pendingPaths.length > 0 && (!importJob || isTerminal(importJob.state)) && (
            <section aria-label="Files ready to import" style={{ marginBottom: '16px' }}>
              <h3>Files to import ({pendingPaths.length})</h3>
              <ul ref={pendingListRef} style={{ paddingLeft: 'var(--space-3)' }}>
                {pendingPaths.map((path, index) => (
                  <li
                    key={path}
                    tabIndex={0}
                    aria-label={`${fileDisplayName(path)}, queued for import`}
                    onKeyDown={(event) => {
                      if (event.key === 'Delete' || event.key === 'Backspace') {
                        event.preventDefault();
                        handleRemovePending(index);
                      }
                    }}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={path}>
                      {fileDisplayName(path)}
                    </span>
                    <Button
                      onClick={() => handleRemovePending(index)}
                      aria-label={`Remove ${fileDisplayName(path)} from import queue`}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {importJob && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                <span style={{ fontSize: '20px' }} aria-hidden="true" role="presentation">{importStateIcon(importJob.state)}</span>
                <span style={{ fontWeight: 500 }} aria-live="polite">
                  {importStatusLabel(lastImportPaths?.length ?? 0, importJob.state)}
                </span>
                {(importJob.state === 'Running' || importJob.state === 'Queued') && (
                  <span style={{ color: 'var(--color-text-muted)', fontSize: '14px' }}>
                    {formatWallTime(elapsedMs)}
                  </span>
                )}
              </div>
              {importJob.percent !== null && <ProgressBar progress={importJob.percent} />}
              {importJob.error && <ErrorBanner message={`${importJob.error.code}: ${importJob.error.message}`} />}
              {importJob.state === 'Cancelled' && (
                <div style={{ color: 'var(--color-text-warning)', marginTop: '8px' }}>
                  {importJob.completion && importJob.completion.imported.length > 0
                    ? `Import was cancelled. ${importJob.completion.imported.length} file${importJob.completion.imported.length !== 1 ? 's' : ''} imported before cancellation.`
                    : 'Import was cancelled. No files were imported.'}
                </div>
              )}
              {importJob.state === 'Done' && importJob.completion && (
                <div>
                  <div style={{ color: 'var(--color-text-success)', marginBottom: 'var(--space-1)' }}>
                    {importCompletionLabel(importJob.completion.imported.length, importJob.completion.wall_time_ms)}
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
            <Button id="import-choose-files" onClick={() => void handlePickNative()} disabled={chooseFilesDisabled(busy || importStarting, generationBusy, importJob?.state ?? null)}>Choose Files</Button>
            {pendingPaths.length > 0 && (!importJob || isTerminal(importJob.state)) && (
              <Button onClick={() => void handleStartImport()} disabled={busy || generationBusy || importStarting}>
                {importStarting ? 'Starting Import…' : `Start Import (${pendingPaths.length})`}
              </Button>
            )}
            {importJob && !isTerminal(importJob.state) && (
              <Button onClick={() => void handleCancelNative()}>Cancel Import</Button>
            )}
            {importJob?.state === 'Failed' && lastImportPaths !== null && pendingPaths.length === 0 && (
              <Button onClick={() => void handleRetryNative()} disabled={busy || generationBusy}>Retry Import</Button>
            )}
            {importJob && isTerminal(importJob.state) && pendingPaths.length === 0 && (
              <Button onClick={handleClearImport}>Import More</Button>
            )}
            <Button onClick={() => setScreen('Home')}>Back</Button>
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
            <Button onClick={() => setScreen('Home')}>Back</Button>
            <Button onClick={() => setScreen('Studio')}>Done</Button>
          </div>
        </>
      )}
    </div>
  );
}
