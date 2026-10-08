// Lifecycle and ownership checks for project-session identity and One Tap job
// adoption. Self-asserting script, same convention as jobReducer.test.ts.
// Run: node --experimental-strip-types src/project/jobSession.test.ts
import { initialSession, isOwnedBy, needsRefresh, recordOwner, selectOneTapJob, sessionReducer } from './jobSession.ts';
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

console.log('jobSession: all checks passed');
