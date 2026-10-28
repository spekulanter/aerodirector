// Focused checks for the One Tap screen decisions: duration validation, the
// eligibility gate, how terminal jobs are read (including applied-but-unsaved),
// and the stale-session note transition. Self-asserting script, same convention
// as ../project/jobReducer.test.ts.
// Run: node --experimental-strip-types src/screens/oneTapModel.test.ts
import { classifyJob, eligibilityMessage, formatPreflightDuration, generationKind, parseTargetSeconds, planContextSummary, preflightSummary, submitBlockReason } from './oneTapModel.ts';
import type { JobDisposition } from './oneTapModel.ts';
import { initialOneTapStaleState, oneTapStaleReducer } from './oneTapSession.ts';
import type { OneTapStaleState } from './oneTapSession.ts';
import { mergeJobStatus } from '../project/jobReducer.ts';
import type { Completion, JobStatus } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function job(partial: Partial<JobStatus> & Pick<JobStatus, 'id' | 'state'>): JobStatus {
  return { kind: 'OneTap', percent: null, frames_done: null, total_frames: null, completion: null, error: null, ...partial };
}

const completion: Completion = { path: null, revision: 'r2', wall_time_ms: 5, imported: [], thumbnails: [], one_tap: null };

// Duration: only whole positive integers within u32 are accepted.
for (const bad of ['', ' ', '0', '-5', '1.5', '15abc', '1e3', '4294967296', 'NaN']) {
  assert(!parseTargetSeconds(bad).ok, `rejects ${JSON.stringify(bad)}`);
}
{
  const ok = parseTargetSeconds(' 45 ');
  assert(ok.ok && ok.seconds === 45, 'accepts trimmed integer');
  const max = parseTargetSeconds('4294967295');
  assert(max.ok && max.seconds === 4294967295, 'accepts u32 max');
}

// Eligibility: real project, media present, empty timeline.
assert(eligibilityMessage({ mode: 'demo', project: { mediaCount: 3, clipCount: 0 } }) !== null, 'demo mode blocked');
assert(eligibilityMessage({ mode: 'native', project: null }) !== null, 'no project blocked');
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 0, clipCount: 0 } }) !== null, 'no media blocked');
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 1 } }) === null, 'non-empty timeline is eligible for tail regeneration');
assert(eligibilityMessage({ mode: 'demo', project: { mediaCount: 2, clipCount: 1 } }) !== null, 'demo stays blocked with clips');

// Empty timeline keeps the initial One Tap; anything else regenerates the tail.
assert(generationKind(0) === 'OneTap', 'empty timeline uses initial One Tap');
assert(generationKind(1) === 'Regenerate' && generationKind(40) === 'Regenerate', 'non-empty timeline regenerates');

// Submit gate: eligibility first, then duplicate, unfinished result, conflicting job.
{
  const open = { eligibility: null, submitting: false, generationActive: false, otherJobActive: false };
  assert(submitBlockReason(open) === null, 'free to submit');
  assert(submitBlockReason({ ...open, eligibility: 'no' }) === 'no', 'eligibility message wins');
  assert(submitBlockReason({ ...open, submitting: true }) !== null, 'duplicate submit blocked');
  assert(submitBlockReason({ ...open, generationActive: true }) !== null, 'unacknowledged result blocks resubmit');
  assert(submitBlockReason({ ...open, otherJobActive: true }) !== null, 'running import/export blocks regeneration');
}
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 0 } }) === null, 'eligible project allowed');

// Plan context summary: human-readable description of what a submission will do.
assert(
  planContextSummary('OneTap', 'Highlight', 'Balanced', 30, 5, 0) === 'Create a 30s Highlight (Balanced) from 5 media items',
  'One Tap summary with multiple media',
);
assert(
  planContextSummary('OneTap', 'Cinematic', 'Relaxed', 60, 1, 0) === 'Create a 60s Cinematic (Relaxed) from 1 media item',
  'One Tap summary singular media',
);
assert(
  planContextSummary('Regenerate', 'Highlight', 'Fast', 45, 3, 2) === 'Regenerate tail (2 clips on timeline) — 45s Highlight (Fast)',
  'Regenerate summary with multiple clips',
);
assert(
  planContextSummary('Regenerate', 'Cinematic', 'Balanced', 90, 4, 1) === 'Regenerate tail (1 clip on timeline) — 90s Cinematic (Balanced)',
  'Regenerate summary singular clip',
);
assert(
  planContextSummary('OneTap', 'Highlight', 'Balanced', 15, 0, 0) === 'Create a 15s Highlight (Balanced) from 0 media items',
  'Zero media still renders (eligibility gate blocks submit separately)',
);
// Transition label: included when present and not 'None', omitted otherwise.
assert(
  planContextSummary('OneTap', 'Highlight', 'Balanced', 30, 5, 0, 'Medium') === 'Create a 30s Highlight (Balanced) from 5 media items with Medium transition',
  'One Tap summary with transition label',
);
assert(
  planContextSummary('Regenerate', 'Cinematic', 'Relaxed', 45, 3, 2, 'Short') === 'Regenerate tail (2 clips on timeline) — 45s Cinematic (Relaxed) with Short transition',
  'Regenerate summary with transition label',
);
assert(
  planContextSummary('OneTap', 'Highlight', 'Fast', 30, 5, 0, 'None') === 'Create a 30s Highlight (Fast) from 5 media items',
  'None transition label omitted',
);
assert(
  planContextSummary('OneTap', 'Highlight', 'Fast', 30, 5, 0, '') === 'Create a 30s Highlight (Fast) from 5 media items',
  'Empty transition label omitted',
);

