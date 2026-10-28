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

// Duration overflow is already tested in oneTapModel.test.ts (MAX u32 = 4294967295).
// The parseTargetSeconds contract rejects > MAX and accepts exactly MAX.

// Scope options: default is EndOfTimeline; explainers distinguish the two modes.
import {
  DEFAULT_QUICK_ADJUST_SCOPE,
  DEFAULT_QUICK_ADJUST_STYLE,
  DEFAULT_QUICK_ADJUST_DURATION_PRESET,
  DEFAULT_QUICK_ADJUST_CUSTOM_DURATION,
  QUICK_ADJUST_SCOPE_OPTIONS,
  quickAdjustExplainer,
} from './quickAdjustModel.ts';

assert(DEFAULT_QUICK_ADJUST_SCOPE === 'EndOfTimeline', 'default scope is EndOfTimeline');
assert(DEFAULT_QUICK_ADJUST_STYLE === 'Highlight', 'default style is Highlight');
assert(DEFAULT_QUICK_ADJUST_DURATION_PRESET === 30, 'default duration preset is 30');
assert(DEFAULT_QUICK_ADJUST_CUSTOM_DURATION === '30', 'default custom duration string is 30');
assert(QUICK_ADJUST_SCOPE_OPTIONS.length === 2, 'two scope options');
assert(QUICK_ADJUST_SCOPE_OPTIONS[0].scope === 'EndOfTimeline', 'first option is EndOfTimeline');
assert(QUICK_ADJUST_SCOPE_OPTIONS[0].label === 'End of timeline', 'first option label is End of timeline');
assert(QUICK_ADJUST_SCOPE_OPTIONS[1].scope === 'AllUnprotectedParts', 'second option is AllUnprotectedParts');
assert(QUICK_ADJUST_SCOPE_OPTIONS[1].label === 'All unprotected parts', 'second option label is All unprotected parts');

assert(
  quickAdjustExplainer('EndOfTimeline').includes('replans only the end of the timeline') &&
    quickAdjustExplainer('EndOfTimeline').includes('and everything before them stay exactly as they are'),
  'tail explainer covers tail mode'
);
assert(
  quickAdjustExplainer('AllUnprotectedParts').includes('replans all unprotected sections between protected clips and pins') &&
    !quickAdjustExplainer('AllUnprotectedParts').includes('and everything before them'),
  'unprotected explainer never mentions everything before them'
);
assert(quickAdjustExplainer() === quickAdjustExplainer('EndOfTimeline'), 'default explainer is EndOfTimeline');

// Duration label formatting: human-readable "30s", "1m", "1m 30s".
import { formatDurationLabel, suggestDurationPreset } from './quickAdjustModel.ts';

assert(formatDurationLabel(30) === '30s', '30 seconds label');
assert(formatDurationLabel(60) === '1m', '60 seconds label');
assert(formatDurationLabel(90) === '1m 30s', '90 seconds label');
assert(formatDurationLabel(0) === '0s', 'zero seconds label');
assert(formatDurationLabel(59) === '59s', '59 seconds label');
assert(formatDurationLabel(120) === '2m', '2 minutes label');
assert(formatDurationLabel(125) === '2m 5s', '2m 5s label');

// Suggest duration preset: closest to current timeline duration.
const presets = [30, 60, 90];
{
  const r = suggestDurationPreset(25, presets);
  assert(r.preset === 30, '25s suggests 30s preset');
}
{
  const r = suggestDurationPreset(45, presets);
  assert(r.preset === 30 || r.preset === 60, '45s suggests closest preset');
}
{
  const r = suggestDurationPreset(55, presets);
  assert(r.preset === 60, '55s suggests 60s preset');
}
{
  const r = suggestDurationPreset(75, presets);
  assert(r.preset === 60, '75s equidistant from 60 and 90, picks first closest (60)');
}
{
  const r = suggestDurationPreset(120, presets);
  assert(r.preset === 'custom', '120s exceeds all presets, suggests custom');
  assert(r.customValue === '120', 'custom value is 120');
}
{
  const r = suggestDurationPreset(0, presets);
  assert(r.preset === 30, '0s defaults to first preset');
}
{
  const r = suggestDurationPreset(90, presets);
  assert(r.preset === 90, 'exactly 90s suggests 90s preset');
}

// Protected clip count: count clips with protected === true.
import { countProtectedClips, formatProtectedClipLabel } from './quickAdjustModel.ts';

assert(countProtectedClips([]) === 0, 'empty timeline has 0 protected');
assert(countProtectedClips([{ protected: false }]) === 0, 'single unprotected clip');
assert(countProtectedClips([{ protected: true }]) === 1, 'single protected clip');
assert(
  countProtectedClips([
    { protected: true },
    { protected: false },
    { protected: true },
    { protected: false },
    { protected: true },
  ]) === 3,
  '3 of 5 clips protected',
);
assert(
  countProtectedClips([
    { protected: false },
    { protected: false },
    { protected: false },
  ]) === 0,
  'no clips protected in all-unprotected timeline',
);
assert(
  countProtectedClips([
    { protected: true },
    { protected: true },
  ]) === 2,
  'all clips protected',
);

// Protected clip label: human-readable context for scope selection.
assert(formatProtectedClipLabel(0, 0) === 'No clips protected', 'no clips at all');
assert(formatProtectedClipLabel(0, 5) === 'No clips protected', 'none protected out of 5');
assert(formatProtectedClipLabel(1, 5) === '1 of 5 clips protected', '1 of 5');
assert(formatProtectedClipLabel(3, 8) === '3 of 8 clips protected', '3 of 8');
assert(formatProtectedClipLabel(5, 5) === '5 of 5 clips protected', 'all protected');

console.log('quickAdjustModel: all checks passed');