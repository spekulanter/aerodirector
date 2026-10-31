import { LOOKS } from '../studio/lookModel';
import { MusicGenerator } from '../components/MusicGenerator';
import { useRef, useState, useEffect } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { CreativeLook, RegenScope } from '../bindings';
import { classifyJob, parseTargetSeconds } from './oneTapModel';
import {
  quickAdjustEligibilityMessage,
  quickAdjustSubmitBlockReason,
  quickAdjustExplainer,
  DEFAULT_QUICK_ADJUST_SCOPE,
  DEFAULT_QUICK_ADJUST_STYLE,
  DEFAULT_QUICK_ADJUST_DURATION_PRESET,
  DEFAULT_QUICK_ADJUST_CUSTOM_DURATION,
  QUICK_ADJUST_SCOPE_OPTIONS,
  formatDurationLabel,
  suggestDurationPreset,
} from './quickAdjustModel';
import { describeRegeneration } from './regenModel';
import { selectGenerationJob } from '../project/jobSession';
import { useStylePreference } from './useStylePreference';
import { TRANSITION_AMOUNT_OPTIONS, transitionRequests, type TransitionAmount } from './quickAdjustTransitions';

interface QuickAdjustProps {
  setScreen: (s: Screen) => void;
}

export function QuickAdjust({ setScreen }: QuickAdjustProps) {
  const { mode, state, sessionId, edit } = useProject();
  const { jobs, reconcileJob, ownership, acknowledged, acknowledgeJob, refreshFailed, retryRefresh, submitting, anyJobActive, submitGeneration } = useJobs();

  const [scope, setScope] = useState<RegenScope>(DEFAULT_QUICK_ADJUST_SCOPE);
  const [style, setStyle] = useStylePreference();
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(DEFAULT_QUICK_ADJUST_DURATION_PRESET);
  const [customDuration, setCustomDuration] = useState<string>(DEFAULT_QUICK_ADJUST_CUSTOM_DURATION);

  const [transitionAmount, setTransitionAmount] = useState<TransitionAmount>('all');
  const [cancelling, setCancelling] = useState(false);
  const [cancelRequested, setCancelRequested] = useState<number | null>(null);
  const [staleNote, setStaleNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Music is a normal undoable project edit, applied immediately; it does not
  // wait for a regeneration and is not touched by one.
  const editBusy = anyJobActive || submitting;
  const handlePickSoundtrack = async () => {
    try {
      const path = await nativeApi.pickAudioFilePath();
      if (path === null) return;
      await edit({ type: 'set_background_music', file_path: path, volume_db: state?.background_music?.volume_db ?? 0 });
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
    }
  };
  // The look is a project-wide undoable edit, applied at once and rendered into
  // the preview and every export.
  const handleLook = async (look: CreativeLook) => {
    if (look === (state?.look ?? 'none')) return;
    await edit({ type: 'set_look', look });
  };
  const handleClearSoundtrack = async () => {
    await edit({ type: 'set_background_music', file_path: null, volume_db: 0 });
  };
  // Transitions are applied now, as one undoable batch, to unprotected clips only.
  const transitionEdits = transitionRequests(state?.timeline.clips ?? [], transitionAmount);
  const handleApplyTransitions = async () => {
    if (transitionEdits.length === 0) return;
    await edit(transitionEdits);
  };

  // Quick Adjust shows only jobs owned by the current project session.
  // It always submits 'Regenerate' kind, never 'OneTap'.
  const activeJob = selectGenerationJob(jobs, ownership, acknowledged, sessionId);
  const jobId = activeJob?.id ?? null;
  const disposition = activeJob ? classifyJob(activeJob) : submitting ? 'pending' : null;

  // The displayed job disappearing while in flight means the project session
  // ended (close, switch, direct unsaved A -> unsaved B).
  // Session switches reset stale tracking: the new session's jobs are unrelated
  // to any job that was running in the previous session.
  const lastRunning = useRef(false);
  useEffect(() => {
    lastRunning.current = false;
    setStaleNote(false);
  }, [sessionId]);
  useEffect(() => {
    if (disposition === null && lastRunning.current) setStaleNote(true);
    lastRunning.current = disposition === 'running';
  }, [disposition]);

  const clipCount = state?.timeline.clips.length ?? 0;

  // Auto-select the duration preset closest to the current timeline duration.
  // Runs once when clips become available (initial load or project switch).
  const durationPresets = [30, 60, 90] as const;
  useEffect(() => {
    if (!state || clipCount === 0) return;
    const currentSec = Math.max(...state.timeline.clips.map((c) => c.sequence_start + c.duration));
    const suggestion = suggestDurationPreset(currentSec, durationPresets);
    setDurationPreset(suggestion.preset);
    setCustomDuration(suggestion.customValue);
  }, [state, clipCount]);

  const eligibility = quickAdjustEligibilityMessage({
    mode,
    project: state === null ? null : { mediaCount: state.media.length, clipCount },
  });
  const blockReason = quickAdjustSubmitBlockReason({
    eligibility,
    submitting,
    generationActive: activeJob !== undefined,
    otherJobActive: anyJobActive,
  });

  // Quick Adjust does NOT auto-jump to Studio on completion.
  // The user stays on the screen to compare the kept/changed summary.

  const handleSubmit = async () => {
    if (blockReason !== null || state === null) return;
    const parsed = durationPreset === 'custom' ? parseTargetSeconds(customDuration) : { ok: true as const, seconds: durationPreset };
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return;
    }
    setErrorMsg(null);
    setStaleNote(false);
    // Quick Adjust ALWAYS submits 'Regenerate' kind, never 'OneTap'.
    // The job store captures the session before awaiting, deduplicates, and
    // keeps ownership correct even if this screen unmounts meanwhile.
    const error = await submitGeneration('Regenerate', state.revision.revision, style, parsed.seconds, scope);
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

  // "Back to options" resets after a completed/failed job.
  const reset = () => {
    if (jobId !== null) acknowledgeJob(jobId);
    setStaleNote(false);
    setErrorMsg(null);
    setCancelRequested(null);
  };

  const handleResetDefaults = () => {
    setScope(DEFAULT_QUICK_ADJUST_SCOPE);
    setStyle(DEFAULT_QUICK_ADJUST_STYLE);
    setDurationPreset(DEFAULT_QUICK_ADJUST_DURATION_PRESET);
    setCustomDuration(DEFAULT_QUICK_ADJUST_CUSTOM_DURATION);
    setErrorMsg(null);
  };

  // "Go to Studio" acknowledges the job and navigates.
  const goToStudio = () => {
    if (jobId !== null && disposition !== 'running' && disposition !== 'pending') acknowledgeJob(jobId);
    setScreen('Studio');
  };

  const regenSummary = activeJob?.completion?.regeneration ?? null;
  const regenView = regenSummary ? describeRegeneration(regenSummary) : null;
  const progress =
    activeJob?.percent ??
    (activeJob?.frames_done != null && activeJob.total_frames != null && activeJob.total_frames > 0
      ? (activeJob.frames_done / activeJob.total_frames) * 100
      : null);

  return (
    <div className="Home">
      <h2>Quick Adjust</h2>

      {disposition === null && blockReason !== null && <ErrorBanner message={blockReason} />}
      {disposition === null && blockReason === null && <div role="note">{quickAdjustExplainer(scope)}</div>}
      {errorMsg && <ErrorBanner message={errorMsg} />}
      {disposition === 'failed' && activeJob?.error && (
        <ErrorBanner message={`${activeJob.error.code}: ${activeJob.error.message}`} />
      )}
      {disposition === 'applied_unsaved' && activeJob?.error && (
        <ErrorBanner
          message={`Regeneration was applied to the timeline, but the project could not be saved (${activeJob.error.code}). Save the project manually.`}
        />
      )}
      {staleNote && disposition === null && (
        <ErrorBanner message="The project was closed or changed while the job was running. Its result was not applied to the current project." />
      )}
      {jobId !== null && refreshFailed.has(jobId) && (
        <div>
          <ErrorBanner message="Regeneration finished, but the project could not be refreshed." />
          <Button onClick={() => retryRefresh(jobId)}>Retry refresh</Button>
        </div>
      )}

      {disposition !== null ? (
        <div style={{ marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div>Regenerate: {activeJob?.state ?? 'Submitting'}</div>
          {disposition === 'running' && progress !== null && <ProgressBar progress={progress} />}
          {disposition === 'applied' && cancelRequested === jobId && (
            <div>Cancel was requested, but the job had already finished{regenView?.tone === 'noop' ? '.' : ' and its result was applied.'}</div>
          )}
          {disposition === 'applied' && regenView && (
            <div role="status">
              <strong>{regenView.headline}</strong>
              {regenView.lines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          )}
          <div className="Home-actions" style={{ marginTop: '20px' }}>
            {(disposition === 'running' || disposition === 'pending') && (
              <Button onClick={() => void handleCancel()} disabled={cancelling || disposition === 'pending'}>
                Cancel Regenerate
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
            <label><strong>Scope</strong></label>
            {QUICK_ADJUST_SCOPE_OPTIONS.map((opt) => (
              <label key={opt.scope}>
                <input
                  type="radio"
                  name="scope"
                  checked={scope === opt.scope}
                  onChange={() => setScope(opt.scope)}
                />
                {opt.label}
              </label>
            ))}
          </div>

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
            <label><strong>Soundtrack</strong></label>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <button type="button" disabled={editBusy} onClick={handlePickSoundtrack}>
                {state?.background_music ? 'Change music…' : 'Choose music…'}
              </button>
              {state?.background_music && (
                <>
                  <span>{state.background_music.file_path.split(/[\\/]/).pop()}</span>
                  <button type="button" disabled={editBusy} onClick={handleClearSoundtrack}>Clear</button>
                </>
              )}
            </div>
          </div>

          {mode === 'native' && <MusicGenerator disabled={editBusy} />}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Look</strong></label>
            {LOOKS.map(({ value, label }) => (
              <label key={value}>
                <input
                  type="radio"
                  name="creative-look"
                  disabled={editBusy}
                  checked={(state?.look ?? 'none') === value}
                  onChange={() => void handleLook(value)}
                />
                {label}
              </label>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Transitions</strong></label>
            {TRANSITION_AMOUNT_OPTIONS.map((opt) => (
              <label key={opt.amount}>
                <input
                  type="radio"
                  name="transition-amount"
                  checked={transitionAmount === opt.amount}
                  onChange={() => setTransitionAmount(opt.amount)}
                />
                {opt.label}
              </label>
            ))}
            <button type="button" disabled={editBusy || transitionEdits.length === 0} onClick={handleApplyTransitions}>
              {transitionEdits.length === 0 ? 'Nothing to change' : `Apply to ${transitionEdits.length} cut${transitionEdits.length === 1 ? '' : 's'}`}
            </button>
            <span style={{ fontSize: '12px' }}>Protected clips are left as they are.</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Target Duration</strong></label>
            {durationPresets.map((secs) => (
              <label key={secs}>
                <input type="radio" checked={durationPreset === secs} onChange={() => setDurationPreset(secs)} />
                {formatDurationLabel(secs)}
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
            <Button onClick={() => setScreen('Studio')}>Back</Button>
            <Button onClick={handleResetDefaults}>Reset to defaults</Button>
            <Button primary onClick={() => void handleSubmit()} disabled={blockReason !== null}>
              {scope === 'EndOfTimeline' ? 'Regenerate tail' : 'Regenerate all unprotected parts'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}