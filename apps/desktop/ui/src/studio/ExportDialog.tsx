import { useState, useEffect, useRef, useMemo } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { exportVideo } from '../api/mock';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { applyPickerResult, canEditExportSettings, canRetryExport, canShowInFolder, computeExportProgress, defaultExportName, resolveStartExport } from './exportModel';
import { getSavedPreset, getSavedOutputDir, savePreset, saveOutputDir, directoryFromPath, buildOutputPath } from './exportPreferences';
import { timelineContentDuration } from './exportDuration';
import { formatSeqTime } from '../api/time';
import type { ExportPreset } from '../bindings';

function formatWallTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

interface ExportDialogProps {
  onClose: () => void;
}

export function ExportDialog({ onClose }: ExportDialogProps) {
  const { mode, state, sequenceRate } = useProject();
  const { jobs, reconcileJob } = useJobs();
  const [demoProgress, setDemoProgress] = useState(-1);

  const [preset, setPreset] = useState<ExportPreset>(getSavedPreset);
  const [exportJobId, setExportJobId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Consent to replace an existing file. The OS save dialog is not relied on to
  // confirm overwrite, so the flag only ever becomes true through this explicit
  // user action; left unchecked the backend reports a real error for an existing
  // destination instead of silently replacing it.
  const [allowOverwrite, setAllowOverwrite] = useState(false);
  // Opt-in to include source audio in the export. Default is silent (current behavior).
  const [includeAudio, setIncludeAudio] = useState(false);
  // Live elapsed timer: tracks how long the current export has been running.
  // Updated every second while the job is in Running state; resets on each new export.
  const [elapsedMs, setElapsedMs] = useState(0);
  const exportStartedAtRef = useRef<number | null>(null);
  // Destination chosen via Choose Output (or remembered from an inline pick).
  // Restored from the persisted output directory + current preset's default
  // name so the user sees a fresh filename in their last-used location.
  const [outputPath, setOutputPath] = useState<string | null>(() => {
    const savedPreset = getSavedPreset();
    return buildOutputPath(getSavedOutputDir(), defaultExportName(savedPreset));
  });

  // Compute timeline content duration for display.
  const contentDuration = useMemo(
    () => (state ? timelineContentDuration(state.timeline.clips) : 0),
    [state],
  );
  const contentDurationText = useMemo(() => {
    if (!state || contentDuration === 0) return null;
    return formatSeqTime(contentDuration, sequenceRate.num, sequenceRate.den);
  }, [state, contentDuration, sequenceRate]);

  // Persist the preset across dialog close/reopen and app restart.
  useEffect(() => { savePreset(preset); }, [preset]);

  // Persist the output *directory* (not the full filename) whenever the
  // destination changes. Extracting the directory avoids silently reusing a
  // stale output filename across sessions.
  useEffect(() => {
    if (outputPath) {
      const dir = directoryFromPath(outputPath);
      if (dir) saveOutputDir(dir);
    }
  }, [outputPath]);

  // Live elapsed timer: ticks every second while the active job is Running.
  // Starts counting when the job transitions into Running state; stops and
  // cleans up when the job leaves Running (Done/Failed/Cancelled).
  const activeJob = exportJobId !== null ? jobs[exportJobId] : null;
  const activeJobState = activeJob?.state ?? null;
  useEffect(() => {
    if (activeJobState === 'Running') {
      if (exportStartedAtRef.current === null) {
        exportStartedAtRef.current = Date.now();
      }
      setElapsedMs(Date.now() - exportStartedAtRef.current);
      const id = setInterval(() => {
        if (exportStartedAtRef.current !== null) {
          setElapsedMs(Date.now() - exportStartedAtRef.current);
        }
      }, 1000);
      return () => clearInterval(id);
    }
    if (activeJobState !== 'Queued') {
      exportStartedAtRef.current = null;
      setElapsedMs(0);
    }
  }, [activeJobState]);

  const handleExportDemo = async () => {
    setDemoProgress(0);
    await exportVideo(setDemoProgress);
  };

  const handleChooseOutput = async () => {
    setErrorMsg(null);
    try {
      const picked = await nativeApi.pickExportPath(defaultExportName(preset));
      // Cancelling the picker keeps the current destination (including none).
      setOutputPath(applyPickerResult(outputPath, picked));
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  const handleExportNative = async () => {
    setErrorMsg(null);
    // Reset the live elapsed timer so a retry starts from zero.
    exportStartedAtRef.current = null;
    setElapsedMs(0);
    try {
      // A destination chosen via Choose Output is used directly; otherwise
      // fall back to the inline picker so the one-click flow keeps working.
      const picked = outputPath === null
        ? await nativeApi.pickExportPath(defaultExportName(preset))
        : null;
      const resolved = resolveStartExport(outputPath, picked);
      if (resolved.kind === 'cancelled') return; // user cancelled the picker

      // Keep the visible destination in sync with what the export writes.
      setOutputPath(resolved.path);
      const id = await nativeApi.exportPreset(preset, resolved.path, allowOverwrite, includeAudio);
      setExportJobId(id);
      // Events may have preceded the returned id; reconcile against the host.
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

  const handleResetDefaults = () => {
    setPreset('Export1080p');
    setAllowOverwrite(false);
    setIncludeAudio(false);
    setOutputPath(null);
    setErrorMsg(null);
  };

  return (
    <Modal onClose={onClose} aria-label="Export Video">
      <h2>Export Video</h2>
      {mode === 'native' ? (
        <>
          {errorMsg && <ErrorBanner message={errorMsg} />}

          {activeJob && (
            <div>
              <div style={{ marginBottom: '8px' }}>
                Exporting... {activeJob.state}
                {elapsedMs > 0 && (
                  <span style={{ marginLeft: '8px', color: 'var(--color-text-muted, #666)' }}>
                    ({formatWallTime(elapsedMs)})
                  </span>
                )}
              </div>
              {(() => {
                const progress = computeExportProgress(activeJob);
                if (progress === null) return null;
                return <ProgressBar progress={progress} />;
              })()}
              {activeJob.error && (
                <ErrorBanner message={`${activeJob.error.code}: ${activeJob.error.message}`} />
              )}
              {activeJob.completion && (
                <div style={{ marginTop: '8px', color: 'var(--color-text-success)' }}>
                  Export completed in {formatWallTime(activeJob.completion.wall_time_ms)}! Saved to: {activeJob.completion.path}<br/>
                  Revision snapshot: {activeJob.completion.revision}
                  {activeJob.completion.path && (
                    <Button
                      onClick={() => void nativeApi.revealInExplorer(activeJob.completion!.path!)}
                      style={{ marginTop: '8px' }}
                    >
                      Show in File Explorer
                    </Button>
                  )}
                </div>
              )}
              {activeJob.completion?.warning && (
                <ErrorBanner message={activeJob.completion.warning} />
              )}
              {canShowInFolder(activeJob) && (
                <Button
                  onClick={() => {
                    if (activeJob.completion?.path) {
                      void nativeApi.showInFolder(activeJob.completion.path).catch((e: unknown) => {
                        setErrorMsg(String(e));
                      });
                    }
                  }}
                  aria-label="Show exported file in folder"
                >
                  Show in folder
                </Button>
              )}
            </div>
          )}
          {/* After Failed/Cancelled the form reappears so a retry can use
              freshly chosen options; Running/Queued/Done keep it hidden. */}
          {canEditExportSettings(activeJob?.state) && (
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
              <label>
                <input
                  type="checkbox"
                  checked={allowOverwrite}
                  onChange={(e) => setAllowOverwrite(e.target.checked)}
                />
                {' '}Replace the destination file if it already exists
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={includeAudio}
                  onChange={(e) => setIncludeAudio(e.target.checked)}
                />
                {' '}Include source audio (where available)
              </label>
              <Button onClick={() => void handleChooseOutput()}>Choose Output...</Button>
              <div style={{ color: outputPath ? 'var(--color-text-success)' : 'var(--color-text-warning)' }}>
                {outputPath
                  ? `✓ Destination: ${outputPath}`
                  : '⚠ No destination chosen — Start Export will ask where to save.'}
              </div>
              <Button onClick={handleResetDefaults}>Reset to Defaults</Button>
              {contentDurationText && (
                <div style={{ color: 'var(--color-text-muted, #666)', fontSize: '0.9em' }}>
                  Timeline duration: {contentDurationText}
                </div>
              )}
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
        {mode === 'native' && (!activeJob || canRetryExport(activeJob.state)) && (
          <Button primary onClick={() => void handleExportNative()}>Start Export</Button>
        )}
        {mode === 'demo' && (
          <Button primary disabled={demoProgress >= 0} onClick={() => void handleExportDemo()}>Start Export (demo)</Button>
        )}
      </div>
    </Modal>
  );
}
