// Focused tests for Inspector transition-frames input validation.
// Self-asserting script, same convention as ./inspectorAudioDedup.test.ts.
// Run: node --experimental-strip-types --test src/studio/transitionModel.test.ts
import { prepareTransitionFrames, dedupTransitionCommit, transitionRecoveryValue } from './transitionModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- prepareTransitionFrames ---

// Zero is valid (hard cut).
assert(prepareTransitionFrames(0) === 0, 'prepareTransitionFrames(0) === 0 (hard cut)');

// Positive integers pass through.
assert(prepareTransitionFrames(24) === 24, 'prepareTransitionFrames(24) === 24');
assert(prepareTransitionFrames(1) === 1, 'prepareTransitionFrames(1) === 1');
assert(prepareTransitionFrames(100) === 100, 'prepareTransitionFrames(100) === 100');

// Floats are truncated to integer.
assert(prepareTransitionFrames(24.7) === 24, 'prepareTransitionFrames truncates 24.7 → 24');
assert(prepareTransitionFrames(0.9) === 0, 'prepareTransitionFrames truncates 0.9 → 0');

// Negative values return null (do not mutate).
assert(prepareTransitionFrames(-1) === null, 'prepareTransitionFrames(-1) === null');
assert(prepareTransitionFrames(-100) === null, 'prepareTransitionFrames(-100) === null');
assert(prepareTransitionFrames(-0.5) === null, 'prepareTransitionFrames(-0.5) === null');

// Non-finite values return null (do not mutate).
assert(prepareTransitionFrames(NaN) === null, 'prepareTransitionFrames(NaN) === null');
assert(prepareTransitionFrames(Infinity) === null, 'prepareTransitionFrames(Infinity) === null');
assert(prepareTransitionFrames(-Infinity) === null, 'prepareTransitionFrames(-Infinity) === null');

// --- dedupTransitionCommit ---

// Same value suppresses.
assert(dedupTransitionCommit(0, 0) === null, 'dedup suppresses identical zero');
assert(dedupTransitionCommit(24, 24) === null, 'dedup suppresses identical 24');

// Different value passes through.
assert(dedupTransitionCommit(24, 0) === 24, 'dedup passes through new value 24');
assert(dedupTransitionCommit(0, 24) === 0, 'dedup passes through return to zero (hard cut)');

// --- Simulated user flow ---

// User types "24" in the input, commits.
let lastCommitted = 0;
const submitted: number[] = [];

function simulateCommit(rawValue: number) {
  const prepared = prepareTransitionFrames(rawValue);
  if (prepared === null) return; // invalid input — do not mutate
  const value = dedupTransitionCommit(prepared, lastCommitted);
  if (value !== null) {
    lastCommitted = value;
    submitted.push(value);
  }
}

// Valid input: 24 frames.
simulateCommit(24);
assert(submitted.length === 1, 'one submit for 24 frames');
assert(submitted[0] === 24, 'submitted value is 24');

// Duplicate commit (e.g. blur after Enter) — suppressed.
simulateCommit(24);
assert(submitted.length === 1, 'duplicate 24 suppressed');

// User clears to 0 (hard cut).
simulateCommit(0);
assert(submitted.length === 2, 'zero (hard cut) submitted');
assert(submitted[1] === 0, 'submitted value is 0');

// Invalid input: negative — must not mutate.
simulateCommit(-5);
assert(submitted.length === 2, 'negative input did not submit');
assert(lastCommitted === 0, 'lastCommitted unchanged after invalid input');

// Invalid input: NaN — must not mutate.
simulateCommit(NaN);
assert(submitted.length === 2, 'NaN input did not submit');

// Valid input again after invalid.
simulateCommit(48);
assert(submitted.length === 3, 'valid input after invalid submits');
assert(submitted[2] === 48, 'submitted value is 48');

// --- transitionRecoveryValue ---

// Returns the persisted value unchanged.
assert(transitionRecoveryValue(0) === 0, 'transitionRecoveryValue(0) === 0');
assert(transitionRecoveryValue(24) === 24, 'transitionRecoveryValue(24) === 24');
assert(transitionRecoveryValue(100) === 100, 'transitionRecoveryValue(100) === 100');

// --- Simulated rejection recovery ---

// Regression: when the backend rejects a set_transition edit, the Inspector
// input must revert to the actual persisted value, not the user-typed value.
{
  let lastCommitted = 0;
  const persisted = 0; // clip.transition_in_frames (authoritative backend value)
  const displayValues: string[] = [];
  const submitted: number[] = [];

  function simulateCommitWithRecovery(rawValue: number, backendAccepts: boolean) {
    const prepared = prepareTransitionFrames(Number.isNaN(rawValue) ? NaN : rawValue);
    if (prepared === null) {
      // Invalid input — revert to persisted.
      displayValues.push(String(persisted));
      return;
    }
    displayValues.push(String(prepared));
    const value = dedupTransitionCommit(prepared, lastCommitted);
    if (value !== null) {
      lastCommitted = value;
      submitted.push(value);
      if (!backendAccepts) {
        // Rejected — restore the actual persisted value.
        const recovered = transitionRecoveryValue(persisted);
        lastCommitted = recovered;
        displayValues.push(String(recovered));
      }
    }
  }

  // User types 24, backend rejects.
  simulateCommitWithRecovery(24, false);
  assert(submitted.length === 1, 'rejection test: one submit attempted');
  assert(submitted[0] === 24, 'rejection test: submitted value is 24');
  assert(lastCommitted === 0, 'rejection test: lastCommitted reverted to persisted (0)');
  assert(displayValues[displayValues.length - 1] === '0', 'rejection test: display reverted to "0"');

  // User tries to re-submit 24 — must NOT be suppressed by dedup, because
  // lastCommitted was reset to the persisted value (0), not the rejected value (24).
  simulateCommitWithRecovery(24, true);
  assert(submitted.length === 2, 'rejection test: re-submit after recovery is not suppressed');
  assert(submitted[1] === 24, 'rejection test: re-submitted value is 24');

  // User types 48, backend rejects again.
  simulateCommitWithRecovery(48, false);
  assert(submitted.length === 3, 'rejection test: second rejection attempted');
  assert(lastCommitted === 0, 'rejection test: lastCommitted reverted again to persisted (0)');
  assert(displayValues[displayValues.length - 1] === '0', 'rejection test: display reverted again to "0"');

  // Invalid input after rejection — still reverts to persisted.
  simulateCommitWithRecovery(-5, false);
  assert(displayValues[displayValues.length - 1] === '0', 'rejection test: invalid input after rejection reverts to persisted');
  assert(lastCommitted === 0, 'rejection test: lastCommitted unchanged after invalid input');
}

console.log('All transitionModel tests passed.');
