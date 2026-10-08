import { useEffect, useRef, useState } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { OneTapStyle } from '../bindings';
import { classifyJob, eligibilityMessage, findActiveOneTapJob, nextSessionLost, parseTargetSeconds } from './oneTapModel';

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  const { mode, state, refresh } = useProject();
  const { jobs, reconcileJob } = useJobs();

  const [style, setStyle] = useState<OneTapStyle>('Highlight');
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(30);
  const [customDuration, setCustomDuration] = useState<string>('15');

  // Re-entering the screen while a job runs resumes it rather than losing it.
  const [jobId, setJobId] = useState<number | null>(() => findActiveOneTapJob(jobs)?.id ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [sessionLost, setSessionLost] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submitInFlight = useRef(false);
  const handledJob = useRef<number | null>(null);
  const submittedPath = useRef<string | null>(state?.project_path ?? null);

  const activeJob = jobId !== null ? jobs[jobId] : undefined;
  const disposition = jobId === null ? null : classifyJob(activeJob, sessionLost);

  const projectOpen = state !== null;
  const projectPath = state?.project_path ?? null;
  useEffect(() => {
    if (jobId === null) return;
    setSessionLost((lost) => nextSessionLost(lost, submittedPath.current, projectOpen ? { projectPath } : null));
  }, [jobId, projectOpen, projectPath]);

  const eligibility = eligibilityMessage({
    mode,
    project: state === null ? null : { mediaCount: state.media.length, clipCount: state.timeline.clips.length },
  });

  const applied = disposition === 'applied' || disposition === 'applied_unsaved';
  useEffect(() => {
    if (jobId === null || !applied || handledJob.current === jobId) return;
    handledJob.current = jobId;
    // The backend already applied the plan; the UI only pulls the real state.
    void refresh().then((ok) => {
      if (!ok) {
        setRefreshFailed(true);
        return;
      }
      if (disposition === 'applied') setScreen('Studio');
    });
  }, [jobId, applied, disposition, refresh, setScreen]);

  const handleSubmit = async () => {
    if (submitInFlight.current || eligibility !== null || state === null) return;
    const parsed = durationPreset === 'custom' ? parseTargetSeconds(customDuration) : { ok: true as const, seconds: durationPreset };
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return;
    }
    submitInFlight.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      submittedPath.current = state.project_path;
      const id = await nativeApi.oneTap(state.revision.revision, style, parsed.seconds);
      setSessionLost(false);
      setRefreshFailed(false);
      handledJob.current = null;
      setJobId(id);
      // Events may have arrived before the id; pull the authoritative status.
      await reconcileJob(id);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (jobId === null || cancelling) return;
    setCancelling(true);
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
    setJobId(null);
    setSessionLost(false);
    setRefreshFailed(false);
    setErrorMsg(null);
  };

  const summary = activeJob?.completion?.one_tap ?? null;
  const progress =
    activeJob?.percent ??
    (activeJob?.frames_done != null && activeJob.total_frames != null && activeJob.total_frames > 0
      ? (activeJob.frames_done / activeJob.total_frames) * 100
      : null);

  return (
    <div className="Home">
      <h2>One Tap</h2>

      {disposition === null && eligibility !== null && <ErrorBanner message={eligibility} />}
      {errorMsg && <ErrorBanner message={errorMsg} />}
      {disposition === 'failed' && activeJob?.error && (
        <ErrorBanner message={`${activeJob.error.code}: ${activeJob.error.message}`} />
      )}
      {disposition === 'applied_unsaved' && activeJob?.error && (
        <ErrorBanner
          message={`One Tap was applied to the timeline, but the project could not be saved (${activeJob.error.code}). Save the project manually.`}
        />
      )}
      {disposition === 'stale' && (
        <ErrorBanner message="The project was closed or changed while One Tap was running. Its result was not applied to the current project." />
      )}
      {refreshFailed && <ErrorBanner message="One Tap finished, but the project could not be refreshed. Retry from Studio." />}

      {disposition !== null ? (
        <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div>One Tap: {disposition === 'stale' ? 'abandoned' : (activeJob?.state ?? 'Submitting')}</div>
          {disposition === 'running' && progress !== null && <ProgressBar progress={progress} />}
          {applied && summary && (
            <div>
              {summary.clips} clips, {summary.achieved_frames} of {summary.target_frames} frames
              {summary.shortfall_reason ? ` (shortfall: ${summary.shortfall_reason})` : ''}
            </div>
          )}
          <div className="Home-actions" style={{ marginTop: '20px' }}>
            {(disposition === 'running' || disposition === 'pending') && (
              <Button onClick={() => void handleCancel()} disabled={cancelling || disposition === 'pending'}>
                Cancel One Tap
              </Button>
            )}
            {disposition !== 'running' && disposition !== 'pending' && (
              <>
                {(disposition === 'failed' || disposition === 'cancelled' || disposition === 'stale') && (
                  <Button onClick={reset}>Back to options</Button>
                )}
                <Button onClick={() => setScreen('Studio')}>Go to Studio</Button>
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

          <div className="Home-actions" style={{ marginTop: '20px' }}>
            <Button onClick={() => setScreen('Home')}>Back</Button>
            <Button primary onClick={() => void handleSubmit()} disabled={eligibility !== null || submitting}>
              Generate
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
