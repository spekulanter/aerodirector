// Self-asserting checks for the preview double-click feedback pure model.
// Run: node --experimental-strip-types src/studio/previewFeedback.test.ts
import { feedbackForToggle, FEEDBACK_DURATION_MS } from './previewFeedback.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function assertEqual<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)} but got ${String(actual)}`);
  }
}

// Double-click on a paused video should surface a 'play' icon.
assertEqual(feedbackForToggle(true), 'play', 'paused → play icon');

// Double-click on a playing video should surface a 'pause' icon.
assertEqual(feedbackForToggle(false), 'pause', 'playing → pause icon');

// Feedback duration must be a positive, finite number of milliseconds.
assert(FEEDBACK_DURATION_MS > 0, 'FEEDBACK_DURATION_MS is positive');
assert(Number.isFinite(FEEDBACK_DURATION_MS), 'FEEDBACK_DURATION_MS is finite');

// The return value is always one of the two valid icons (exhaustive check).
for (const input of [true, false]) {
  const result = feedbackForToggle(input);
  assert(result === 'play' || result === 'pause', `exhaustive icon for ${input}`);
}

console.log('previewFeedback: all checks passed');
