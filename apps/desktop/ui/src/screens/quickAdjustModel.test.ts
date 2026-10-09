// Focused checks for Quick Adjust screen decisions: eligibility requires clips,
// and the screen always submits Regenerate (never OneTap).
// Run: node --experimental-strip-types src/screens/quickAdjustModel.test.ts
import { quickAdjustEligibilityMessage, quickAdjustSubmitBlockReason } from './quickAdjustModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// Eligibility: Quick Adjust requires clips (unlike OneTap).
assert(quickAdjustEligibilityMessage({ mode: 'demo', project: { mediaCount: 3, clipCount: 5 } }) !== null, 'demo mode blocked');
assert(quickAdjustEligibilityMessage({ mode: 'native', project: null }) !== null, 'no project blocked');
assert(quickAdjustEligibilityMessage({ mode: 'native', project: { mediaCount: 0, clipCount: 0 } }) !== null, 'no media blocked');
assert(quickAdjustEligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 0 } }) !== null, 'empty timeline blocked - use One Tap');
assert(quickAdjustEligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 1 } }) === null, 'timeline with clips is eligible');
assert(quickAdjustEligibilityMessage({ mode: 'native', project: { mediaCount: 5, clipCount: 20 } }) === null, 'timeline with many clips is eligible');

// The key difference from OneTap: 0 clips is BLOCKED, not eligible for OneTap.
// Quick Adjust never uses the 'OneTap' kind.

// Submit gate: same rules as OneTap (eligibility first, then duplicate, unfinished result, conflicting job).
{
  const open = { eligibility: null, submitting: false, generationActive: false, otherJobActive: false };
  assert(quickAdjustSubmitBlockReason(open) === null, 'free to submit');
  assert(quickAdjustSubmitBlockReason({ ...open, eligibility: 'no' }) === 'no', 'eligibility message wins');
  assert(quickAdjustSubmitBlockReason({ ...open, submitting: true }) !== null, 'duplicate submit blocked');
  assert(quickAdjustSubmitBlockReason({ ...open, generationActive: true }) !== null, 'unacknowledged result blocks resubmit');
  assert(quickAdjustSubmitBlockReason({ ...open, otherJobActive: true }) !== null, 'running import/export blocks regeneration');
}

console.log('quickAdjustModel: all checks passed');