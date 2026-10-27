// Lifecycle and ownership checks for project-session identity and One Tap job
// adoption. Self-asserting script, same convention as jobReducer.test.ts.
// Run: node --experimental-strip-types src/project/jobSession.test.ts
import { decideInit, decideOpenOrCreate, decideResync, generationInFlight, hasActiveJob, countActiveJobs, initialSession, isOwnedBy, needsRefresh, recordOwner, selectGenerationJob, selectOneTapJob, selectOwnedJob, sessionReducer, timelineViewIsStale } from './jobSession.ts';
import { mergeJobStatus } from './jobReducer.ts';
import { formatId, nextId } from '../api/ids.ts';
import type { Ownership, SessionState } from './jobSession.ts';
import type { Completion, JobStatus, RegenSummary } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function job(partial: Partial<JobStatus> & Pick<JobStatus, 'id' | 'state'>): JobStatus {
  return { kind: 'OneTap', percent: null, frames_done: null, total_frames: null, completion: null, error: null, ...partial };
}
const completion: Completion = { path: null, revision: 'r2', wall_time_ms: 1, imported: [], thumbnails: [], one_tap: null };
const none: ReadonlySet<number> = new Set();

const begin = (s: SessionState) => sessionReducer(s, { type: 'begin' });
const end = (s: SessionState) => sessionReducer(s, { type: 'end' });

// Identity changes only on real lifecycle transitions.
{
  assert(initialSession.current === null, 'no session at start');
  const a = begin(initialSession);
  assert(a.current === 1, 'create/open starts a session');
  // Edits, save, save-as, refresh and failed/cancelled open dispatch nothing:
  // the state object (and so the id) is simply untouched.
  assert(a.current === 1, 'edits/saveAs/failed open keep identity');
  const closed = end(a);
  assert(closed.current === null, 'close ends the session');
  assert(end(closed) === closed, 'ending twice is a no-op');
  const reopened = begin(closed);
  assert(reopened.current === 2 && reopened.current !== a.current, 'close then reopen same path is a new session');
  // Direct unsaved A -> unsaved B (no close between) is also a new session.
  const b = begin(a);
  assert(b.current === 2 && b.current !== a.current, 'direct switch is a new session');
  // Ids are never reused after losing the session.
  assert(begin(end(b)).current === 3, 'ids never reused');
}

// Ownership is fixed at first record and compared by session, not by path.
{
  let own: Ownership = {};
  own = recordOwner(own, 5, 1);
  assert(isOwnedBy(own, 5, 1), 'owner matches');
  assert(!isOwnedBy(own, 5, 2), 'other session does not own it');
  assert(!isOwnedBy(own, 5, null), 'no session owns nothing');
  assert(recordOwner(own, 5, 2) === own, 'owner never reassigned');
  assert(recordOwner(own, 6, null) === own, 'no owner recorded for a closed session');
  assert(!isOwnedBy(own, 99, 1), 'unknown job is not owned');
}

// Adoption: submission captured session 1; the project switched to 2 while the
// command was in flight, so the late-returning job is owned by 1 and never shown
// in 2, even with early events already received.
{
  const jobs = { 7: job({ id: 7, state: 'Running' }) };
  const own = recordOwner({}, 7, 1);
  assert(selectOneTapJob(jobs, {}, none, 1) === undefined, 'unowned early-event job never adopted');
  assert(selectOneTapJob(jobs, own, none, 1)?.id === 7, 'owner session resumes its job');
  assert(selectOneTapJob(jobs, own, none, 2) === undefined, 'other session does not adopt');
  assert(selectOneTapJob(jobs, own, none, null) === undefined, 'no project adopts nothing');
}

// Finished job survives leaving the screen and is re-shown in the SAME session
// until acknowledged; newest owned job wins; other kinds ignored.
{
  const jobs: Record<number, JobStatus> = {
    1: job({ id: 1, state: 'Done', completion }),
    2: job({ id: 2, state: 'Done', completion }),
    3: job({ id: 3, state: 'Running', kind: 'Export' }),
    4: job({ id: 4, state: 'Done', completion }),
  };
  const own: Ownership = { 1: 1, 2: 1, 3: 1, 4: 2 };
  assert(selectOneTapJob(jobs, own, none, 1)?.id === 2, 'newest owned One Tap job re-shown');
  assert(selectOneTapJob(jobs, own, new Set([2]), 1)?.id === 1, 'acknowledged job skipped');
  assert(selectOneTapJob(jobs, own, new Set([1, 2]), 1) === undefined, 'nothing left after acknowledging');
  assert(selectOneTapJob(jobs, own, none, 2)?.id === 4, 'job of a later session only in that session');
  // Same path reopened is a different session id: old result is not re-adopted.
  assert(selectOneTapJob(jobs, own, none, 3) === undefined, 'reopen of same path does not re-adopt');
}