// Preflight duration formatting: seconds, minutes, mixed.
assert(formatPreflightDuration(0) === '~0s', 'zero seconds');
assert(formatPreflightDuration(30) === '~30s', 'under a minute');
assert(formatPreflightDuration(60) === '~1m', 'exact minute');
assert(formatPreflightDuration(90) === '~1m 30s', 'minute and seconds');
assert(formatPreflightDuration(120) === '~2m', 'multiple exact minutes');

// Preflight summary: structured fields from form state.
{
  const pf = preflightSummary({
    templateName: 'Travel story',
    style: 'Cinematic',
    pacing: 'Balanced',
    transitionLabel: 'Medium',
    mediaCount: 5,
    targetSeconds: 30,
  });
  assert(pf.templateLabel === 'Travel story', 'template name from selected template');
  assert(pf.settingsLine === 'Cinematic · Balanced · Transition: Medium', 'settings line with transition');
  assert(pf.sourceLine === '5 media items', 'source count plural');
  assert(pf.durationLabel === '~30s', 'duration label under a minute');
}
{
  const pf = preflightSummary({
    templateName: null,
    style: 'Highlight',
    pacing: 'Fast',
    transitionLabel: 'None',
    mediaCount: 1,
    targetSeconds: 90,
  });
  assert(pf.templateLabel === 'Custom', 'null template name becomes Custom');
  assert(pf.settingsLine === 'Highlight · Fast', 'settings line without transition');
  assert(pf.sourceLine === '1 media item', 'source count singular');
  assert(pf.durationLabel === '~1m 30s', 'duration label mixed');
}
{
  const pf = preflightSummary({
    templateName: 'Custom',
    style: 'Cinematic',
    pacing: 'Relaxed',
    transitionLabel: 'Long',
    mediaCount: 0,
    targetSeconds: 120,
  });
  assert(pf.sourceLine === '0 media items', 'zero media items plural');
  assert(pf.durationLabel === '~2m', 'duration label exact minutes');
}

// Dispositions.
assert(classifyJob(undefined) === 'pending', 'no status yet is pending, not success');
assert(classifyJob(job({ id: 1, state: 'Queued' })) === 'running', 'queued running');
assert(classifyJob(job({ id: 1, state: 'Running', percent: 40 })) === 'running', 'running');
assert(classifyJob(job({ id: 1, state: 'Done', completion })) === 'applied', 'done applied');
assert(classifyJob(job({ id: 1, state: 'Cancelled' })) === 'cancelled', 'cancelled has no success');
assert(
  classifyJob(job({ id: 1, state: 'Failed', error: { code: 'one_tap_no_candidates', message: 'x' } })) === 'failed',
  'failure stays failed',
);
// Applied but autosave failed: Failed + completion + autosave_failed.
assert(
  classifyJob(job({ id: 1, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } })) === 'applied_unsaved',
  'autosave failure with completion is applied-but-unsaved',
);
// autosave_failed without a completion proves nothing was applied.
assert(
  classifyJob(job({ id: 1, state: 'Failed', error: { code: 'autosave_failed', message: 'x' } })) === 'failed',
  'autosave_failed without completion is a plain failure',
);

// Early events + completion race, through the real merge rules: terminal events
// that land before any poll stay authoritative, and a late running snapshot
// cannot undo cancellation or completion.
{
  const early = mergeJobStatus(undefined, job({ id: 7, state: 'Done', completion }));
  const lateRunning = mergeJobStatus(early, job({ id: 7, state: 'Running', percent: 50 }));
  assert(classifyJob(lateRunning) === 'applied', 'late running snapshot cannot undo completion');
  const cancelled = mergeJobStatus(job({ id: 8, state: 'Running' }), job({ id: 8, state: 'Cancelled' }));
  const lateDone = mergeJobStatus(cancelled, job({ id: 8, state: 'Queued' }));
  assert(classifyJob(lateDone) === 'cancelled', 'cancel stays cancelled');
  const unsaved = mergeJobStatus(
    job({ id: 9, state: 'Running', percent: 90 }),
    job({ id: 9, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } }),
  );
  assert(classifyJob(unsaved) === 'applied_unsaved', 'terminal autosave failure preserved by merge');
}

