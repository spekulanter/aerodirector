// Self-asserting checks for the PreviewPane double-click feedback pure model.
// Run: node --experimental-strip-types src/studio/previewFeedback.test.ts
import { feedbackForToggle, FEEDBACK_DURATION_MS } from './previewFeedback.ts';

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`FAILED: ${message}`);
}

assert(feedbackForToggle(true) === 'play', 'paused video shows the play icon');
assert(feedbackForToggle(false) === 'pause', 'playing video shows the pause icon');
assert(FEEDBACK_DURATION_MS > 0 && Number.isFinite(FEEDBACK_DURATION_MS), 'feedback duration is finite and positive');

console.log('previewFeedback: all checks passed');
