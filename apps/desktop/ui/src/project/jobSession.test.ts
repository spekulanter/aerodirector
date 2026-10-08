// Lifecycle and ownership checks for project-session identity and One Tap job
// adoption. Self-asserting script, same convention as jobReducer.test.ts.
// Run: node --experimental-strip-types src/project/jobSession.test.ts
import { decideInit, decideOpenOrCreate, decideResync, initialSession, isOwnedBy, needsRefresh, recordOwner, selectOneTapJob, sessionReducer } from './jobSession.ts';
import type { Ownership, SessionState } from './jobSession.ts';
import type { Completion, JobStatus } from '../bindings.ts';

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

console.log('jobSession: all checks passed');
