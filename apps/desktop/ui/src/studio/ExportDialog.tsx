import { useState, useEffect } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { exportVideo } from '../api/mock';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import { useJobs } from '../project/jobStore';
import {
  applyPickerResult,
  canRetryExport,
  defaultExportName,
  resolveStartExport,
  resolutionPresetToBackend,
  isVerticalPreset,
  RESOLUTION_PRESETS,
} from './exportModel';
import type { ExportResolutionPreset } from './exportModel';
import {
  getSavedPreset,
  getSavedOutputDir,
  savePreset,
  saveOutputDir,
  directoryFromPath,
  buildOutputPath,
  getSavedResolutionPreset,
  saveResolutionPreset,
} from './exportPreferences';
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
  const { mode } = useProject();
  const { jobs, reconcileJob } = useJobs();
  const [demoProgress, setDemoProgress] = useState(-1);

  // Resolution preset (UI-level) maps to backend ExportPreset for bitrate/profile.
  const [resolutionPreset, setResolutionPreset] = useState<ExportResolutionPreset>(getSavedResolutionPreset);
  // Backend preset derived from the selected resolution preset.
  const preset: ExportPreset = resolutionPresetToBackend(resolutionPreset);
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

  // Persist the resolution preset across dialog close/reopen and app restart.
  useEffect(() => { saveResolutionPreset(resolutionPreset); }, [resolutionPreset]);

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
              <div style={{ fontWeight: 500, marginBottom: '4px' }}>Output Resolution</div>

              {/* Standard landscape presets */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
                {(['Source', '720p', '1080p', '4K'] as ExportResolutionPreset[]).map((key) => {
                  const info = RESOLUTION_PRESETS[key];
                  return (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="radio"
                        name="resolution"
                        checked={resolutionPreset === key}
                        onChange={() => setResolutionPreset(key)}
                      />
                      <span>{info.label}</span>
                      {key !== 'Source' && (
                        <span style={{ color: 'var(--color-text-secondary)', fontSize: '0.85em' }}>
                          ({info.aspectRatio})
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              {/* Vertical social-video presets */}
              <div style={{ fontWeight: 500, marginTop: '8px', marginBottom: '4px' }}>
                Vertical (Social Video)
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
                {(['1080pVertical', '4KVertical'] as ExportResolutionPreset[]).map((key) => {
                  const info = RESOLUTION_PRESETS[key];
                  return (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="radio"
                        name="resolution"
                        checked={resolutionPreset === key}
                        onChange={() => setResolutionPreset(key)}
                      />
                      <span>{info.label}</span>
                      <span style={{ color: 'var(--color-text-secondary)', fontSize: '0.85em' }}>
                        ({info.aspectRatio})
                      </span>
                    </label>
                  );
                })}
              </div>

              {/* Aspect ratio note for vertical presets */}
              {isVerticalPreset(resolutionPreset) && (
                <div style={{
                  marginTop: '8px',
                  padding: '8px',
                  backgroundColor: 'var(--color-bg-secondary, #2a2a2a)',
                  borderRadius: '4px',
                  fontSize: '0.9em',
                  color: 'var(--color-text-secondary)',
                }}>
                  ℹ Source clips are fit to the vertical frame without stretching. Landscape sources will appear with black bars on the sides.
                </div>
              )}

              <label style={{ marginTop: '8px' }}>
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
          <div style={{ fontWeight: 500, marginBottom: '4px' }}>Output Resolution (demo only)</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
            {(['Source', '720p', '1080p', '4K', '1080pVertical', '4KVertical'] as ExportResolutionPreset[]).map((key) => {
              const info = RESOLUTION_PRESETS[key];
              return (
                <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <input
                    type="radio"
                    name="resolution-demo"
                    checked={resolutionPreset === key}
                    onChange={() => setResolutionPreset(key)}
                  />
                  <span>{info.label}</span>
                  {key !== 'Source' && (
                    <span style={{ color: 'var(--color-text-secondary)', fontSize: '0.85em' }}>
                      ({info.aspectRatio})
                    </span>
                  )}
                </label>
              );
            })}
          </div>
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
