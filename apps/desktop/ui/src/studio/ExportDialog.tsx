import { useState, useEffect } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { exportVideo } from '../api/mock';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import { applyPickerResult, canRetryExport, defaultExportName, resolveStartExport } from './exportModel';
import { getSavedPreset, getSavedQuality, getSavedOutputDir, savePreset, saveQuality, saveOutputDir, directoryFromPath, buildOutputPath } from './exportPreferences';
import { estimateExportFileSize } from './exportSizeEstimate';
import { timelineContentDuration } from './exportDuration';
import { formatFileSize } from '../api/time';
import type { ExportPreset, ExportQuality } from '../bindings';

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
  const { mode, state } = useProject();
  const { jobs, reconcileJob } = useJobs();
  const [demoProgress, setDemoProgress] = useState(-1);

  const [preset, setPreset] = useState<ExportPreset>(getSavedPreset);
  const [quality, setQuality] = useState<ExportQuality>(getSavedQuality);
  const [exportJobId, setExportJobId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Consent to replace an existing file. The OS save dialog is not relied on to
  // confirm overwrite, so the flag only ever becomes true through this explicit
  // user action; left unchecked the backend reports a real error for an existing
  // destination instead of silently replacing it.
  const [allowOverwrite, setAllowOverwrite] = useState(false);
  // Opt-in to include source audio in the export. Default is silent (current behavior).
  const [includeAudio, setIncludeAudio] = useState(false);
  // Destination chosen via Choose Output (or remembered from an inline pick).
  // Restored from the persisted output directory + current preset's default
  // name so the user sees a fresh filename in their last-used location.
  const [outputPath, setOutputPath] = useState<string | null>(() => {
    const savedPreset = getSavedPreset();
    return buildOutputPath(getSavedOutputDir(), defaultExportName(savedPreset));
  });

  // Calculate timeline duration in seconds for size estimation.
  // Uses flicks (1/705600000s) from clips and converts to seconds.
  const durationSeconds = state
    ? timelineContentDuration(state.timeline.clips) / 705600000
    : 0;

  // Estimate output file size based on preset, quality, duration, and audio.
  // Returns null if duration is missing/invalid.
  const estimatedSize = estimateExportFileSize(preset, quality, durationSeconds, includeAudio);

  // Persist the preset across dialog close/reopen and app restart.
  useEffect(() => { savePreset(preset); }, [preset]);

  // Persist the quality choice across dialog close/reopen and app restart.
  useEffect(() => { saveQuality(quality); }, [quality]);

  // Persist the output *directory* (not the full filename) whenever the
  // destination changes. Extracting the directory avoids silently reusing a
  // stale output filename across sessions.
  useEffect(() => {
    if (outputPath) {
      const dir = directoryFromPath(outputPath);
      if (dir) saveOutputDir(dir);
    }
  }, [outputPath]);

  const activeJob = exportJobId !== null ? jobs[exportJobId] : null;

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
      const id = await nativeApi.exportPreset(preset, resolved.path, allowOverwrite, includeAudio, quality);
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

  return (
    <Modal onClose={onClose} aria-label="Export Video">
      <h2>Export Video</h2>
      {mode === 'native' ? (
        <>
          {errorMsg && <ErrorBanner message={errorMsg} />}

          {activeJob ? (
            <div>
              <div style={{ marginBottom: '8px' }}>
                Exporting... {activeJob.state}
              </div>
              {(() => {
                // Prefer the backend's overall percent; fall back to the frame
                // ratio it reports (frame numbers stay authoritative).
                if (activeJob.percent !== null) return <ProgressBar progress={activeJob.percent} />;
                if (activeJob.frames_done !== null && activeJob.total_frames !== null && activeJob.total_frames > 0) {
                  return <ProgressBar progress={(activeJob.frames_done / activeJob.total_frames) * 100} />;
                }
                return null;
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
              <div style={{ marginTop: '8px', marginBottom: '4px', fontWeight: 500 }}>Quality:</div>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                <input
                  type="radio"
                  name="quality"
                  checked={quality === 'SmallerFile'}
                  onChange={() => setQuality('SmallerFile')}
                  style={{ marginTop: '3px' }}
                />
                <span>
                  <strong>Smaller File</strong>
                  <div style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)', marginLeft: '0' }}>Lower bitrate, smaller output — good for sharing</div>
                </span>
              </label>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                <input
                  type="radio"
                  name="quality"
                  checked={quality === 'Balanced'}
                  onChange={() => setQuality('Balanced')}
                  style={{ marginTop: '3px' }}
                />
                <span>
                  <strong>Balanced</strong>
                  <div style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)', marginLeft: '0' }}>Default quality — good for most uses</div>
                </span>
              </label>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                <input
                  type="radio"
                  name="quality"
                  checked={quality === 'HigherQuality'}
                  onChange={() => setQuality('HigherQuality')}
                  style={{ marginTop: '3px' }}
                />
                <span>
                  <strong>Higher Quality</strong>
                  <div style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)', marginLeft: '0' }}>Higher bitrate, larger output — best for archiving</div>
                </span>
              </label>
              {estimatedSize !== null && (
                <div style={{ marginTop: '8px', padding: '8px', backgroundColor: 'var(--color-bg-secondary)', borderRadius: '4px', fontSize: '0.9em' }}>
                  <span style={{ color: 'var(--color-text-secondary)' }}>Approximate size: </span>
                  <strong style={{ color: 'var(--color-text-primary)' }}>{formatFileSize(estimatedSize)}</strong>
                </div>
              )}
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
