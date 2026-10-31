import { useEffect, useReducer, useRef, useState } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { CreativeLook, OneTapBookendFade, TransitionKind } from '../bindings';
import { LOOKS } from '../studio/lookModel';
import { TRANSITION_KINDS, TRANSITION_KIND_LABELS } from '../studio/transitionPresetModel';
import { ONE_TAP_TEMPLATES, type OneTapTemplate } from './oneTapTemplates';
import { transitionRequests } from './quickAdjustTransitions';
import { classifyJob, eligibilityMessage, generationKind, parseTargetSeconds, planContextSummary, submitBlockReason, timelineExplainer } from './oneTapModel';
import { describeRegeneration } from './regenModel';
import { selectGenerationJob } from '../project/jobSession';
import { initialOneTapStaleState, oneTapStaleReducer } from './oneTapSession';
import { useStylePreference } from './useStylePreference';

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  const { mode, state, sessionId, refresh, edit } = useProject();
  const { jobs, reconcileJob, ownership, acknowledged, acknowledgeJob, refreshed, refreshFailed, retryRefresh, submitting, anyJobActive, submitGeneration } = useJobs();

  const [style, setStyle] = useStylePreference();
  const [bookendFade, setBookendFade] = useState<OneTapBookendFade>('Normal');
  const [soundtrack, setSoundtrack] = useState<string | null>(null);
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(30);
  const [customDuration, setCustomDuration] = useState<string>('15');
  // Look and transitions chosen here (a template fills them in); the look is
  // applied before generation, the transitions once the plan has been applied.
  const [look, setLook] = useState<CreativeLook | null>(null);
  const [transition, setTransition] = useState<{ kind: TransitionKind; frames: number } | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const pendingTransition = useRef<{ kind: TransitionKind; frames: number } | null>(null);

  const applyTemplate = (t: OneTapTemplate) => {
    setTemplateId(t.id);
    setStyle(t.style);
    setBookendFade(t.bookendFade);
    if ([30, 60, 90].includes(t.seconds)) {
      setDurationPreset(t.seconds);
    } else {
      setDurationPreset('custom');
      setCustomDuration(String(t.seconds));
    }
    setLook(t.look);
    setTransition(t.transition);
  };

  const [cancelling, setCancelling] = useState(false);
  const [cancelRequested, setCancelRequested] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Only a job provably owned by the current project session is ever shown or
  // resumed; ownership was recorded at submission, not inferred from the path.
  // The initial plan and a tail regeneration are told apart by the job's kind.
  const activeJob = selectGenerationJob(jobs, ownership, acknowledged, sessionId);
  const jobId = activeJob?.id ?? null;
  const disposition = activeJob ? classifyJob(activeJob) : submitting ? 'pending' : null;
  useEffect(() => {
    if (disposition !== null) return;
    const handler = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.isContentEditable) return;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;
      if (event.key === 'h' || event.key === 'H') {
        setStyle('Highlight');
      } else if (event.key === 'c' || event.key === 'C') {
        setStyle('Cinematic');
      } else if (event.key >= '1' && event.key <= '4') {
        const presets: (number | 'custom')[] = [30, 60, 90, 'custom'];
        setDurationPreset(presets[Number(event.key) - 1]);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [disposition, setStyle, setDurationPreset]);
  const clipCount = state?.timeline.clips.length ?? 0;
  const formKind = generationKind(clipCount);
  const shownKind = activeJob?.kind === 'Regenerate' ? 'Regenerate' : activeJob?.kind === 'OneTap' ? 'OneTap' : formKind;
  const label = shownKind === 'Regenerate' ? 'Regenerate' : 'One Tap';

  // Seen in flight during this mount: eligible for the automatic jump to Studio.
  // A result that was already finished on entry is shown instead of navigated.
  const watched = useRef<number | null>(null);
  if (jobId !== null && (disposition === 'running' || disposition === 'pending')) watched.current = jobId;

  // The displayed job is scoped to the project session that submitted it, so
  // losing it inside that session is a real loss worth a note, while a session
  // change is not: the new session's jobs are unrelated and tracking starts
  // over (see oneTapSession.ts for the transition rules).
  const [staleState, dispatchStale] = useReducer(oneTapStaleReducer, initialOneTapStaleState);
  useEffect(() => {
    dispatchStale({ type: 'observe', session: sessionId, disposition });
  }, [sessionId, disposition]);
  const staleNote = staleState.stale;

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
      const wanted = pendingTransition.current;
      pendingTransition.current = null;
      const requests = wanted && state ? transitionRequests(state.timeline.clips, 'all', wanted) : [];
      if (requests.length > 0) {
        // One undoable batch on the unprotected clips the plan just made.
        void edit(requests).finally(() => setScreen('Studio'));
      } else {
        setScreen('Studio');
      }
    }
  }, [applied, jobId, refreshDone, setScreen, state, edit]);

  const handleSubmit = async () => {
    if (blockReason !== null || state === null) return;
    const parsed = durationPreset === 'custom' ? parseTargetSeconds(customDuration) : { ok: true as const, seconds: durationPreset };
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return;
    }
    setErrorMsg(null);
    dispatchStale({ type: 'dismiss' });
    // The job store captures the session before awaiting, deduplicates, and
    // keeps ownership correct even if this screen unmounts meanwhile.
    let revision = state.revision.revision;
    // The soundtrack is an ordinary undoable project edit applied before the
    // plan, so the generation job runs against the revision that includes it.
    if (soundtrack !== null && formKind === 'OneTap') {
      try {
        revision = await nativeApi.applyEdit(revision, {
          type: 'set_background_music',
          file_path: soundtrack,
          volume_db: state.background_music?.volume_db ?? 0,
        });
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
        return;
      }
    }
    if (look !== null && formKind === 'OneTap' && look !== (state.look ?? 'none')) {
      try {
        revision = await nativeApi.applyEdit(revision, { type: 'set_look', look });
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
        return;
      }
    }
    pendingTransition.current = formKind === 'OneTap' ? transition : null;
    const error = await submitGeneration(formKind, revision, style, parsed.seconds, undefined, bookendFade);
    if (error !== null) {
      pendingTransition.current = null;
      setErrorMsg(error);
    }
    if (soundtrack !== null || look !== null) void refresh();
  };

  // A creative film: a different edit every time, with cuts on the beat,
  // transitions, looks, slow motion and music composed for it. When the
  // timeline already has clips it is replaced first (undoable).
  const handleSurprise = async () => {
    if (blockReason !== null && !(formKind === 'Regenerate' && blockReason === null)) return;
    if (state === null || submitting || anyJobActive) return;
    const parsed = durationPreset === 'custom' ? parseTargetSeconds(customDuration) : { ok: true as const, seconds: durationPreset };
    if (!parsed.ok) {
      setErrorMsg(parsed.message);
      return;
    }
    setErrorMsg(null);
    dispatchStale({ type: 'dismiss' });
    let revision = state.revision.revision;
    try {
      if (clipCount > 0) {
        if (!window.confirm('Replace the current timeline with a new surprise film? You can undo it.')) return;
        revision = await nativeApi.applyBatch(
          revision,
          state.timeline.clips.map((c) => ({ type: 'delete' as const, clip_id: c.clip_id })),
        );
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
      return;
    }
    pendingTransition.current = null;
    const error = await submitGeneration('OneTap', revision, 'Cinematic', parsed.seconds, undefined, 'Normal', { seed: null });
    if (error !== null) setErrorMsg(error);
    void refresh();
  };

  const handlePickSoundtrack = async () => {
    try {
      const path = await nativeApi.pickAudioFilePath();
      if (path !== null) setSoundtrack(path);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : JSON.stringify(e));
    }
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
    setErrorMsg(null);
    dispatchStale({ type: 'dismiss' });
  };

  const resetToDefaults = () => {
    setStyle('Highlight');
    setBookendFade('Normal');
    setSoundtrack(null);
    setDurationPreset(30);
    setCustomDuration('15');
    setErrorMsg(null);
  };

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
      {timelineExplainer(clipCount, disposition, blockReason) !== null && (
        <div role="note">{timelineExplainer(clipCount, disposition, blockReason)}</div>
      )}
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
          {applied && activeJob?.completion?.creative && (
            <div role="status">
              <strong>{activeJob.completion.creative.recipe}</strong>
              {` · ${activeJob.completion.creative.bpm} BPM · ${activeJob.completion.creative.ai_music ? 'AI ' : ''}${activeJob.completion.creative.mood} music${activeJob.completion.creative.has_music ? '' : ' (not created)'} · film #${activeJob.completion.creative.seed}`}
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
          {mode === 'native' && (
            <div className="SurpriseCard" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label><strong>Surprise me</strong></label>
              <div className="SurpriseCard-blurb">
                A different film every time: scenes picked and cut on the beat, transitions, looks, slow motion and music
                composed for it. Press again for another one.
              </div>
              <div role="group" aria-label="Film length" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {[30, 60, 90].map((secs) => (
                  <button key={secs} type="button" className="Button" aria-pressed={durationPreset === secs} onClick={() => setDurationPreset(secs)} style={{ borderColor: durationPreset === secs ? 'var(--color-primary)' : undefined }}>
                    {secs} s
                  </button>
                ))}
              </div>
              <Button primary onClick={() => void handleSurprise()} disabled={state === null || submitting || anyJobActive || (formKind === 'OneTap' && blockReason !== null)}>
                {clipCount > 0 ? '✨ Replace with a new surprise film' : '✨ Surprise me'}
              </Button>
            </div>
          )}
          {formKind === 'OneTap' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label><strong>Template</strong></label>
              <div role="group" aria-label="One Tap templates" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                {ONE_TAP_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="Button"
                    aria-pressed={templateId === t.id}
                    title={t.blurb}
                    onClick={() => applyTemplate(t)}
                    style={{ textAlign: 'left', borderColor: templateId === t.id ? 'var(--color-primary)' : undefined }}
                  >
                    <strong>{t.name}</strong>
                    <div style={{ fontSize: '11px', color: 'var(--color-text-muted)' }}>{t.blurb}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Style (H / C)</strong></label>
            <label>
              <input type="radio" checked={style === 'Highlight'} onChange={() => setStyle('Highlight')} />
              Highlight
            </label>
            <label>
              <input type="radio" checked={style === 'Cinematic'} onChange={() => setStyle('Cinematic')} />
              Cinematic
            </label>
          </div>

          {formKind === 'OneTap' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label><strong>Look</strong></label>
              <select
                aria-label="Look"
                value={look ?? (state?.look ?? 'none')}
                onChange={(e) => { setLook(e.target.value as CreativeLook); setTemplateId(null); }}
              >
                {LOOKS.map(({ value, label }) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              <label><strong>Transitions between clips</strong></label>
              <select
                aria-label="Transitions"
                value={transition?.kind ?? 'none'}
                onChange={(e) => {
                  setTemplateId(null);
                  setTransition(e.target.value === 'none' ? null : { kind: e.target.value as TransitionKind, frames: transition?.frames ?? 24 });
                }}
              >
                <option value="none">Hard cuts</option>
                {TRANSITION_KINDS.map((k) => (
                  <option key={k} value={k}>{TRANSITION_KIND_LABELS[k]}</option>
                ))}
              </select>
            </div>
          )}

          {formKind === 'OneTap' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label><strong>Audio Fade</strong></label>
              {([
                ['None', 'None (cold open)'],
                ['Short', 'Short (0.5s)'],
                ['Normal', 'Normal (1s)'],
                ['Long', 'Long (2s)'],
              ] as const).map(([value, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="one-tap-audio-fade"
                    checked={bookendFade === value}
                    onChange={() => setBookendFade(value)}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}

          {formKind === 'OneTap' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label><strong>Soundtrack (optional)</strong></label>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button type="button" onClick={handlePickSoundtrack}>
                  {soundtrack === null ? 'Choose music…' : 'Change music…'}
                </button>
                {soundtrack !== null && (
                  <>
                    <span>{soundtrack.split(/[\\/]/).pop()}</span>
                    <button type="button" onClick={() => setSoundtrack(null)}>Clear</button>
                  </>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Target Duration (1–4)</strong></label>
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

          <div style={{ padding: '8px 12px', background: '#f5f5f5', borderRadius: '4px', fontSize: '0.9em' }} role="note">
            {planContextSummary(formKind, style, durationPreset === 'custom' ? (Number(customDuration) || 0) : durationPreset, state?.media.length ?? 0, clipCount, bookendFade)}
          </div>

          <div className="Home-actions" style={{ marginTop: '20px' }}>
            <Button onClick={() => setScreen('Home')}>Back</Button>
            <Button onClick={resetToDefaults}>Reset to defaults</Button>
            <Button primary onClick={() => void handleSubmit()} disabled={blockReason !== null}>
              {formKind === 'Regenerate' ? 'Regenerate tail' : 'Generate'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
