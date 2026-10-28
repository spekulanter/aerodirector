import { useEffect, useReducer, useRef, useState } from 'react';
import type { Screen } from '../App';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';
import { useJobs } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { OneTapPacing, OneTapStyle } from '../bindings';
import { classifyJob, eligibilityMessage, generationKind, parseTargetSeconds, planContextSummary, preflightSummary, REGENERATE_EXPLAINER, submitBlockReason } from './oneTapModel';
import { describeRegeneration } from './regenModel';
import { selectGenerationJob } from '../project/jobSession';
import { initialOneTapStaleState, oneTapStaleReducer } from './oneTapSession';
import { applyOneTapTransition, type OneTapTransitionPreset } from './oneTapTransitionIntegration';
import { buildClosingTitleEditRequests, buildTitleEditRequests, hasVideoTitle, titleThemeLabel, type OneTapTitleTheme } from './oneTapTitleIntegration';
import { deleteTemplate, exportTemplatesJson, importTemplatesJson, listTemplates, renameTemplate, saveTemplate, settingsMatch, templateSettings, type OneTapTemplate } from './oneTapTemplates';

function formatTransitionLabel(preset: OneTapTransitionPreset): string {
  switch (preset) {
    case 'NONE': return 'None';
    case 'FADE_SHORT': return 'Short';
    case 'FADE_MEDIUM': return 'Medium';
    case 'FADE_LONG': return 'Long';
  }
}

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  const { mode, state, sessionId, sequenceRate, edit } = useProject();
  const { jobs, reconcileJob, ownership, acknowledged, acknowledgeJob, refreshed, refreshFailed, retryRefresh, submitting, anyJobActive, submitGeneration } = useJobs();

  const [style, setStyle] = useState<OneTapStyle>('Highlight');
  const [pacing, setPacing] = useState<OneTapPacing>('Balanced');
  const [transitionPreset, setTransitionPreset] = useState<OneTapTransitionPreset>('NONE');
  const [templates, setTemplates] = useState<OneTapTemplate[]>(() => listTemplates());
  const [templateId, setTemplateId] = useState<string>('');
  const [templateName, setTemplateName] = useState('');
  const [templateMsg, setTemplateMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [durationPreset, setDurationPreset] = useState<number | 'custom'>(30);
  const [customDuration, setCustomDuration] = useState<string>('15');
  const [videoTitle, setVideoTitle] = useState<string>('');
  const [closingText, setClosingText] = useState<string>('');
  const [titleTheme, setTitleTheme] = useState<OneTapTitleTheme>('centered');

  const [cancelling, setCancelling] = useState(false);
  const [cancelRequested, setCancelRequested] = useState<number | null>(null);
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
  // Apply the chosen transition preset after the generated plan is refreshed.
  // Runs at most once per job; the edit goes through the normal path so it is
  // undoable and visible in the timeline. Navigation to Studio waits until the
  // transition edit completes so the user sees the final result.
  const transitionAppliedFor = useRef<number | null>(null);
  const [transitionEditDone, setTransitionEditDone] = useState(false);
  // Add the optional video title as an intro title card after the transition
  // edit completes. Uses the same once-per-job guard pattern as transitions.
  const titleAppliedFor = useRef<number | null>(null);
  const [titleEditDone, setTitleEditDone] = useState(false);
  // Add the optional closing text as an outro title card after the intro title
  // edit completes. Position is derived from committed timeline data.
  const closingAppliedFor = useRef<number | null>(null);
  const [closingEditDone, setClosingEditDone] = useState(false);
  const fps = sequenceRate ? Number(sequenceRate.split('/')[0]) / Number(sequenceRate.split('/')[1]) : 24;
  useEffect(() => {
    if (applied && refreshDone && jobId !== null && transitionAppliedFor.current !== jobId && state !== null && !transitionEditDone) {
      const clips = state.timeline.clips;
      const requests = applyOneTapTransition(clips, transitionPreset, fps);
      if (requests.length > 0) {
        transitionAppliedFor.current = jobId;
        void edit(requests).then(() => setTransitionEditDone(true));
      } else {
        // No transition to apply (NONE preset or all clips already match).
        setTransitionEditDone(true);
      }
    }
  }, [applied, refreshDone, jobId, state, transitionPreset, fps, edit, transitionEditDone]);
  // Title card auto-apply: runs after the transition edit completes. Only adds
  // a title card when the user entered a non-empty video title. The title card
  // and its style are sent as a batch so the theme is applied atomically.
  useEffect(() => {
    if (applied && refreshDone && transitionEditDone && jobId !== null && titleAppliedFor.current !== jobId && !titleEditDone) {
      const reqs = buildTitleEditRequests(videoTitle, titleTheme);
      if (reqs.length > 0) {
        titleAppliedFor.current = jobId;
        void edit(reqs).then(() => setTitleEditDone(true));
      } else {
        // No title to add (empty or whitespace-only).
        setTitleEditDone(true);
      }
    }
  }, [applied, refreshDone, transitionEditDone, jobId, videoTitle, titleTheme, edit, titleEditDone]);
  // Closing title card auto-apply: runs after the intro title edit completes.
  // Derives the end position from the committed timeline clips so the card is
  // placed exactly after the generated edit. The same theme is applied to both
  // intro and closing cards for visual consistency.
  useEffect(() => {
    if (applied && refreshDone && titleEditDone && jobId !== null && closingAppliedFor.current !== jobId && !closingEditDone && state !== null) {
      const reqs = buildClosingTitleEditRequests(state.timeline.clips, closingText, titleTheme);
      if (reqs.length > 0) {
        closingAppliedFor.current = jobId;
        void edit(reqs).then(() => setClosingEditDone(true));
      } else {
        setClosingEditDone(true);
      }
    }
  }, [applied, refreshDone, titleEditDone, jobId, closingText, titleTheme, edit, closingEditDone, state]);
  useEffect(() => {
    if (applied && jobId !== null && refreshDone && transitionEditDone && titleEditDone && closingEditDone && watched.current === jobId) {
      watched.current = null;
      setScreen('Studio');
    }
  }, [applied, jobId, refreshDone, transitionEditDone, titleEditDone, closingEditDone, setScreen]);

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
    const error = await submitGeneration(formKind, state.revision.revision, style, pacing, parsed.seconds);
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

  // Applying a template only sets the same form state the radios set, so the
  // planner arguments and the post-plan transition edit are unchanged.
  const selectedTemplate = templates.find((t) => t.id === templateId);
  const applyTemplate = (t: OneTapTemplate) => {
    const settings = templateSettings(t);
    setStyle(settings.style);
    setPacing(settings.pacing);
    setTransitionPreset(settings.transition);
    setTemplateMsg(null);
  };
  const finishTemplateOp = (r: { ok: true; value: OneTapTemplate | null } | { ok: false; message: string }) => {
    if (!r.ok) {
      setTemplateMsg(r.message);
      return;
    }
    setTemplates(listTemplates());
    setTemplateMsg(null);
    setTemplateId(r.value?.id ?? '');
    setTemplateName('');
  };

  const handleExportTemplates = () => {
    const userTemplates = templates.filter((t) => !t.builtin);
    if (userTemplates.length === 0) {
      setTemplateMsg('No user templates to export.');
      return;
    }
    try {
      const json = exportTemplatesJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'onetap-templates.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setTemplateMsg(`Exported ${userTemplates.length} template${userTemplates.length === 1 ? '' : 's'}.`);
    } catch {
      setTemplateMsg('Could not export templates.');
    }
  };

  const handleImportTemplates = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const r = importTemplatesJson(text);
      if (r.ok) {
        setTemplates(listTemplates());
        const parts: string[] = [];
        parts.push(`Imported ${r.value.imported} template${r.value.imported === 1 ? '' : 's'}.`);
        if (r.value.skipped > 0) parts.push(`${r.value.skipped} skipped (duplicate or invalid).`);
        setTemplateMsg(parts.join(' '));
      } else {
        setTemplateMsg(r.message);
      }
    };
    reader.onerror = () => setTemplateMsg('Could not read file.');
    reader.readAsText(file);
  };

  const reset = () => {
    if (jobId !== null) acknowledgeJob(jobId);
    setErrorMsg(null);
    dispatchStale({ type: 'dismiss' });
    transitionAppliedFor.current = null;
    setTransitionEditDone(false);
    titleAppliedFor.current = null;
    setTitleEditDone(false);
    closingAppliedFor.current = null;
    setClosingEditDone(false);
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
            <label htmlFor="onetap-template"><strong>Template</strong></label>
            <select id="onetap-template" value={templateId} onChange={(e) => {
              setTemplateId(e.target.value);
              const t = templates.find((x) => x.id === e.target.value);
              if (t) applyTemplate(t);
            }}>
              <option value="">Custom</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.builtin ? ' (built-in)' : ''}</option>
              ))}
            </select>
            {selectedTemplate?.description && (
              <small style={{ opacity: 0.7 }}>{selectedTemplate.description}</small>
            )}
            {selectedTemplate && !settingsMatch(selectedTemplate, { style, pacing, transition: transitionPreset }) && (
              <span role="note">Settings differ from "{selectedTemplate.name}".</span>
            )}
            <input
              type="text"
              aria-label="Template name"
              placeholder="Template name"
              maxLength={40}
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Button onClick={() => finishTemplateOp(saveTemplate(templateName, { style, pacing, transition: transitionPreset }))}>Save current as template</Button>
              <Button disabled={!selectedTemplate || selectedTemplate.builtin} onClick={() => finishTemplateOp(renameTemplate(templateId, templateName))}>Rename</Button>
              <Button disabled={!selectedTemplate || selectedTemplate.builtin} onClick={() => {
                const r = deleteTemplate(templateId);
                finishTemplateOp(r.ok ? { ok: true, value: null } : r);
              }}>Delete</Button>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid #ddd', paddingTop: '8px' }}>
              <Button onClick={handleExportTemplates}>Export templates</Button>
              <Button onClick={() => fileInputRef.current?.click()}>Import templates</Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={handleImportTemplates}
                aria-label="Import templates from file"
              />
            </div>
            {templateMsg && <span role="alert">{templateMsg}</span>}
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
            <label><strong>Pacing</strong></label>
            <label>
              <input type="radio" checked={pacing === 'Relaxed'} onChange={() => setPacing('Relaxed')} />
              Relaxed
            </label>
            <label>
              <input type="radio" checked={pacing === 'Balanced'} onChange={() => setPacing('Balanced')} />
              Balanced
            </label>
            <label>
              <input type="radio" checked={pacing === 'Fast'} onChange={() => setPacing('Fast')} />
              Fast
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Transition</strong></label>
            <label>
              <input type="radio" checked={transitionPreset === 'NONE'} onChange={() => setTransitionPreset('NONE')} />
              None
            </label>
            <label>
              <input type="radio" checked={transitionPreset === 'FADE_SHORT'} onChange={() => setTransitionPreset('FADE_SHORT')} />
              Short (0.5s)
            </label>
            <label>
              <input type="radio" checked={transitionPreset === 'FADE_MEDIUM'} onChange={() => setTransitionPreset('FADE_MEDIUM')} />
              Medium (1s)
            </label>
            <label>
              <input type="radio" checked={transitionPreset === 'FADE_LONG'} onChange={() => setTransitionPreset('FADE_LONG')} />
              Long (2s)
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label htmlFor="onetap-video-title"><strong>Video Title</strong> <span style={{ fontWeight: 'normal', opacity: 0.6 }}>(optional)</span></label>
            <input
              id="onetap-video-title"
              type="text"
              value={videoTitle}
              onChange={(e) => setVideoTitle(e.target.value)}
              placeholder="e.g. My Vacation Highlights"
              maxLength={80}
              style={{ padding: '6px 8px', fontSize: '14px' }}
              aria-label="Video title (optional)"
            />
            <small style={{ opacity: 0.7 }}>Added as an intro title card after generation</small>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label htmlFor="onetap-closing-text"><strong>Closing Text</strong> <span style={{ fontWeight: 'normal', opacity: 0.6 }}>(optional)</span></label>
            <input
              id="onetap-closing-text"
              type="text"
              value={closingText}
              onChange={(e) => setClosingText(e.target.value)}
              placeholder="e.g. Thanks for watching!"
              maxLength={80}
              style={{ padding: '6px 8px', fontSize: '14px' }}
              aria-label="Closing text (optional)"
            />
            <small style={{ opacity: 0.7 }}>Added as a closing title card after the generated edit</small>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label><strong>Title Style</strong> <span style={{ fontWeight: 'normal', opacity: 0.6 }}>(applied to title cards)</span></label>
            <label>
              <input type="radio" checked={titleTheme === 'centered'} onChange={() => setTitleTheme('centered')} />
              Centered
            </label>
            <label>
              <input type="radio" checked={titleTheme === 'lower_third'} onChange={() => setTitleTheme('lower_third')} />
              Lower Third
            </label>
            <label>
              <input type="radio" checked={titleTheme === 'bold'} onChange={() => setTitleTheme('bold')} />
              Bold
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

          {(() => {
            const targetSec = durationPreset === 'custom' ? (Number(customDuration) || 0) : durationPreset;
            const pf = preflightSummary({
              templateName: selectedTemplate?.name ?? null,
              style,
              pacing,
              transitionLabel: formatTransitionLabel(transitionPreset),
              mediaCount: state?.media.length ?? 0,
              targetSeconds: targetSec,
            });
            return (
              <div style={{ padding: '8px 12px', background: '#f5f5f5', borderRadius: '4px', fontSize: '0.9em', display: 'flex', flexDirection: 'column', gap: '2px' }} role="note" aria-label="Generation preflight summary">
                <div><strong>Template:</strong> {pf.templateLabel}</div>
                <div>{pf.settingsLine}</div>
                <div>Sources: {pf.sourceLine} · Duration: {pf.durationLabel}</div>
                {hasVideoTitle(videoTitle) && <div><strong>Title:</strong> {videoTitle.trim()}</div>}
                {hasVideoTitle(closingText) && <div><strong>Closing:</strong> {closingText.trim()}</div>}
                {(hasVideoTitle(videoTitle) || hasVideoTitle(closingText)) && <div><strong>Title Style:</strong> {titleThemeLabel(titleTheme)}</div>}
                <div style={{ opacity: 0.7, fontSize: '0.9em' }}>{planContextSummary(formKind, style, pacing, targetSec, state?.media.length ?? 0, clipCount, formatTransitionLabel(transitionPreset))}</div>
              </div>
            );
          })()}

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
