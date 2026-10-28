import { useEffect, useRef, useState } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { OneTapStyle } from '../bindings';
import { classifyJob, eligibilityMessage, generationKind, parseTargetSeconds, REGENERATE_EXPLAINER, submitBlockReason, validateSoundtrackPath, type SoundtrackMix } from './oneTapModel';
import { describeRegeneration } from './regenModel';
import { selectGenerationJob } from '../project/jobSession';

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  const { mode, state, sessionId } = useProject();
  const { jobs, reconcileJob, ownership, acknowledged, acknowledgeJob, refreshed, refreshFailed, retryRefresh, submitting, anyJobActive, submitGeneration } = useJobs();

  const [style, setStyle] = useState<OneTapStyle>('Highlight');
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(30);
  const [customDuration, setCustomDuration] = useState<string>('15');
  const [soundtrackPath, setSoundtrackPath] = useState<string | null>(null);
  const [soundtrackMix, setSoundtrackMix] = useState<SoundtrackMix>('Balanced');

  const [cancelling, setCancelling] = useState(false);
  const [cancelRequested, setCancelRequested] = useState<number | null>(null);
  const [staleNote, setStaleNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Only a job provably owned by the current project session is ever shown or
  // resumed; ownership was recorded at submission, not inferred from the path.
  // The initial plan and a tail regeneration are told apart by the job's kind.
  const activeJob = selectGenerationJob(jobs, ownership, acknowledged, sessionId);
  const jobId = activeJob?.id ?? null;
  const disposition = activeJob ? classifyJob(activeJob) : submitting ? 'pending' : null;
  const clipCount = state?.timeline.clips.length ?? 0;
  const formKind = generationKind(clipCount);
  const shownKind = activeJob?.kind === 'Regenerate' ? 'Regenerate' : activeJob?.kind === 'OneTap' ? 'OneTap' : formKind;
  const label = shownKind === 'Regenerate' ? 'Regenerate' : 'One Tap';

  // Seen in flight during this mount: eligible for the automatic jump to Studio.
  // A result that was already finished on entry is shown instead of navigated.
  const watched = useRef<number | null>(null);
  if (jobId !== null && (disposition === 'running' || disposition === 'pending')) watched.current = jobId;

  // The displayed job disappearing while in flight means the project session
  // ended (close, switch, direct unsaved A -> unsaved B).
  const lastRunning = useRef(false);
  useEffect(() => {
    if (disposition === null && lastRunning.current) setStaleNote(true);
    lastRunning.current = disposition === 'running';
  }, [disposition]);

  const eligibility = eligibilityMessage({
    mode,
    project: state === null ? null : { mediaCount: state.media.length, clipCount },
  });
  const blockReason = submitBlockReason({
    eligibility,
    submitting,
    generationActive: activeJob !== undefined,
    otherJobActive: anyJobActive,
  });

  const applied = disposition === 'applied';
  const refreshDone = jobId !== null && refreshed.has(jobId);
  useEffect(() => {
    if (applied && jobId !== null && refreshDone && watched.current === jobId) {
      watched.current = null;
      setScreen('Studio');
    }
  }, [applied, jobId, refreshDone, setScreen]);

  const handleSubmit = async () => {
    if (blockReason !== null || state === null) return;
    const parsed = durationPreset === 'custom' ? parseTargetSeconds(customDuration) : { ok: true as const, seconds: durationPreset };
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return;
    }
    const sv = validateSoundtrackPath(soundtrackPath);
    if (sv !== null && !sv.ok) {
      setErrorMsg(sv.message);
      return;
    }
    setErrorMsg(null);
    setStaleNote(false);
    // The job store captures the session before awaiting, deduplicates, and
    // keeps ownership correct even if this screen unmounts meanwhile.
    const error = await submitGeneration(formKind, state.revision.revision, style, parsed.seconds, formKind === 'OneTap' ? soundtrackPath : null, formKind === 'OneTap' ? soundtrackMix : undefined);
    if (error !== null) setErrorMsg(error);
  };

  const handleCancel = async () => {
    if (jobId === null || cancelling) return;
    setCancelling(true);
    setCancelRequested(jobId);
    try {
      await nativeApi.cancelJob(jobId);
      await reconcileJob(jobId);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
    } finally {
      setCancelling(false);
    }
  };

  const reset = () => {
    if (jobId !== null) acknowledgeJob(jobId);
    setStaleNote(false);
    setErrorMsg(null);
  };

  const handlePickSoundtrack = async () => {
    const picked = await nativeApi.pickAudioFilePath();
    if (picked !== null) setSoundtrackPath(picked);
  };

  const soundtrackValidation = validateSoundtrackPath(soundtrackPath);

  const goToStudio = () => {
    if (jobId !== null && disposition !== 'running' && disposition !== 'pending') acknowledgeJob(jobId);
    setScreen('Studio');
  };

  const summary = activeJob?.completion?.one_tap ?? null;
  const regenSummary = activeJob?.completion?.regeneration ?? null;
  const regenView = regenSummary ? describeRegeneration(regenSummary) : null;
  const regenNoop = regenView?.tone === 'noop';
  const progress =
    activeJob?.percent ??
    (activeJob?.frames_done != null && activeJob.total_frames != null && activeJob.total_frames > 0
      ? (activeJob.frames_done / activeJob.total_frames) * 100
      : null);

  return (
    <div className="Home">
      <h2>{label}</h2>

      {disposition === null && blockReason !== null && <ErrorBanner message={blockReason} />}
      {disposition === null && blockReason === null && formKind === 'Regenerate' && <div role="note">{REGENERATE_EXPLAINER}</div>}
      {errorMsg && <ErrorBanner message={errorMsg} />}
      {disposition === 'failed' && activeJob?.error && (
        <ErrorBanner message={`${activeJob.error.code}: ${activeJob.error.message}`} />
      )}
      {disposition === 'applied_unsaved' && activeJob?.error && (
        <ErrorBanner
          message={`${label} was applied to the timeline, but the project could not be saved (${activeJob.error.code}). Save the project manually.`}
        />
      )}
      {staleNote && disposition === null && (
        <ErrorBanner message="The project was closed or changed while the job was running. Its result was not applied to the current project." />
      )}
      {jobId !== null && refreshFailed.has(jobId) && (
        <div>
          <ErrorBanner message={`${label} finished, but the project could not be refreshed.`} />
          <Button onClick={() => retryRefresh(jobId)}>Retry refresh</Button>
        </div>
      )}

      {disposition !== null ? (
        <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div>{label}: {activeJob?.state ?? 'Submitting'}</div>
          {disposition === 'running' && progress !== null && <ProgressBar progress={progress} />}
          {applied && cancelRequested === jobId && (
            <div>Cancel was requested, but the job had already finished{regenNoop ? '.' : ' and its result was applied.'}</div>
          )}
          {applied && regenView && (
            <div role="status">
              <strong>{regenView.headline}</strong>
              {regenView.lines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          )}
          {applied && summary && (
            <div>
              {summary.clips} clips, {summary.achieved_frames} of {summary.target_frames} frames
              {summary.shortfall_reason ? ` (shortfall: ${summary.shortfall_reason})` : ''}
            </div>
          )}
          <div className="Home-actions" style={{ marginTop: '20px' }}>
            {(disposition === 'running' || disposition === 'pending') && (
              <Button onClick={() => void handleCancel()} disabled={cancelling || disposition === 'pending'}>
                Cancel {label}
              </Button>
            )}
            {disposition !== 'running' && disposition !== 'pending' && (
              <>
                {(disposition === 'failed' || disposition === 'cancelled' || disposition === 'applied' || disposition === 'applied_unsaved') && (
                  <Button onClick={reset}>Back to options</Button>
                )}
                <Button onClick={goToStudio}>Go to Studio</Button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '400px', margin: '0 auto' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Style</strong></label>
            <label>
              <input type="radio" checked={style === 'Highlight'} onChange={() => setStyle('Highlight')} />
              Highlight
            </label>
            <label>
              <input type="radio" checked={style === 'Cinematic'} onChange={() => setStyle('Cinematic')} />
              Cinematic
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Target Duration</strong></label>
            {[30, 60, 90].map((secs) => (
              <label key={secs}>
                <input type="radio" checked={durationPreset === secs} onChange={() => setDurationPreset(secs)} />
                {secs} seconds
              </label>
            ))}
            <label>
              <input type="radio" checked={durationPreset === 'custom'} onChange={() => setDurationPreset('custom')} />
              Custom
              {durationPreset === 'custom' && (
                <input
                  type="number"
                  value={customDuration}
                  onChange={(e) => setCustomDuration(e.target.value)}
                  style={{ marginLeft: '8px', width: '60px' }}
                  min="1"
                  step="1"
                />
              )}
            </label>
          </div>

          {formKind === 'OneTap' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label><strong>Soundtrack</strong> (optional)</label>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <Button onClick={() => void handlePickSoundtrack()}>Choose file</Button>
                {soundtrackPath !== null && (
                  <Button onClick={() => setSoundtrackPath(null)}>Clear</Button>
                )}
              </div>
              {soundtrackValidation !== null && soundtrackValidation.ok && (
                <div style={{ fontSize: '0.85em', color: '#2e7d32' }} role="status">
                  Soundtrack: {soundtrackValidation.fileName}
                </div>
              )}
              {soundtrackValidation !== null && !soundtrackValidation.ok && (
                <div style={{ fontSize: '0.85em', color: '#c62828' }} role="alert">
                  {soundtrackValidation.message}
                </div>
              )}
              {soundtrackPath === null && (
                <div style={{ fontSize: '0.85em', color: '#666' }}>
                  No soundtrack — source clip audio will be used as-is.
                </div>
              )}
              {soundtrackPath !== null && soundtrackValidation?.ok && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' }}>
                  <label style={{ fontSize: '0.9em' }}><strong>Soundtrack Level</strong></label>
                  {(['Subtle', 'Balanced', 'Prominent'] as const).map((mix) => (
                    <label key={mix} style={{ fontSize: '0.85em' }}>
                      <input type="radio" checked={soundtrackMix === mix} onChange={() => setSoundtrackMix(mix)} />
                      {mix}
                      {mix === 'Subtle' && ' (−12 dB)'}
                      {mix === 'Balanced' && ' (−6 dB)'}
                      {mix === 'Prominent' && ' (0 dB)'}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="Home-actions" style={{ marginTop: '20px' }}>
            <Button onClick={() => setScreen('Home')}>Back</Button>
            <Button primary onClick={() => void handleSubmit()} disabled={blockReason !== null}>
              {formKind === 'Regenerate' ? 'Regenerate tail' : 'Generate'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
