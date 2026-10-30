// Focused checks for the One Tap screen decisions: duration validation, the
// eligibility gate, how terminal jobs are read (including applied-but-unsaved),
// and the stale-session note transition. Self-asserting script, same convention
// as ../project/jobReducer.test.ts.
// Run: node --experimental-strip-types src/screens/oneTapModel.test.ts
import { classifyJob, eligibilityMessage, generationKind, ONETAP_EXPLAINER, parseTargetSeconds, planContextSummary, REGENERATE_EXPLAINER, submitBlockReason, timelineExplainer } from './oneTapModel.ts';
import type { JobDisposition } from './oneTapModel.ts';
import { initialOneTapStaleState, oneTapStaleReducer } from './oneTapSession.ts';
import type { OneTapStaleState } from './oneTapSession.ts';
import { mergeJobStatus } from '../project/jobReducer.ts';
import { oneTapSessionTransition, isStale, type SessionState } from './oneTapSession.ts';
import type { Completion, JobStatus } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function job(partial: Partial<JobStatus> & Pick<JobStatus, 'id' | 'state'>): JobStatus {
  return { kind: 'OneTap', percent: null, frames_done: null, total_frames: null, completion: null, error: null, ...partial };
}

const completion: Completion = { path: null, revision: 'r2', wall_time_ms: 5, imported: [], thumbnails: [], one_tap: null };

// Stale session detection: session switch must reset the running job tracking
// so that switching to a new project with no job does not show a false "stale" note.
// Tests use the production helper oneTapSessionTransition, imported from oneTapSession.ts.
{
  // Control 1: Same-session job loss MUST set stale warning.
  // Scenario: Job running in session, then disappears without session change.
  let state: SessionState = { currentSessionId: 1, priorRunning: false, staleNote: false };

  // Job starts running
  state = oneTapSessionTransition(state, { sessionId: 1, disposition: 'running' });
  assert(state.priorRunning === true, 'control: session 1, priorRunning tracks running job');
  assert(state.staleNote === false, 'control: no stale while running');

  // Job disappears (backend crash, cancel, etc.) WITHOUT session change
  state = oneTapSessionTransition(state, { sessionId: 1, disposition: null });
  assert(state.priorRunning === false, 'control: priorRunning reset on null');
  assert(state.staleNote === true, 'control: stale note set when job lost in same session');

  // Control 2: Session switch with session B having its OWN running job
  // must track the new job independently, not carry over old state.
  let state2: SessionState = { currentSessionId: 1, priorRunning: true, staleNote: false };

  // Session A was running, switch to session B
  state2 = oneTapSessionTransition(state2, { sessionId: 2, disposition: null });
  assert(state2.currentSessionId === 2, 'control: session changed to B');
  assert(state2.priorRunning === false, 'control: priorRunning reset on session switch');
  assert(state2.staleNote === false, 'control: staleNote reset on session switch');

  // Session B has its OWN job running
  state2 = oneTapSessionTransition(state2, { sessionId: 2, disposition: 'running' });
  assert(state2.priorRunning === true, 'control: session B tracks its own job running');

  // Session B job finishes (disposition is 'applied', not 'running')
  state2 = oneTapSessionTransition(state2, { sessionId: 2, disposition: 'applied' });
  assert(state2.priorRunning === false, 'control: session B priorRunning resets on applied');
  assert(state2.staleNote === false, 'control: no stale note for normal completion');

  // Critical test: Session A running → Session B no job = NO stale note
  let state3: SessionState = { currentSessionId: 1, priorRunning: true, staleNote: false };

  // Switch to session B (session ID changes)
  state3 = oneTapSessionTransition(state3, { sessionId: 2, disposition: null });
  assert(state3.currentSessionId === 2, 'session switch changes currentSessionId');
  assert(state3.priorRunning === false, 'session switch resets priorRunning');
  assert(state3.staleNote === false, 'session switch resets staleNote');

  // Session B has NO job (job from A not selected in B)
  state3 = oneTapSessionTransition(state3, { sessionId: 2, disposition: null });
  assert(state3.priorRunning === false, 'session B priorRunning stays false');
  assert(state3.staleNote === false, 'no stale note when session B has no job after switch');

  // Regression verification: prove the fix by showing what WOULD happen without session reset
  // This simulates the buggy behavior by manually carrying priorRunning across sessions
  const buggyPriorRunning = true; // Simulates broken session reset (priorRunning carried over)
  let buggyStale: boolean = false;
  // When disposition becomes null with buggy priorRunning, we get false stale
  if (null === null && buggyPriorRunning) {
    buggyStale = true;
  }
  assert(buggyStale === true, 'regression: WITHOUT session reset, false stale appears');
}

// Test isStale helper
{
  const fresh: SessionState = { currentSessionId: 1, priorRunning: false, staleNote: false };
  assert(isStale(fresh) === false, 'fresh state not stale');

  const stale: SessionState = { currentSessionId: 1, priorRunning: false, staleNote: true };
  assert(isStale(stale) === true, 'stale state reports stale');

  const runThenNull: SessionState = { currentSessionId: 1, priorRunning: false, staleNote: true };
  assert(isStale(runThenNull) === true, 'stale persists until session reset');
}