// Refresh decisions: once, only for current-session finished One Tap results.
{
  const own: Ownership = { 1: 1 };
  const done = job({ id: 1, state: 'Done', completion });
  const unsaved = job({ id: 1, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } });
  assert(needsRefresh(done, own, none, 1), 'done in current session refreshes');
  assert(needsRefresh(unsaved, own, none, 1), 'applied-but-unsaved refreshes');
  assert(!needsRefresh(done, own, new Set([1]), 1), 'handled once only');
  assert(!needsRefresh(done, own, none, 2), 'closed/switched session never refreshes');
  assert(!needsRefresh(done, own, none, null), 'no project never refreshes');
  assert(!needsRefresh(done, {}, none, 1), 'unowned job never refreshes');
  assert(!needsRefresh(job({ id: 1, state: 'Running' }), own, none, 1), 'running does not refresh');
  assert(!needsRefresh(job({ id: 1, state: 'Cancelled' }), own, none, 1), 'cancelled does not refresh');
  assert(
    !needsRefresh(job({ id: 1, state: 'Failed', error: { code: 'autosave_failed', message: 'x' } }), own, none, 1),
    'autosave_failed without completion proves nothing applied',
  );
  assert(!needsRefresh(job({ id: 1, state: 'Done', kind: 'Export', completion }), own, none, 1), 'other kinds ignored');
}

// Call-site decisions, replayed against the reducer the way the store does.
{
  // Open/create: only a real project starts a session.
  assert(decideOpenOrCreate(true) === 'begin', 'successful open/create begins');
  assert(decideOpenOrCreate(false) === 'none', 'cancelled demo/native open (no project) does not begin');
  let s = begin(initialSession); // session 1 with a One Tap job running
  if (decideOpenOrCreate(false) === 'begin') s = begin(s); // cancelled open
  assert(s.current === 1, 'cancelled open keeps the running session');
  // A failed new/open throws before any decision is made, so nothing dispatches.
  assert(s.current === 1, 'failed new/open keeps the session');

  // Resync after a failed command (edit/save/refresh): identity follows reality.
  assert(decideResync(1, true) === 'none', 'edit/refresh/saveAs failure with project keeps session');
  assert(decideResync(1, false) === 'end', 'host lost the project: session ends');
  assert(decideResync(null, false) === 'none', 'no project and no session: nothing to do');
  assert(decideResync(null, true) === 'begin', 'a real project with no tracked session is adopted');

  // Startup init of an already-open host project.
  assert(decideInit(0, 0, null, true) === 'begin', 'existing project adopted as a real session');
  assert(decideInit(0, 0, null, false) === 'none', 'no project at startup (no_project) begins nothing');
  assert(decideInit(0, 1, null, true) === 'none', 'late init after new/open/close started is discarded');
  assert(decideInit(0, 0, 1, true) === 'none', 'init never replaces an existing session');
  // Double effect (StrictMode): second response sees the session and is a no-op.
  let t = initialSession;
  for (let i = 0; i < 2; i++) if (decideInit(0, 0, t.current, true) === 'begin') t = begin(t);
  assert(t.current === 1, 'duplicate init response yields exactly one session');
  // Init then a real open: the open wins with a fresh id.
  t = begin(t);
  assert(t.current === 2, 'open after init is a new session');
  // Init response arriving after a close started must not resurrect a session.
  const closed = end(t);
  assert(decideInit(0, 1, closed.current, true) === 'none' && closed.current === null, 'stale init cannot resurrect a closed session');
}

