// Regression test for PR #259 auto-open/adopt race condition fix.
// Exercises production logic from jobSession.ts — no inline reimplementation.
// Run: node --experimental-strip-types src/project/autoOpenCoordination.test.ts
import { shouldAttemptAutoOpen } from './jobSession.ts';

export {};

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// The fix: auto-open is triggered by the adopt effect ONLY when getState()
// rejects with explicit 'no_project' error code. Other errors (IPC failure,
// transient errors) must NOT trigger auto-open — a project may already be
// open, or the failure may be transient. shouldAttemptAutoOpen encapsulates
// this decision.

// Invariant 1: shouldAttemptAutoOpen('no_project') returns true — no project found
{
  assert(shouldAttemptAutoOpen('no_project') === true, 'no_project error → auto-open');
}

// Invariant 2: shouldAttemptAutoOpen('ipc') returns false — IPC failure, don't auto-open
{
  assert(shouldAttemptAutoOpen('ipc') === false, 'ipc error → no auto-open');
}

// Invariant 3: shouldAttemptAutoOpen(null) returns false — non-CommandError, don't auto-open
{
  assert(shouldAttemptAutoOpen(null) === false, 'null error code → no auto-open');
}

// Invariant 4: shouldAttemptAutoOpen with other error codes returns false
{
  assert(shouldAttemptAutoOpen('internal') === false, 'internal error → no auto-open');
  assert(shouldAttemptAutoOpen('unknown') === false, 'unknown error → no auto-open');
}

// Invariant 5: Idempotent — repeated calls with same argument return same result
{
  assert(shouldAttemptAutoOpen('no_project') === shouldAttemptAutoOpen('no_project'), 'idempotent for no_project');
  assert(shouldAttemptAutoOpen('ipc') === shouldAttemptAutoOpen('ipc'), 'idempotent for ipc');
  assert(shouldAttemptAutoOpen(null) === shouldAttemptAutoOpen(null), 'idempotent for null');
}

// Invariant 6: Pure function — no side effects, deterministic
{
  const a = shouldAttemptAutoOpen('no_project');
  const b = shouldAttemptAutoOpen('no_project');
  assert(a === b, 'pure function returns same result');
  assert(typeof shouldAttemptAutoOpen === 'function', 'exported as function');
}

// Invariant 7: Only 'no_project' triggers auto-open, all other codes do not
{
  const errorCodes = ['no_project', 'ipc', 'internal', 'demo_unsupported', 'io', null];
  const results = errorCodes.map(code => shouldAttemptAutoOpen(code));
  const autoOpenCount = results.filter(r => r === true).length;
  assert(autoOpenCount === 1, 'exactly one error code triggers auto-open');
  assert(results[0] === true, 'no_project is the only code that triggers auto-open');
}

console.log('autoOpenCoordination.test.ts: all invariants PASS');
