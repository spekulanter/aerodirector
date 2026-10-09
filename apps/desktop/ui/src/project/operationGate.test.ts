// Overlapping-command accounting for the store's shared `busy` flag. A job
// refresh that finishes while an Open is still in flight must not clear `busy`:
// doing so re-enables the TopBar commands that carry no revision token (Save,
// Save As, Close act on whichever project the host holds, not the one on
// screen) against a view that is about to be replaced.
// Self-asserting script, same convention as rateState.test.ts.
// Run: node --experimental-strip-types src/project/operationGate.test.ts
import { enterOperation, leaveOperation } from './operationGate.ts';
import type { OperationGate } from './operationGate.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

// A command whose completion the test controls, standing in for one host call.
function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = (error) => rej(error);
  });
  return { promise, resolve, reject };
}

// A macrotask, so every pending microtask has run and an awaited command has
// fully settled — its finally included — before the next step is asserted.
const settled = () => new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); });

interface Harness {
  readonly gate: OperationGate;
  // Every value busy was written with, in order; an early clear shows up here.
  readonly writes: boolean[];
  readonly busy: boolean;
  start(action: () => Promise<void>): Promise<boolean>;
}

// Stands in for store.tsx run(): the gate is entered synchronously before the
// first await and left in a finally, and busy is written only on the transitions
// the gate reports. Same control flow, no React — rateState.test.ts uses the same
// device for the store's synchronous generation ref.
function makeHarness(): Harness {
  const gate: OperationGate = { active: 0 };
  const writes: boolean[] = [];
  let busy = false;
  const setBusy = (next: boolean) => {
    busy = next;
    writes.push(next);
  };
  async function start(action: () => Promise<void>): Promise<boolean> {
    if (enterOperation(gate)) setBusy(true);
    try {
      await action();
      return true;
    } catch {
      // store.tsx awaits fail(error) here, which resynchronises and never
      // rethrows, so the finally lands a turn later than the throw.
      await settled();
      return false;
    } finally {
      if (leaveOperation(gate)) setBusy(false);
    }
  }
  return {
    gate,
    writes,
    start,
    get busy() {
      return busy;
    },
  };
}

// Mirrors the App.tsx TopBar gate for the three commands that carry no revision
// token: Save, Save As and Close are disabled on `busy` alone (plus "a project
// is on screen"), so they become reachable the moment busy clears. The
// assertions below are on this effect, never on banner or notice text.
function tokenlessReachable(h: Harness, projectOnScreen: boolean): boolean {
  return !h.busy && projectOnScreen;
}

// The reported interleaving: a job refresh finishes while an Open is pending.
{
  const h = makeHarness();
  const dialog = deferred(); // nativeApi.pickOpenPath()
  const hostOpen = deferred(); // nativeApi.openProject(path)
  const getState = deferred(); // refresh's api.getState()

  const open = h.start(async () => {
    await dialog.promise;
    await hostOpen.promise;
  });
  let refreshStarted = false;
  const refresh = h.start(async () => {
    refreshStarted = true;
    await getState.promise;
  });

  assert(h.busy, 'an in-flight command raises busy');
  assert(h.gate.active === 2, 'both overlapping scopes are counted');
  assert(refreshStarted, 'the gate never serialises: the refresh ran while the Open was pending');

  dialog.resolve();
  await settled();
  assert(h.busy && h.gate.active === 2, 'passing the dialog keeps busy raised');

  // job://done -> jobStore dispatches refresh() with no busy gate of its own, so
  // it resolves first while the Open is still awaiting the host call. This is
  // the ordering that used to clear busy and hand the user a clickable
  // Close/Save As over a project mid-switch.
  getState.resolve();
  await settled();
  assert(h.gate.active === 1, 'the finished refresh left its scope');
  assert(h.busy, 'a refresh finishing mid-Open does not clear busy');
  assert(!tokenlessReachable(h, true), 'Close/Save As stay unreachable while the Open is in flight');

  hostOpen.resolve();
  await settled();
  assert(h.gate.active === 0, 'the Open left the last scope');
  assert(!h.busy, 'busy clears once every overlapping command has settled');
  assert(tokenlessReachable(h, true), 'the TopBar is usable again after the Open commits');
  assert(h.writes.join() === 'true,false', `busy written exactly twice, got ${h.writes.join()}`);
  await Promise.all([open, refresh]);
  assert(h.writes.join() === 'true,false', 'settling both promises writes busy no further');
}

