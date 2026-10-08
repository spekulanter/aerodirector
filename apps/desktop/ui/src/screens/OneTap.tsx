import { useEffect, useRef, useState } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { OneTapStyle } from '../bindings';
import { classifyJob, eligibilityMessage, parseTargetSeconds } from './oneTapModel';
import { selectOneTapJob } from '../project/jobSession';

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  const { mode, state, sessionId } = useProject();
  const { jobs, reconcileJob, ownership, trackJob, acknowledged, acknowledgeJob, refreshed, refreshFailed, retryRefresh } = useJobs();

  const [style, setStyle] = useState<OneTapStyle>('Highlight');
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(30);
  const [customDuration, setCustomDuration] = useState<string>('15');

  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [staleNote, setStaleNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submitInFlight = useRef(false);
  // Only a job provably owned by the current project session is ever shown or
  // resumed; ownership was recorded at submission, not inferred from the path.
  const activeJob = selectOneTapJob(jobs, ownership, acknowledged, sessionId);
  const jobId = activeJob?.id ?? null;
  const disposition = activeJob ? classifyJob(activeJob) : submitting ? 'pending' : null;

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
    project: state === null ? null : { mediaCount: state.media.length, clipCount: state.timeline.clips.length },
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
    if (submitInFlight.current || eligibility !== null || state === null) return;
    const parsed = durationPreset === 'custom' ? parseTargetSeconds(customDuration) : { ok: true as const, seconds: durationPreset };
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return;
    }
    submitInFlight.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    setStaleNote(false);
    const ownerSession = sessionId; // captured before the await
    try {
      const id = await nativeApi.oneTap(state.revision.revision, style, parsed.seconds);
      // Ownership is the submitting session even if the project changed while
      // the command was in flight; such a job is then never adopted.
      trackJob(id, ownerSession);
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
    if (jobId !== null) acknowledgeJob(jobId);
    setStaleNote(false);
    setErrorMsg(null);
  };

  const goToStudio = () => {
    if (jobId !== null && disposition !== 'running' && disposition !== 'pending') acknowledgeJob(jobId);
    setScreen('Studio');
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
      {staleNote && disposition === null && (
        <ErrorBanner message="The project was closed or changed while One Tap was running. Its result was not applied to the current project." />
      )}
      {jobId !== null && refreshFailed.has(jobId) && (
        <div>
          <ErrorBanner message="One Tap finished, but the project could not be refreshed." />
          <Button onClick={() => retryRefresh(jobId)}>Retry refresh</Button>
        </div>
      )}

      {disposition !== null ? (
        <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div>One Tap: {activeJob?.state ?? 'Submitting'}</div>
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
