// Selector behavior tests for session ownership logic.
// This test verifies that pure selector functions correctly handle session-based
// job ownership when state is manually constructed.
//
// LIMITATIONS:
// - This test does NOT test the actual submitGeneration async flow from jobStore.
// - The session capture timing (before/after awaits) in production code is untested.
// - Testing the real async submission would require React testing infrastructure
//   (jest/testing-library) and Tauri mocking, which is not currently available.
//
// What this test DOES verify:
// - Pure selector functions (selectGenerationJob, isOwnedBy, generationInFlight)
//   correctly filter jobs by session ownership
// - Session lifecycle (begin/end) works correctly for pure state
// - Job ownership records preserve the session they were created with
//
// Run: node --experimental-strip-types src/screens/quickAdjustSession.test.ts
import {
  sessionReducer,
  recordOwner,
  isOwnedBy,
  selectGenerationJob,
  generationInFlight,
  initialSession,
  type Ownership,
  type SessionState,
} from '../project/jobSession.ts';
import { mergeJobStatus } from '../project/jobReducer.ts';
import type { JobStatus, Completion } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function job(partial: Partial<JobStatus> & Pick<JobStatus, 'id' | 'state'>): JobStatus {
  return { kind: 'Regenerate', percent: null, frames_done: null, total_frames: null, completion: null, error: null, ...partial };
}

const none: ReadonlySet<number> = new Set();
const completion: Completion = { path: null, revision: 'r2', wall_time_ms: 1, imported: [], thumbnails: [], one_tap: null, regeneration: null };

// SCENARIO: Session switch during job lifecycle
// This tests selector behavior when a job is owned by one session
// but the user has switched to a different session.
// Note: This manually constructs state; it does not test the production
// async submission flow that would create this state.

console.log('Testing session-based job ownership selectors...');

{
  // Test scenario: manually constructed state to verify selector behavior
  let session: SessionState = initialSession;

  // Session 1 starts
  session = sessionReducer(session, { type: 'begin' });
  assert(session.current === 1, 'session 1 starts');
  const session1 = session.current;

  // Job is recorded with session 1 as owner
  const ownerSession = session1;

  // Simulate session switch (manual state construction)
  session = sessionReducer(session, { type: 'begin' });
  assert(session.current === 2, 'session 2 starts while job is in flight');
  const session2 = session.current;

  // Construct job state manually
  const jobId = 42;
  const jobs: Record<number, JobStatus> = {
    [jobId]: job({ id: jobId, state: 'Running' }),
  };

  // Record ownership with session 1
  const ownership: Ownership = recordOwner({}, jobId, ownerSession);

  // Verify: selector correctly identifies ownership
  assert(isOwnedBy(ownership, jobId, session1), 'job is owned by session 1');
  assert(!isOwnedBy(ownership, jobId, session2), 'job is NOT owned by session 2');

  // Verify: session 2 does NOT see the job
  assert(selectGenerationJob(jobs, ownership, none, session2) === undefined, 'session 2 does not see session 1 job');

  // Verify: session 1 would see the job if it were still open
  assert(selectGenerationJob(jobs, ownership, none, session1)?.id === jobId, 'session 1 would see its own job');

  // Verify: generationInFlight correctly handles the stale submission
  assert(!generationInFlight(jobs, ownership, session2, session1), 'stale submission does not block new project');
  assert(generationInFlight(jobs, ownership, session1, session1), 'original session still sees its in-flight job');

  // Simulate job completion
  jobs[jobId] = mergeJobStatus(jobs[jobId], job({ id: jobId, state: 'Done', completion }));
  assert(jobs[jobId].state === 'Done', 'job completes');

  // Verify: session 2 still does not see the completed job
  assert(selectGenerationJob(jobs, ownership, none, session2) === undefined, 'session 2 still does not see completed job');

  // User returns to session 1's project (new session 3, same project file)
  session = sessionReducer(sessionReducer(session, { type: 'end' }), { type: 'begin' });
  assert(session.current === 3, 'session 3 starts (reopen session 1 project)');
  const session3 = session.current;

  // Verify: session 3 does NOT see session 1's job (different session)
  assert(selectGenerationJob(jobs, ownership, none, session3) === undefined, 'reopen does not adopt old session job');
}

console.log('quickAdjustSession: selector behavior tests passed');
console.log('Note: This test does NOT verify async submission behavior in production code.');