// Stale-session note: the screen observes (session, disposition) pairs through
// the production transition in oneTapSession.ts. Losing a running job inside
// the same session is a real loss; a session change is not, and settling on a
// lost job must be idempotent so the dispatching effect cannot render-loop.
{
  const observe = (state: OneTapStaleState, session: number | null, disposition: JobDisposition | null): OneTapStaleState =>
    oneTapStaleReducer(state, { type: 'observe', session, disposition });

  // Same-session job loss: running, then the job record is gone.
  let lost = observe(initialOneTapStaleState, 1, 'running');
  lost = observe(lost, 1, null);
  assert(lost.stale, 'losing a running job inside its own session reports stale');

  // Session switch A-running -> B-null: the new session never had a job, so
  // nothing was lost there and no note may appear.
  let switched = observe(initialOneTapStaleState, 1, 'running');
  switched = observe(switched, 2, null);
  assert(!switched.stale, 'switching to a session without a job shows no stale note');

  // Session switch onto a session that then loses its own running job still warns.
  let second = observe(initialOneTapStaleState, 1, 'running');
  second = observe(second, 2, 'running');
  second = observe(second, 2, null);
  assert(second.stale, 'the new session tracks its own running job loss');

  // A terminal outcome the user dismisses is not a loss: failed -> back to options.
  let dismissed = observe(initialOneTapStaleState, 1, 'running');
  dismissed = observe(dismissed, 1, 'failed');
  dismissed = observe(dismissed, 1, null);
  assert(!dismissed.stale, 'a dismissed terminal job never becomes stale');

  // Idempotent settle: replaying the loss observation must not change state or
  // its identity, so React bails out of re-rendering.
  const settled = observe(observe(initialOneTapStaleState, 1, 'running'), 1, null);
  const replayed = observe(settled, 1, null);
  assert(replayed === settled, 'repeated loss observations settle to the identical state');
  const replayedAgain = observe(replayed, 1, null);
  assert(replayedAgain === settled, 'settle stays identity-stable on further repeats');

  // A new submission supersedes the note without re-arming stale tracking.
  const resubmitted = oneTapStaleReducer(settled, { type: 'dismiss' });
  assert(!resubmitted.stale, 'dismiss clears the stale note');
  assert(oneTapStaleReducer(resubmitted, { type: 'dismiss' }) === resubmitted, 'dismiss is idempotent');
  const afterSubmit = observe(resubmitted, 1, 'pending');
  assert(!afterSubmit.stale && !afterSubmit.hadRunning, 'a pending submission starts a fresh cycle');

  // Regression: reset() dispatches dismiss, so the stale note is cleared when
  // the user clicks "Back to options." Without that dispatch, acknowledgeJob
  // makes disposition null while stale stays true, and the stale banner
  // reappears on the options screen.
  let resetCycle = observe(initialOneTapStaleState, 1, 'running');
  resetCycle = observe(resetCycle, 1, null);
  assert(resetCycle.stale, 'pre-reset: running job lost in same session is stale');
  resetCycle = oneTapStaleReducer(resetCycle, { type: 'dismiss' });
  assert(!resetCycle.stale, 'reset (dismiss) clears the stale note');
  assert(resetCycle.session === 1, 'reset preserves the session tracking');

  // After reset/dismiss, the same session's next running job is still tracked:
  // losing it must re-arm stale, proving dismiss did not disarm detection.
  resetCycle = observe(resetCycle, 1, 'running');
  assert(resetCycle.hadRunning && !resetCycle.stale, 'new running job after reset re-arms detection');
  resetCycle = observe(resetCycle, 1, null);
  assert(resetCycle.stale, 'losing the post-reset running job re-fires stale');

  // Non-blocking concern: stale must never be visible alongside a fresh
  // running job. The rendering guard (staleNote && disposition === null) hides
  // it, but the reducer must also keep internal state consistent: once a new
  // running job is submitted (dismiss + observe running), stale stays false
  // throughout the running phase.
  let fresh = observe(initialOneTapStaleState, 1, 'running');
  fresh = observe(fresh, 1, null);
  assert(fresh.stale, 'setup: stale is armed');
  fresh = oneTapStaleReducer(fresh, { type: 'dismiss' });
  fresh = observe(fresh, 1, 'pending');
  assert(!fresh.stale, 'dismiss + pending: no stale');
  fresh = observe(fresh, 1, 'running');
  assert(!fresh.stale && fresh.hadRunning, 'fresh running job: stale stays cleared');
  fresh = observe(fresh, 1, 'running');
  assert(!fresh.stale, 'repeated running observations: stale still cleared');
  fresh = observe(fresh, 1, 'applied');
  assert(!fresh.stale && !fresh.hadRunning, 'terminal outcome disarms detection without stale');
}

console.log('oneTapModel: all checks passed');
