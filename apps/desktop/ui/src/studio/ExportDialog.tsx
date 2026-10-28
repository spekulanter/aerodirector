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
  DELIVERY_PRESETS,
  applyDeliveryPreset,
} from './exportModel';
import type { ExportResolutionPreset, DeliveryTarget } from './exportModel';
import {
  getSavedPreset,
  getSavedOutputDir,
  savePreset,
  saveOutputDir,
  directoryFromPath,
  buildOutputPath,
  getSavedResolutionPreset,
  saveResolutionPreset,
  getSavedQuality,
  saveQuality,
  getSavedDeliveryTarget,
  saveDeliveryTarget,
} from './exportPreferences';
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
  const { mode } = useProject();
  const { jobs, reconcileJob } = useJobs();
  const [demoProgress, setDemoProgress] = useState(-1);

  // Delivery target: null means manual mode (no preset applied).
  const [deliveryTarget, setDeliveryTarget] = useState<DeliveryTarget | null>(getSavedDeliveryTarget);
  // Resolution preset (UI-level) maps to backend ExportPreset for bitrate/profile.
  const [resolutionPreset, setResolutionPreset] = useState<ExportResolutionPreset>(getSavedResolutionPreset);
  // Quality preset: adjusts bitrate multiplier independently from resolution.
  const [quality, setQuality] = useState<ExportQuality>(getSavedQuality);
  // Whether each setting is still linked to the delivery preset (true) or has
  // been manually adjusted by the user (false). Manual changes unlink the
  // setting so subsequent delivery preset changes do not overwrite it.
  const [linkedResolution, setLinkedResolution] = useState(true);
  const [linkedQuality, setLinkedQuality] = useState(true);
  // Backend preset derived from the selected resolution preset.
  const preset: ExportPreset = resolutionPresetToBackend(resolutionPreset);
  const [exportJobId, setExportJobId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [allowOverwrite, setAllowOverwrite] = useState(false);
  const [includeAudio, setIncludeAudio] = useState(false);
  const [outputPath, setOutputPath] = useState<string | null>(() => {
    const savedPreset = getSavedPreset();
    return buildOutputPath(getSavedOutputDir(), defaultExportName(savedPreset));
  });

  // Persist settings across dialog close/reopen and app restart.
  useEffect(() => { savePreset(preset); }, [preset]);
  useEffect(() => { saveResolutionPreset(resolutionPreset); }, [resolutionPreset]);
  useEffect(() => { saveQuality(quality); }, [quality]);
  useEffect(() => { saveDeliveryTarget(deliveryTarget); }, [deliveryTarget]);
  useEffect(() => {
    if (outputPath) {
      const dir = directoryFromPath(outputPath);
      if (dir) saveOutputDir(dir);
    }
  }, [outputPath]);

  // Apply a delivery target: updates linked settings, leaves manual ones alone.
  const handleDeliveryTarget = (target: DeliveryTarget) => {
    const result = applyDeliveryPreset(target, resolutionPreset, quality, linkedResolution, linkedQuality);
    setDeliveryTarget(target);
    setResolutionPreset(result.resolution);
    setQuality(result.quality);
    setLinkedResolution(true);
    setLinkedQuality(true);
  };

  // Manual resolution change: unlinks resolution from the delivery preset.
  const handleResolutionChange = (next: ExportResolutionPreset) => {
    setResolutionPreset(next);
    setLinkedResolution(false);
  };

  // Manual quality change: unlinks quality from the delivery preset.
  const handleQualityChange = (next: ExportQuality) => {
    setQuality(next);
    setLinkedQuality(false);
  };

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
              {/* Social delivery presets */}
              <div style={{ fontWeight: 500, marginBottom: '4px' }}>Delivery Target</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
                {(Object.entries(DELIVERY_PRESETS) as [DeliveryTarget, typeof DELIVERY_PRESETS[DeliveryTarget]][]).map(([key, info]) => (
                  <label key={key} style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                    <input
                      type="radio"
                      name="delivery"
                      checked={deliveryTarget === key}
                      onChange={() => handleDeliveryTarget(key)}
                      style={{ marginTop: '3px' }}
                    />
                    <span>
                      <strong>{info.label}</strong>
                      <div style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)' }}>
                        {info.description}
                      </div>
                    </span>
                  </label>
                ))}
              </div>

              {/* Resolution presets */}
              <div style={{ fontWeight: 500, marginTop: '8px', marginBottom: '4px' }}>
                Output Resolution
                {linkedResolution && deliveryTarget && (
                  <span style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)', fontWeight: 400, marginLeft: '8px' }}>
                    (linked to delivery target)
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
                {(['Source', '720p', '1080p', '4K'] as ExportResolutionPreset[]).map((key) => {
                  const info = RESOLUTION_PRESETS[key];
                  return (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="radio"
                        name="resolution"
                        checked={resolutionPreset === key}
                        onChange={() => handleResolutionChange(key)}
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
                {(['1080pVertical', '4KVertical'] as ExportResolutionPreset[]).map((key) => {
                  const info = RESOLUTION_PRESETS[key];
                  return (
                    <label key={key} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="radio"
                        name="resolution"
                        checked={resolutionPreset === key}
                        onChange={() => handleResolutionChange(key)}
                      />
                      <span>{info.label}</span>
                      <span style={{ color: 'var(--color-text-secondary)', fontSize: '0.85em' }}>
                        ({info.aspectRatio})
                      </span>
                    </label>
                  );
                })}
              </div>

              {/* Quality presets */}
              <div style={{ fontWeight: 500, marginTop: '8px', marginBottom: '4px' }}>
                Quality
                {linkedQuality && deliveryTarget && (
                  <span style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)', fontWeight: 400, marginLeft: '8px' }}>
                    (linked to delivery target)
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '8px' }}>
                {([
                  { key: 'SmallerFile' as ExportQuality, label: 'Smaller File', desc: '0.5× bitrate — good for sharing' },
                  { key: 'Balanced' as ExportQuality, label: 'Balanced', desc: 'Default quality — good for most uses' },
                  { key: 'HigherQuality' as ExportQuality, label: 'Higher Quality', desc: '1.5× bitrate — best for archiving' },
                ]).map(({ key, label, desc }) => (
                  <label key={key} style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                    <input
                      type="radio"
                      name="quality"
                      checked={quality === key}
                      onChange={() => handleQualityChange(key)}
                      style={{ marginTop: '3px' }}
                    />
                    <span>
                      <strong>{label}</strong>
                      <div style={{ fontSize: '0.85em', color: 'var(--color-text-secondary)' }}>{desc}</div>
                    </span>
                  </label>
                ))}
              </div>

              {/* Vertical preset info */}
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
