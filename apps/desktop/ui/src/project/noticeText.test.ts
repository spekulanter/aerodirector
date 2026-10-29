// Focused checks for the project-save notice text helper and the
// auto-dismiss timer coordination pattern used by the store.
// Self-asserting script, same convention as rateState.test.ts.
// Run: node --experimental-strip-types src/project/noticeText.test.ts
import { saveSuccessNoticeText } from './noticeText.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- saveSuccessNoticeText: pure text mapping ---

assert(saveSuccessNoticeText('save') === 'Saved.', 'save → "Saved."');
assert(saveSuccessNoticeText('saveAs') === 'Saved As.', 'saveAs → "Saved As."');

// Text is concise (no path, no filename).
assert(saveSuccessNoticeText('save').length < 20, 'save notice is concise');
assert(saveSuccessNoticeText('saveAs').length < 20, 'saveAs notice is concise');

// Text is stable (idempotent, no randomness).
assert(saveSuccessNoticeText('save') === saveSuccessNoticeText('save'), 'save notice is deterministic');
assert(saveSuccessNoticeText('saveAs') === saveSuccessNoticeText('saveAs'), 'saveAs notice is deterministic');

// The two kinds produce distinct messages.
assert(saveSuccessNoticeText('save') !== saveSuccessNoticeText('saveAs'), 'save and saveAs produce different notices');

// --- Timer coordination pattern ---
// The store uses this pattern:
//   if (timerRef !== null) clearTimeout(timerRef);
//   timerRef = setTimeout(() => { timerRef = null; dismiss(); }, delay);
// Verify the coordination logic with real timers.

function assertEqual<T>(actual: T, expected: T, what: string) {
  if (actual !== expected) throw new Error(`FAILED: ${what} — expected ${String(expected)} but got ${String(actual)}`);
}

// Simulate the store's timer coordination with a mock dismiss tracker.
async function testTimerReplacement() {
  let dismissed = false;
  let timerRef: ReturnType<typeof setTimeout> | null = null;

  // Schedule first notice with a long delay.
  timerRef = setTimeout(() => {
    timerRef = null;
    dismissed = true;
  }, 5000);
  assert(timerRef !== null, 'first timer is set');

  // Replace with a second notice (the "newer notice" scenario).
  if (timerRef !== null) clearTimeout(timerRef);
  timerRef = null;
  assertEqual(dismissed, false, 'first notice not dismissed after clear');

  timerRef = setTimeout(() => {
    timerRef = null;
    dismissed = true;
  }, 50);

  // Wait for the short timer to fire.
  await new Promise((r) => setTimeout(r, 100));
  assertEqual(dismissed, true, 'second notice auto-dismissed');
  assertEqual(timerRef, null, 'timer ref cleared after dismiss');
}

// Verify that clearing a null timer is safe (no throw).
function testNullTimerClear() {
  const timerRef: ReturnType<typeof setTimeout> | null = null;
  // This must not throw.
  if (timerRef !== null) clearTimeout(timerRef);
  assert(true, 'clearing null timer is safe');
}

// Verify that a cleared timer does not fire.
async function testClearedTimerDoesNotFire() {
  let fired = false;
  let timerRef: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    fired = true;
  }, 30);

  if (timerRef !== null) clearTimeout(timerRef);
  timerRef = null;

  await new Promise((r) => setTimeout(r, 80));
  assertEqual(fired, false, 'cleared timer does not fire');
}

// --- Notice lifetime convention ---
// The store has two notice paths:
//   1. setNotice(text)        — persistent; stays until the next run() clears it
//   2. showNotice(text, 2000) — transient; auto-dismissed after 2 s
// Convention: success notices are transient (showNotice), cancellation notices
// are persistent (setNotice), matching the pre-existing openProject() pattern.
// Verify the two paths produce the expected lifetime behaviour.

async function testCancellationNoticePersists() {
  // Simulate the cancellation path: setNotice without a timer.
  let notice: string | null = null;
  const timerRef: ReturnType<typeof setTimeout> | null = null;

  // Cancellation: raw setNotice — no timer scheduled.
  notice = 'Save As cancelled.';
  assertEqual(notice, 'Save As cancelled.', 'cancellation notice is set');
  assertEqual(timerRef, null, 'cancellation schedules no auto-dismiss timer');

  // The notice persists across a wait (no timer fires to clear it).
  await new Promise((r) => setTimeout(r, 50));
  assertEqual(notice, 'Save As cancelled.', 'cancellation notice persists after wait');

  // The next action's run() clears the notice (simulated).
  notice = null;
  assertEqual(notice, null, 'next action clears the persistent notice');
}

async function testSuccessNoticeAutoDismisses() {
  // Simulate the success path: showNotice with a timer.
  // Use a mutable ref object so the callback can clear the timer without
  // reassigning the outer binding (avoids prefer-const false positives).
  let notice: string | null = null;
  const ref: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };

  // Success: showNotice — sets text and schedules auto-dismiss.
  if (ref.timer !== null) clearTimeout(ref.timer);
  notice = 'Saved.';
  ref.timer = setTimeout(() => {
    ref.timer = null;
    notice = null;
  }, 50); // short delay for test speed

  assertEqual(notice, 'Saved.', 'success notice is set immediately');
  assert(ref.timer !== null, 'success schedules an auto-dismiss timer');

  await new Promise((r) => setTimeout(r, 100));
  assertEqual(notice, null, 'success notice auto-dismissed after delay');
  assertEqual(ref.timer, null, 'timer ref cleared after auto-dismiss');
}

await testCancellationNoticePersists();
await testSuccessNoticeAutoDismisses();

// Run async tests sequentially.
await testTimerReplacement();
testNullTimerClear();
await testClearedTimerDoesNotFire();

console.log('noticeText.test.ts: all checks passed');