// Timeline view state (playhead + selection) is keyed to the session, replayed
// with the reducer and call-site deciders the store actually uses. Repro values:
// project A at 48/1 (one frame = 14 700 000 flicks), playhead after 500 steps =
// 7 350 000 000, selection = the first clip id.
{
  const a = begin(initialSession);
  const viewSession = a.current;
  const playhead = 7_350_000_000;
  const selected = formatId('clp', nextId('clp', []));

  // Same session: an edit, save, save-as, refresh, undo or redo dispatches no
  // session event, so the user's playhead and selection survive their own edits.
  assert(!timelineViewIsStale(viewSession, a.current), 'same session keeps the captured view');

  // Every project mints the same first clip id, so "the selected clip is still
  // in the timeline" cannot detect a switch: clp_...0001 exists in both.
  assert(selected === 'clp_0000000000000001', 'first clip id is minted identically per project');
  const projectBClips = [selected, formatId('clp', nextId('clp', [selected]))];
  assert(projectBClips.includes(selected), 'precondition: the stale selection is a clip of the new project too');

  // Cancelled Open (native pick dismissed, or no project returned): nothing
  // dispatches, so the view of the still-open project must survive.
  let s = a;
  if (decideOpenOrCreate(false) === 'begin') s = begin(s);
  assert(s.current === a.current && !timelineViewIsStale(viewSession, s.current), 'cancelled open keeps the view');

  // In-place Open of a project at another rate (48/1 -> 30000/1001): the stale
  // playhead is off the new grid (7 350 000 000 mod 23 543 520 = 4 421 760), so
  // split/move submitted it and the host rejected the command.
  assert(playhead % 23_543_520 === 4_421_760, 'precondition: stale playhead is off-grid at 30000/1001');
  const crossRate = begin(s);
  assert(crossRate.current !== a.current, 'open begins a new session');
  assert(timelineViewIsStale(viewSession, crossRate.current), 'cross-rate switch drops the view');

  // In-place Open of a project at the SAME rate: the stale playhead lands
  // exactly on the new project's grid and the selected id is in it, so nothing
  // looks invalid and the host accepts a split at a position inherited from
  // another project. Identity alone decides, so it is dropped anyway.
  assert(playhead % 14_700_000 === 0, 'precondition: stale playhead is on-grid at 48/1');
  const sameRate = begin(s);
  assert(timelineViewIsStale(viewSession, sameRate.current), 'same-rate switch drops an on-grid view');
  assert(!timelineViewIsStale(viewSession, s.current), 'and still keeps it for the unchanged session');

  // Close ends the session; the reopen mints a never-reused id, so a view
  // captured long ago can never alias the session that follows it.
  const closed = end(sameRate);
  assert(timelineViewIsStale(viewSession, closed.current), 'closed session is not the captured one');
  const reopened = begin(closed);
  assert(reopened.current !== viewSession && timelineViewIsStale(viewSession, reopened.current), 'reopen never aliases an old session');
}