// The reverse order: the Open settles while a refresh is still pending.
{
  const h = makeHarness();
  const hostOpen = deferred();
  const getState = deferred();
  const open = h.start(async () => {
    await hostOpen.promise;
  });
  const refresh = h.start(async () => {
    await getState.promise;
  });

  hostOpen.resolve();
  await settled();
  assert(h.busy && h.gate.active === 1, 'a pending refresh keeps busy raised after the Open settled');
  assert(!tokenlessReachable(h, true), 'Close/Save As stay unreachable while the refresh is in flight');

  getState.resolve();
  await settled();
  assert(!h.busy && h.gate.active === 0, 'the last scope settling returns to idle');
  assert(h.writes.join() === 'true,false', 'no mid-flight clear in the reverse order either');
  await Promise.all([open, refresh]);
}

// Three overlapping scopes (Open + job refresh + a manual edit), finishing in a
// mixed order: only the last one may clear busy.
{
  const h = makeHarness();
  const first = deferred();
  const middle = deferred();
  const last = deferred();
  const all = [
    h.start(async () => { await first.promise; }),
    h.start(async () => { await middle.promise; }),
    h.start(async () => { await last.promise; }),
  ];
  assert(h.gate.active === 3 && h.busy, 'three scopes are counted');

  middle.resolve();
  await settled();
  assert(h.busy && h.gate.active === 2, 'the middle scope finishing keeps busy raised');
  last.resolve();
  await settled();
  assert(h.busy && h.gate.active === 1, 'two of three settled is still busy');
  first.resolve();
  await settled();
  assert(!h.busy && h.gate.active === 0, 'idle only after the last of three');
  assert(h.writes.join() === 'true,false', 'busy written exactly once either way');
  await Promise.all(all);
}

// An ordinary, non-overlapping run returns to idle exactly once per outcome:
// completion, failure and a cancelled Open.
{
  const h = makeHarness();

  const done = deferred();
  const completed = h.start(async () => {
    await done.promise;
  });
  assert(h.busy, 'a single command raises busy');
  done.resolve();
  await settled();
  assert(await completed, 'a completed command reports success');
  assert(!h.busy && h.gate.active === 0, 'a completed command returns to idle');

  // A failure is routed through fail() by the store and resolves false; it must
  // not strand the flag.
  const boom = deferred();
  const failed = h.start(async () => {
    await boom.promise;
    throw new Error('stale_revision');
  });
  assert(h.busy, 'a failing command is busy while in flight');
  boom.reject(new Error('stale_revision'));
  await settled();
  assert((await failed) === false, 'a failed command reports failure');
  assert(!h.busy && h.gate.active === 0, 'a failed command still returns to idle');

  // openProject's cancelled path (pickOpenPath -> null) sets a notice and returns
  // normally, so it is an ordinary completion as far as busy is concerned.
  const cancelled = await h.start(async () => {
    /* Open cancelled. */
  });
  await settled();
  assert(cancelled, 'a cancelled Open is an ordinary completion');
  assert(!h.busy && h.gate.active === 0, 'a cancelled Open returns to idle, not to a stuck busy');

  assert(
    h.writes.join() === 'true,false,true,false,true,false',
    `each sequential command wrote busy exactly twice, got ${h.writes.join()}`,
  );
}

// A failure inside one of two overlapping scopes must not clear busy for the
// survivor, or the reported hole simply reopens on the error path.
{
  const h = makeHarness();
  const hostOpen = deferred();
  const getState = deferred();
  const open = h.start(async () => {
    await hostOpen.promise;
  });
  const refresh = h.start(async () => {
    await getState.promise;
    throw new Error('io');
  });

  getState.resolve();
  // Two turns: the throw resumes the action, then the catch awaits fail() before
  // the finally can leave the scope.
  await settled();
  await settled();
  assert(h.gate.active === 1, 'the failed refresh left its scope');
  assert(h.busy, 'a failure in one scope does not clear busy for the pending Open');
  assert(!tokenlessReachable(h, true), 'Close/Save As stay unreachable after the failed refresh');

  hostOpen.resolve();
  await settled();
  assert(!h.busy && h.gate.active === 0, 'idle only after the surviving Open settled');
  assert(h.writes.join() === 'true,false', 'no mid-flight clear on the error path');
  await Promise.all([open, refresh]);
}

// The transition contract itself, and why the count is clamped: a gate driven
// negative would swallow the next raise and wedge the whole UI shut.
{
  const gate: OperationGate = { active: 0 };
  assert(leaveOperation(gate) === false, 'leaving an idle gate is a no-op');
  assert(gate.active === 0, 'the count is clamped at zero, never negative');
  assert(enterOperation(gate) === true, 'a clamped gate still raises busy on the next entry');
  assert(enterOperation(gate) === false, 'a second overlapping entry does not re-raise');
  assert(gate.active === 2, 'both entries are counted');
  assert(leaveOperation(gate) === false, 'the first leave keeps busy up');
  assert(leaveOperation(gate) === true, 'the last leave clears it');
  assert(gate.active === 0, 'balanced entries and leaves return to idle');
}

console.log('operationGate.test.ts: ok');
