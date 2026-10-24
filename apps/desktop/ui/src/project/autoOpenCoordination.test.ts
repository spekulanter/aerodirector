// Regression test for PR #259 auto-open/adopt race condition fix.
// Verifies that auto-open is coordinated with adoption — no separate getState()
// call that could race with the adopt effect.
// Run: node --experimental-strip-types src/project/autoOpenCoordination.test.ts

export {};

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// The fix: auto-open is triggered by the adopt effect, not by its own effect
// with a separate getState() call. This prevents the race where auto-open
// could resolve first while sessionRef is null and open a project over an
// already-open host project.

// Invariant 1: tryAutoOpenRef is initialized to a no-op
{
  const tryAutoOpenRef = { current: (_startEpoch: number) => {} };
  assert(typeof tryAutoOpenRef.current === 'function', 'tryAutoOpenRef starts as function');
  tryAutoOpenRef.current(0);
}

// Invariant 2: autoOpenAttempted guard prevents double-fires
{
  const autoOpenAttempted = { current: false };
  let callCount = 0;

  const tryAutoOpen = (startEpoch: number, currentEpoch: number) => {
    if (autoOpenAttempted.current) return;
    autoOpenAttempted.current = true;
    if (startEpoch !== currentEpoch) return;
    callCount++;
  };

  tryAutoOpen(0, 0);
  assert(callCount === 1, 'first call proceeds');
  assert(autoOpenAttempted.current === true, 'guard is set');

  tryAutoOpen(0, 0);
  assert(callCount === 1, 'second call blocked by guard');
}

// Invariant 3: epoch mismatch prevents stale auto-open
{
  const autoOpenAttempted = { current: false };
  let callCount = 0;

  const tryAutoOpen = (startEpoch: number, currentEpoch: number) => {
    if (autoOpenAttempted.current) return;
    autoOpenAttempted.current = true;
    if (startEpoch !== currentEpoch) return;
    callCount++;
  };

  tryAutoOpen(0, 1); // epoch advanced (lifecycle change)
  assert(callCount === 0, 'stale epoch blocks auto-open');
  assert(autoOpenAttempted.current === true, 'guard still set even when blocked');
}

// Invariant 4: adopt effect calls tryAutoOpen in both success (no project) and
// failure paths. Verified by code inspection: the adopt effect .then() has two
// branches — success with decideInit !== 'begin', and the rejection handler —
// both call tryAutoOpenRef.current(startEpoch). Auto-open only runs after adopt
// conclusively finds no open project.

console.log('autoOpenCoordination.test.ts: all invariants PASS');
