// Focused checks for Import screen navigation actions: Back/Home must
// precede Done in tab order, remain available while an import job is active,
// and Done must still navigate to Studio. Self-asserting script, same
// convention as oneTapModel.test.ts.
// Run: node --experimental-strip-types src/screens/importModel.test.ts
import { importActions } from './importModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- Back/Home action ---

{
  const actions = importActions();
  const back = actions.find(a => a.target === 'Home');
  assert(back !== undefined, 'Back/Home action exists');
  assert(back!.label === 'Back', 'Back action label is "Back"');
  assert(back!.disabled === false, 'Back is never disabled (available during active import)');
}

// --- Done/Studio action (unchanged behavior) ---

{
  const actions = importActions();
  const done = actions.find(a => a.target === 'Studio');
  assert(done !== undefined, 'Done/Studio action exists');
  assert(done!.label === 'Done', 'Done action label is "Done"');
  assert(done!.disabled === false, 'Done is never disabled (preserves existing behavior)');
}

// --- Tab order: Back before Done ---

{
  const actions = importActions();
  const backIdx = actions.findIndex(a => a.target === 'Home');
  const doneIdx = actions.findIndex(a => a.target === 'Studio');
  assert(backIdx >= 0 && doneIdx >= 0, 'both actions present');
  assert(backIdx < doneIdx, 'Back comes before Done in action order (tab order)');
}

// --- Exactly two actions, no extras ---

{
  assert(importActions().length === 2, 'exactly 2 actions');
}

// --- Back target is Home, Done target is Studio ---

{
  const actions = importActions();
  assert(actions[0].target === 'Home', 'first action navigates to Home');
  assert(actions[1].target === 'Studio', 'second action navigates to Studio');
}

console.log('importModel.test.ts passed');
