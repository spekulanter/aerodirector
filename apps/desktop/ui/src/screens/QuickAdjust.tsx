import { useRef, useState, useEffect } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { OneTapStyle, RegenScope } from '../bindings';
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
  QUICK_ADJUST_STARTER_PRESETS,
  formatDurationLabel,
  formatPresetTargetSummary,
  suggestDurationPreset,
  countProtectedClips,
  formatProtectedClipLabel,
  computeAdjustmentSummary,
  formatAdjustmentSummary,
} from './quickAdjustModel';
import type { QuickAdjustPresetDef } from './quickAdjustModel';
import { describeRegeneration } from './regenModel';
import { selectGenerationJob } from '../project/jobSession';
import {
  applyQuickAdjustTransition,
  computeTransitionAction,
  formatQuickAdjustTransitionLabel,
  parseFrameRate,
} from './quickAdjustTransitionIntegration';
import type { QuickAdjustTransitionPreset, RationalRate } from './quickAdjustTransitionIntegration';

interface QuickAdjustProps {
  setScreen: (s: Screen) => void;
}

export function QuickAdjust({ setScreen }: QuickAdjustProps) {
  const { mode, state, sessionId, sequenceRate, edit } = useProject();
  const { jobs, reconcileJob, ownership, acknowledged, acknowledgeJob, refreshFailed, retryRefresh, submitting, anyJobActive, submitGeneration } = useJobs();

  const [scope, setScope] = useState<RegenScope>(DEFAULT_QUICK_ADJUST_SCOPE);
  const [style, setStyle] = useState<OneTapStyle>(DEFAULT_QUICK_ADJUST_STYLE);
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(DEFAULT_QUICK_ADJUST_DURATION_PRESET);
  const [customDuration, setCustomDuration] = useState<string>(DEFAULT_QUICK_ADJUST_CUSTOM_DURATION);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [transitionPreset, setTransitionPreset] = useState<QuickAdjustTransitionPreset>('NONE');

  const [cancelling, setCancelling] = useState(false);
  const [cancelRequested, setCancelRequested] = useState<number | null>(null);
  const [staleNote, setStaleNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Transition auto-apply tracking: prevents double-application and tracks completion.
  // Starts false so the effect fires when disposition becomes 'applied'; set true after
  // the edit completes to prevent re-application. Reset to false when going back to options.
  const transitionAppliedFor = useRef<number | null>(null);
  const [transitionEditDone, setTransitionEditDone] = useState(false);
  // In-flight guard: prevents re-entry while edit(requests) is pending.
  // Only cleared by .finally(), NEVER by reset(). This prevents duplicates if
  // the user resets while an edit is pending.
  const transitionEditInFlight = useRef(false);
  // Failed flag: set on rejection. The effect checks this and skips (no auto-retry).
  // Only cleared by explicit retry button or reset.
  const [transitionFailed, setTransitionFailed] = useState(false);
  // Settled counter: incremented by .finally() after in-flight clears.
  // Triggers a re-render so the effect re-evaluates for the latest applied job
  // (e.g., after reset-during-pending, the new job gets its transition applied).
  // Does NOT affect stale detection — that's the generation counter's job.
  const [transitionSettledCount, setTransitionSettledCount] = useState(0);
  // Generation counter: incremented ONLY by explicit user actions (reset, retry).
  // The .then()/.catch() handlers capture the current generation before starting
  // the edit. If the generation has changed by the time the edit resolves, the
  // handlers skip state updates (stale edit).
  const [transitionGeneration, setTransitionGeneration] = useState(0);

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

  // Auto-apply transition preset after regeneration completes.
  // Uses the same edit API (applyBatch with set_transition requests) so the result
  // is editable and undoable. Runs once per job when disposition becomes 'applied'.
  // Uses exact rational sequence rate to avoid floating-point drift for NTSC rates.
  // Guard logic is delegated to computeTransitionAction (single source of truth).
  const rate: RationalRate | null = parseFrameRate(sequenceRate);
  const defaultRate: RationalRate = { num: 24, den: 1 };
  const effectiveRate = rate ?? defaultRate;
  useEffect(() => {
    const action = computeTransitionAction({
      disposition,
      jobId,
      transitionAppliedFor: transitionAppliedFor.current,
      transitionEditDone,
      transitionEditInFlight: transitionEditInFlight.current,
      transitionFailed,
      clips: state?.timeline.clips ?? null,
      preset: transitionPreset,
      rate: effectiveRate,
    });

    if (action.kind === 'skip') return;
    if (action.kind === 'error') {
      setErrorMsg(action.message);
      setTransitionFailed(true);
      return;
    }
    if (action.kind === 'mark-done') {
      setTransitionEditDone(true);
      return;
    }

    // action.kind === 'apply': submit the edit requests.
    // Capture the current generation for stale detection.
    const capturedGeneration = transitionGeneration;
    const capturedJobId = jobId!;
    transitionEditInFlight.current = true;

    void edit(action.requests)
      .then(() => {
        // Only update state if the generation hasn't changed (not stale).
        setTransitionGeneration((currentGen) => {
          if (currentGen === capturedGeneration) {
            transitionAppliedFor.current = capturedJobId;
            setTransitionEditDone(true);
          }
          return currentGen;
        });
      })
      .catch((err) => {
        // Only update state if the generation hasn't changed (not stale).
        setTransitionGeneration((currentGen) => {
          if (currentGen === capturedGeneration) {
            transitionAppliedFor.current = null;
            setErrorMsg(err instanceof Error ? err.message : String(err));
            // Set failed flag to prevent automatic retry.
            // User must click "Retry transition" to re-attempt.
            setTransitionFailed(true);
          }
          return currentGen;
        });
      })
      .finally(() => {
        transitionEditInFlight.current = false;
        // Trigger a re-render so the effect re-evaluates for the latest applied job.
        // Uses a separate counter (not generation) so rejection doesn't auto-retry.
        setTransitionSettledCount((c) => c + 1);
      });
  }, [disposition, jobId, state, transitionPreset, effectiveRate, edit, transitionEditDone, transitionFailed, transitionGeneration, transitionSettledCount]);

  const clipCount = state?.timeline.clips.length ?? 0;
  const protectedCount = state ? countProtectedClips(state.timeline.clips) : 0;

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
    // Reset transition tracking for next job.
    // Do NOT clear transitionEditInFlight — it's only cleared by .finally().
    // Increment the generation so any pending edit's .then()/.catch() handlers
    // see a stale generation and skip state updates (prevents duplicates).
    transitionAppliedFor.current = null;
    setTransitionEditDone(false);
    setTransitionFailed(false);
    setTransitionGeneration((g) => g + 1);
  };

  const handleResetDefaults = () => {
    setScope(DEFAULT_QUICK_ADJUST_SCOPE);
    setStyle(DEFAULT_QUICK_ADJUST_STYLE);
    setDurationPreset(DEFAULT_QUICK_ADJUST_DURATION_PRESET);
    setCustomDuration(DEFAULT_QUICK_ADJUST_CUSTOM_DURATION);
    setSelectedPresetId(null);
    setTransitionPreset('NONE');
    setErrorMsg(null);
  };

  const handleSelectPreset = (preset: QuickAdjustPresetDef) => {
    setStyle(preset.style);
    setDurationPreset(preset.durationPreset);
    setCustomDuration(preset.customDuration);
    setScope(preset.scope);
    setSelectedPresetId(preset.id);
    setErrorMsg(null);
  };

  // "Go to Studio" acknowledges the job and navigates.
  const goToStudio = () => {
    if (jobId !== null && disposition !== 'running' && disposition !== 'pending') acknowledgeJob(jobId);
    setScreen('Studio');
  };

  const targetSeconds = durationPreset === 'custom'
    ? (parseTargetSeconds(customDuration).ok ? parseTargetSeconds(customDuration).seconds : null)
    : durationPreset;
  const adjustmentSummary = state && clipCount > 0
    ? computeAdjustmentSummary({ clips: state.timeline.clips, targetSeconds })
    : null;
  const adjustmentLabels = adjustmentSummary ? formatAdjustmentSummary(adjustmentSummary) : null;
  const selectedPreset = selectedPresetId
    ? QUICK_ADJUST_STARTER_PRESETS.find((p) => p.id === selectedPresetId) ?? null
    : null;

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
      {errorMsg && (
        <div>
          <ErrorBanner message={errorMsg} />
          {disposition === 'applied' && transitionFailed && (
            <Button onClick={() => { setErrorMsg(null); setTransitionFailed(false); setTransitionGeneration((g) => g + 1); }}>
              Retry transition
            </Button>
          )}
        </div>
      )}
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
            <label><strong>Starter presets</strong></label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {QUICK_ADJUST_STARTER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '4px',
                    border: selectedPresetId === preset.id ? '2px solid #0066cc' : '1px solid #ccc',
                    background: selectedPresetId === preset.id ? '#e6f0ff' : '#fff',
                    cursor: 'pointer',
                    fontWeight: selectedPresetId === preset.id ? 600 : 400,
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {selectedPreset && (
              <small style={{ color: '#555' }}>
                {formatPresetTargetSummary(selectedPreset)}
              </small>
            )}
          </div>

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
            {clipCount > 0 && (
              <small style={{ color: '#666' }}>
                {formatProtectedClipLabel(protectedCount, clipCount)}
              </small>
            )}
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
            <label><strong>Transition</strong></label>
            <label>
              <input type="radio" checked={transitionPreset === 'NONE'} onChange={() => setTransitionPreset('NONE')} />
              {formatQuickAdjustTransitionLabel('NONE')}
            </label>
            <label>
              <input type="radio" checked={transitionPreset === 'FADE_SHORT'} onChange={() => setTransitionPreset('FADE_SHORT')} />
              {formatQuickAdjustTransitionLabel('FADE_SHORT')}
            </label>
            <label>
              <input type="radio" checked={transitionPreset === 'FADE_MEDIUM'} onChange={() => setTransitionPreset('FADE_MEDIUM')} />
              {formatQuickAdjustTransitionLabel('FADE_MEDIUM')}
            </label>
            <label>
              <input type="radio" checked={transitionPreset === 'FADE_LONG'} onChange={() => setTransitionPreset('FADE_LONG')} />
              {formatQuickAdjustTransitionLabel('FADE_LONG')}
            </label>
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

          {adjustmentLabels && (
            <div role="status" aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '8px', background: '#f5f5f5', borderRadius: '4px' }}>
              <div>{adjustmentLabels.currentLabel}</div>
              <div>{adjustmentLabels.targetLabel}</div>
              <div><strong>{adjustmentLabels.deltaLabel}</strong></div>
            </div>
          )}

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