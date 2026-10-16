import {
  PREVIEW_IDLE_INITIAL,
  PREVIEW_IDLE_MS,
  reducePreviewIdle,
  type PreviewIdleState,
} from './previewIdleSchedule.ts';

function assert(condition: boolean, label: string) {
  if (!condition) {
    throw new Error(`FAIL: ${label}`);
  }
}

function assertEqual<T>(actual: T, expected: T, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`FAIL: ${label} — expected ${e} but got ${a}`);
  }
}

function apply(state: PreviewIdleState, ...events: Parameters<typeof reducePreviewIdle>[1][]) {
  return events.reduce((s, event) => reducePreviewIdle(s, event).state, state);
}

// The idle window is short but non-zero.
assert(PREVIEW_IDLE_MS > 0, 'idle delay must be positive');
assert(PREVIEW_IDLE_MS <= 1000, 'idle delay must stay short (<= 1s)');

// First revision arms the schedule for that revision.
const first = reducePreviewIdle(PREVIEW_IDLE_INITIAL, { type: 'revision', revision: 'r1' });
assertEqual(first.decision, { type: 'arm', revision: 'r1' }, 'first revision arms r1');
assertEqual(first.state, { pending: 'r1', rendered: false }, 'first revision is pending');

// Burst of revisions: each re-arms; the idle fire renders only the latest.
const burst = apply(
  PREVIEW_IDLE_INITIAL,
  { type: 'revision', revision: 'r1' },
  { type: 'revision', revision: 'r2' },
  { type: 'revision', revision: 'r3' },
);
const burstFire = reducePreviewIdle(burst, { type: 'idle' });
assertEqual(burstFire.decision, { type: 'render', revision: 'r3' }, 'burst coalesces to the latest revision');
assert(burstFire.state.rendered, 'idle fire marks the revision as rendered');

// A duplicate or late idle fire never renders twice.
const duplicate = reducePreviewIdle(burstFire.state, { type: 'idle' });
assertEqual(duplicate.decision, { type: 'none' }, 'duplicate idle fire renders nothing');
assertEqual(duplicate.state, burstFire.state, 'duplicate idle fire leaves state unchanged');

// Idle fire with nothing pending renders nothing.
const idleEmpty = reducePreviewIdle(PREVIEW_IDLE_INITIAL, { type: 'idle' });
assertEqual(idleEmpty.decision, { type: 'none' }, 'idle without a pending revision is a no-op');

// A new revision after a render re-arms and renders again on the next idle.
const again = apply(
  burstFire.state,
  { type: 'revision', revision: 'r4' },
);
assertEqual(again, { pending: 'r4', rendered: false }, 'new revision re-arms after a render');
const againFire = reducePreviewIdle(again, { type: 'idle' });
assertEqual(againFire.decision, { type: 'render', revision: 'r4' }, 're-armed revision renders on idle');

// Reset (empty timeline / mode change) drops any pending revision.
const reset = reducePreviewIdle(
  apply(PREVIEW_IDLE_INITIAL, { type: 'revision', revision: 'r1' }),
  { type: 'reset' },
);
assertEqual(reset.state, PREVIEW_IDLE_INITIAL, 'reset clears the schedule');
assertEqual(reset.decision, { type: 'none' }, 'reset renders nothing');
const afterReset = reducePreviewIdle(reset.state, { type: 'idle' });
assertEqual(afterReset.decision, { type: 'none' }, 'idle after reset renders nothing');

// Scheduling never mutates the input state (purity).
const before = { pending: 'r1', rendered: false } as const;
const snapshot = JSON.stringify(before);
reducePreviewIdle(before, { type: 'idle' });
assertEqual(JSON.stringify(before), snapshot, 'reducer does not mutate its input');

console.log('previewIdleSchedule.test.ts passed');
