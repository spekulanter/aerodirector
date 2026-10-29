// In-flight accounting for the store's single shared `busy` flag. `run()` used
// to raise and clear one boolean per call, so any second command that finished
// first cleared `busy` for both — a job refresh (started by jobStore with no
// busy gate of its own) could do that while an Open was still awaiting its
// dialog and host call. That re-enabled the TopBar commands which carry no
// revision token — Save, Save As and Close act on whichever project the host
// holds, not the one on screen — against a view that was about to be replaced.
// Counting scopes instead makes `busy` mean "a command is in flight" rather
// than "the last command that finished". Framework-free so the overlapping
// interleavings can be tested with `node --test`; see operationGate.test.ts.
export interface OperationGate {
  // run() scopes currently in flight. Never negative; a gate that reached zero
  // raises busy again on the next entry, so it can never wedge shut.
  active: number;
}

// Enter a scope. Returns true only on the 0 -> 1 transition, which is the only
// point at which the caller should raise `busy`: every later entry is already
// covered by a flag that is still up.
export function enterOperation(gate: OperationGate): boolean {
  gate.active += 1;
  return gate.active === 1;
}

// Leave a scope. Returns true only on the 1 -> 0 transition, which is the only
// point at which the caller should clear `busy`, so an overlapping command can
// never clear it early. Called from a finally: a normal completion, a cancelled
// Open and a failure all leave the same way, and none of them can strand the
// flag. Clamped at zero so an unbalanced leave cannot drive the count negative
// and swallow the next raise.
export function leaveOperation(gate: OperationGate): boolean {
  if (gate.active === 0) return false;
  gate.active -= 1;
  return gate.active === 0;
}
