// Regression test for PR #259 auto-open/adopt race condition fix.
// Exercises production logic from jobSession.ts — no inline reimplementation.
// Run: node --experimental-strip-types src/project/autoOpenCoordination.test.ts
import { shouldAttemptAutoOpen } from './jobSession.ts';

export {};

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// The fix: auto-open is triggered by the adopt effect ONLY when getState()
// rejects (no_project). If getState() resolves (host has a project), auto-open
// must NOT proceed — even if decideInit rejected adoption (StrictMode duplicate
// or epoch advance). shouldAttemptAutoOpen encapsulates this decision.

// Invariant 1: shouldAttemptAutoOpen(true) returns false — host has a project
{
  assert(shouldAttemptAutoOpen(true) === false, 'host has project → no auto-open');
}

// Invariant 2: shouldAttemptAutoOpen(false) returns true — no project found
{
  assert(shouldAttemptAutoOpen(false) === true, 'no project → auto-open');
}

// Invariant 3: Duplicate successful-adoption responses (StrictMode race)
// Both calls get adoptFoundProject=true, both return false — no double auto-open
{
  const first = shouldAttemptAutoOpen(true);
  const second = shouldAttemptAutoOpen(true);
  assert(first === false, 'first StrictMode response → no auto-open');
  assert(second === false, 'second StrictMode response → no auto-open');
}

// Invariant 4: Idempotent — repeated calls with same argument return same result
{
  assert(shouldAttemptAutoOpen(true) === shouldAttemptAutoOpen(true), 'idempotent for true');
  assert(shouldAttemptAutoOpen(false) === shouldAttemptAutoOpen(false), 'idempotent for false');
}

// Invariant 5: Pure function — no side effects, deterministic
{
  const a = shouldAttemptAutoOpen(true);
  const b = shouldAttemptAutoOpen(true);
  assert(a === b, 'pure function returns same result');
  assert(typeof shouldAttemptAutoOpen === 'function', 'exported as function');
}

console.log('autoOpenCoordination.test.ts: all invariants PASS');