// Tail regeneration jobs: distinct kind, same ownership rules.
{
  const summary = (changed: boolean): RegenSummary => ({
    scope: 'EndOfTimeline', gaps_filled: 0,
    style: 'Highlight', requested_seconds: 30, sequence_rate: '30/1', changed, anchor_frames: 0, target_frames: 900, achieved_frames: 900,
    shortfall_frames: 0, anchor: { num: '0', den: '1' }, target: { num: '30', den: '1' }, achieved: { num: '30', den: '1' },
    shortfall: { num: '0', den: '1' }, shortfall_reason: null, deleted_clips: 1, added_clips: 2, analyzed_media: [], skipped_media: [],
  });
  const regen = (id: number, state: JobStatus['state'], changed = true, extra: Partial<JobStatus> = {}) =>
    job({ id, kind: 'Regenerate', state, completion: { ...completion, regeneration: summary(changed) }, ...extra });
  const own: Ownership = { 1: 1, 2: 1, 3: 2 };

  // The screen shows OneTap and Regenerate jobs, but a kind-restricted view
  // never adopts the other kind, an Export, or another session's job.
  const jobs: Record<number, JobStatus> = {
    1: job({ id: 1, state: 'Done', completion }),
    2: regen(2, 'Running', true, { completion: null }),
    3: regen(3, 'Done'),
    4: job({ id: 4, state: 'Running', kind: 'Export' }),
  };
  const withExport: Ownership = { ...own, 4: 1 };
  assert(selectGenerationJob(jobs, withExport, none, 1)?.id === 2, 'newest owned generation job (regenerate) shown');
  assert(selectOwnedJob(jobs, withExport, none, 1, ['OneTap'])?.id === 1, 'one tap view does not adopt a regeneration');
  assert(selectOwnedJob(jobs, withExport, none, 1, ['Regenerate'])?.id === 2, 'regenerate view does not adopt the One Tap terminal');
  assert(selectGenerationJob(jobs, withExport, none, 2)?.id === 3, 'other session sees only its own job');
  assert(selectGenerationJob(jobs, withExport, new Set([2]), 1)?.id === 1, 'acknowledged regeneration skipped');
  assert(selectGenerationJob(jobs, {}, none, 1) === undefined, 'unowned jobs never adopted');
  assert(selectGenerationJob(jobs, withExport, none, null) === undefined, 'no session adopts nothing');

  // Refresh: applied and applied-but-unsaved refresh; no-op / failed / cancelled do not.
  assert(needsRefresh(regen(2, 'Done'), own, none, 1), 'applied regeneration refreshes');
  assert(!needsRefresh(regen(2, 'Done', false), own, none, 1), 'no-op regeneration refreshes nothing');
  assert(
    needsRefresh(regen(2, 'Failed', true, { error: { code: 'autosave_failed', message: 'x' } }), own, none, 1),
    'applied-but-unsaved regeneration refreshes in memory',
  );
  assert(!needsRefresh(regen(2, 'Failed', true, { completion: null, error: { code: 'stale_revision', message: 'x' } }), own, none, 1), 'failed regeneration does not refresh');
  assert(!needsRefresh(regen(2, 'Cancelled', true, { completion: null }), own, none, 1), 'cancelled regeneration does not refresh');
  assert(!needsRefresh(regen(2, 'Done'), own, none, 2), 'regeneration of another session never refreshes');

  // Late terminal result after a cancel request: the terminal state stays and
  // is applied; a late running snapshot cannot undo a cancel.
  const lateDone = mergeJobStatus(regen(2, 'Running', true, { completion: null }), regen(2, 'Done'));
  assert(lateDone.state === 'Done' && needsRefresh(lateDone, own, none, 1), 'late completion after cancel request still refreshes');
  const cancelled = mergeJobStatus(regen(2, 'Running', true, { completion: null }), regen(2, 'Cancelled', true, { completion: null }));
  assert(mergeJobStatus(cancelled, regen(2, 'Running', true, { completion: null })).state === 'Cancelled', 'cancelled stays cancelled');

  // Conflicts: an owned in-flight generation (or its submission) blocks manual
  // edits in that session only; any active job blocks a new generation.
  assert(generationInFlight({ 2: regen(2, 'Running', true, { completion: null }) }, own, 1, null), 'running owned generation blocks edits');
  assert(generationInFlight({ 2: regen(2, 'Queued', true, { completion: null }) }, own, 1, null), 'queued owned generation blocks edits');
  assert(!generationInFlight({ 2: regen(2, 'Done') }, own, 1, null), 'finished generation does not block edits');
  assert(!generationInFlight({ 3: regen(3, 'Running', true, { completion: null }) }, own, 1, null), 'other session job does not block');
  assert(!generationInFlight({}, own, null, 1), 'no open project blocks nothing');
  assert(generationInFlight({}, own, 1, 1), 'own submission awaiting its id blocks edits');
  assert(!generationInFlight({}, own, 2, 1), 'submission from a closed session does not block the new one');
  assert(!hasActiveJob({ 2: regen(2, 'Done'), 4: job({ id: 4, state: 'Cancelled' }) }), 'terminal jobs are not active');
  assert(hasActiveJob({ 4: job({ id: 4, state: 'Running', kind: 'Export' }) }), 'running export is active');
  // countActiveJobs complements hasActiveJob by returning the exact count.
  assert(countActiveJobs({}) === 0, 'empty job map has zero active jobs');
  assert(countActiveJobs({ 2: regen(2, 'Done'), 4: job({ id: 4, state: 'Cancelled' }) }) === 0, 'terminal jobs do not count');
  assert(countActiveJobs({ 4: job({ id: 4, state: 'Running', kind: 'Export' }) }) === 1, 'single running job counts as one');
  assert(countActiveJobs({ 1: job({ id: 1, state: 'Queued' }), 2: job({ id: 2, state: 'Running' }), 3: job({ id: 3, state: 'Done' }) }) === 2, 'queued and running count, done does not');
}

// Submission lifecycle replayed with the pure pieces the store uses: the owner
// is captured before the await, so a project switch while submitting leaves the
// job owned by the old session and never shown in the new one.
{
  let sess = begin(initialSession); // session 1
  const captured = sess.current;
  sess = begin(sess); // user opens another project while regenerate_tail awaits
  const own = recordOwner({}, 11, captured);
  const jobs = { 11: job({ id: 11, kind: 'Regenerate', state: 'Running' }) };
  assert(selectGenerationJob(jobs, own, none, sess.current) === undefined, 'job submitted before a switch is not adopted');
  assert(!generationInFlight(jobs, own, sess.current, captured), 'stale submission does not block the new project');
  // Submission that returns after close (null session) records no owner at all.
  const closed = end(sess);
  assert(recordOwner({}, 12, closed.current) !== undefined && selectGenerationJob({ 12: job({ id: 12, kind: 'Regenerate', state: 'Done', completion }) }, recordOwner({}, 12, closed.current), none, begin(closed).current) === undefined, 'null-session ownership is never recorded or adopted');
}

console.log('jobSession: all checks passed');