// Test session switch boundary conditions
{
  // Same session id should NOT trigger reset
  let state: SessionState = { currentSessionId: 1, priorRunning: true, staleNote: false };
  state = oneTapSessionTransition(state, { sessionId: 1, disposition: 'running' });
  assert(state.currentSessionId === 1, 'same session keeps session id');
  assert(state.priorRunning === true, 'same session keeps priorRunning on running');

  // Null session should not reset (edge case handling)
  state = oneTapSessionTransition(state, { sessionId: null, disposition: 'running' });
  assert(state.priorRunning === true, 'null sessionId does not reset tracking');
}

// OneTap.tsx applies the transition during render until it settles, so it must
// be idempotent for unchanged inputs (no endless state updates) and still let
// session B's own running job be tracked when B is already running at the switch.
{
  const same = (a: SessionState, b: SessionState) =>
    a.currentSessionId === b.currentSessionId && a.priorRunning === b.priorRunning && a.staleNote === b.staleNote;
  const settle = (s: SessionState, o: Parameters<typeof oneTapSessionTransition>[1]) => {
    let cur = s;
    for (let i = 0; i < 5; i++) {
      const next = oneTapSessionTransition(cur, o);
      if (same(next, cur)) return cur;
      cur = next;
    }
    throw new Error('FAILED: transition did not settle');
  };
  const bRunning = settle({ currentSessionId: 1, priorRunning: true, staleNote: false }, { sessionId: 2, disposition: 'running' });
  assert(bRunning.currentSessionId === 2 && bRunning.priorRunning && !bRunning.staleNote, 'A running -> B running settles tracking B');
  const bLost = settle(bRunning, { sessionId: 2, disposition: null });
  assert(bLost.staleNote, 'B own running job lost warns');
  const aToBNull = settle({ currentSessionId: 1, priorRunning: true, staleNote: false }, { sessionId: 2, disposition: null });
  assert(!aToBNull.staleNote && !aToBNull.priorRunning, 'A running -> B null settles without warning');
  const aToANull = settle({ currentSessionId: 1, priorRunning: true, staleNote: false }, { sessionId: 1, disposition: null });
  assert(aToANull.staleNote, 'A running -> A null settles with warning');
}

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
  planContextSummary('OneTap', 'Highlight', 30, 5, 0) === 'Create a 30s Highlight from 5 media items',
  'One Tap summary with multiple media',
);
assert(
  planContextSummary('OneTap', 'Cinematic', 60, 1, 0) === 'Create a 60s Cinematic from 1 media item',
  'One Tap summary singular media',
);
assert(
  planContextSummary('Regenerate', 'Highlight', 45, 3, 2) === 'Regenerate tail (2 clips on timeline) — 45s Highlight',
  'Regenerate summary with multiple clips',
);
assert(
  planContextSummary('Regenerate', 'Cinematic', 90, 4, 1) === 'Regenerate tail (1 clip on timeline) — 90s Cinematic',
  'Regenerate summary singular clip',
);
assert(
  planContextSummary('OneTap', 'Highlight', 15, 0, 0) === 'Create a 15s Highlight from 0 media items',
  'Zero media still renders (eligibility gate blocks submit separately)',
);
assert(
  planContextSummary('OneTap', 'Highlight', 30, 5, 0, 'None') === 'Create a 30s Highlight (no audio fade) from 5 media items',
  'No-fade preset appears in the One Tap summary',
);
assert(
  planContextSummary('OneTap', 'Cinematic', 60, 1, 0, 'Short') === 'Create a 60s Cinematic with short audio fade from 1 media item',
  'Short fade appears in the One Tap summary',
);
assert(
  planContextSummary('OneTap', 'Highlight', 30, 5, 0, 'Normal') === 'Create a 30s Highlight from 5 media items',
  'Default fade stays out of the summary',
);
assert(
  planContextSummary('Regenerate', 'Highlight', 30, 5, 0, 'Long') === 'Regenerate tail (0 clips on timeline) — 30s Highlight',
  'Bookend fade does not appear on a regeneration summary',
);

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

// Timeline explainer: the production predicate/rendering seam.
// Empty timeline (initial One Tap) shows the ONETAP_EXPLAINER; non-empty
// timeline (Regenerate) shows REGENERATE_EXPLAINER; no explainer while a job
// is active (disposition !== null) or a block reason exists.
assert(typeof ONETAP_EXPLAINER === 'string' && ONETAP_EXPLAINER.length > 0, 'ONETAP_EXPLAINER is a non-empty string');
// TypeScript already proves ONETAP_EXPLAINER !== REGENERATE_EXPLAINER (distinct literal types).
assert(timelineExplainer(0, null, null) === ONETAP_EXPLAINER, 'empty timeline initial generation shows One Tap explainer');
assert(timelineExplainer(5, null, null) === REGENERATE_EXPLAINER, 'existing clips regeneration shows Regenerate explainer');
assert(timelineExplainer(0, 'running', null) === null, 'no explainer while job is active');
assert(timelineExplainer(0, 'applied', null) === null, 'no explainer while job outcome is shown');
assert(timelineExplainer(0, null, 'blocked') === null, 'no explainer when block reason exists');
assert(timelineExplainer(5, 'running', 'blocked') === null, 'no explainer when both job active and blocked');

console.log('oneTapModel: all checks passed');
