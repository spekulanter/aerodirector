// Checks for how a tail-regeneration result is explained: kept/changed counts,
// exact shortfall, and never claiming the target on a shortage.
// Run: node --experimental-strip-types src/screens/regenModel.test.ts
import { describeRegeneration, formatFrameSpan, formatExactSeconds, reachedTarget } from './regenModel.ts';
import type { RegenSummary } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const base: RegenSummary = {
  style: 'Cinematic', requested_seconds: 30, sequence_rate: '30000/1001', changed: true,
  anchor_frames: 300, target_frames: 900, achieved_frames: 900, shortfall_frames: 0,
  anchor: { num: '3003', den: '300' }, target: { num: '9009', den: '300' }, achieved: { num: '9009', den: '300' },
  shortfall: { num: '0', den: '1' }, shortfall_reason: null, deleted_clips: 3, added_clips: 4, analyzed_media: [], skipped_media: [],
};
const text = (s: RegenSummary) => {
  const v = describeRegeneration(s);
  return [v.headline, ...v.lines].join('\n');
};

// Target reached: kept prefix and changed clips are both reported.
{
  const v = describeRegeneration(base);
  assert(v.tone === 'reached' && reachedTarget(base), 'full plan reaches the target');
  assert(text(base).includes('300 frames') && text(base).includes('3 tail clips removed, 4 clips added'), 'kept and changed reported');
  assert(!text(base).includes('short'), 'no shortage wording when reached');
}

// Shortage: exact frames and reason, never "regenerated" without the shortage.
{
  const short: RegenSummary = {
    ...base, achieved_frames: 800, shortfall_frames: 100, achieved: { num: '8008', den: '300' }, shortfall: { num: '1001', den: '300' },
    shortfall_reason: 'InsufficientCandidates',
  };
  const v = describeRegeneration(short);
  assert(v.tone === 'short' && !reachedTarget(short), 'shortage is not success');
  assert(v.headline.includes('100 frames') && v.headline.includes('not enough usable footage'), 'exact shortfall and reason shown');
  for (const reason of ['BatchLimit', 'PinnedTail'] as const) {
    assert(describeRegeneration({ ...short, shortfall_reason: reason }).tone === 'short', `${reason} is a shortage`);
  }
}

// Inconsistent or ambiguous summaries are treated as shortages, not success.
{
  assert(!reachedTarget({ ...base, shortfall_reason: 'BatchLimit' }), 'reason alone means shortage');
  assert(!reachedTarget({ ...base, shortfall_frames: 1 }), 'nonzero shortfall frames means shortage');
  assert(!reachedTarget({ ...base, achieved_frames: 899 }), 'achieved below target means shortage');
  assert(!reachedTarget({ ...base, achieved: { num: '1', den: '1' } }), 'exact achieved below exact target means shortage');
  assert(!reachedTarget({ ...base, shortfall: { num: '1', den: '300' } }), 'nonzero exact shortfall means shortage');
  assert(!reachedTarget({ ...base, target: { num: '1', den: '0' } }), 'malformed exact time means shortage, no throw');
  assert(!reachedTarget({ ...base, target_frames: Number.MAX_SAFE_INTEGER + 2, achieved_frames: Number.MAX_SAFE_INTEGER + 2 }), 'unsafe frame counts are not claimed as reached');
  const unreasoned = describeRegeneration({ ...base, achieved_frames: 800, shortfall_frames: 100 });
  assert(unreasoned.tone === 'short', 'shortage without a reason is still reported');
}

// No-op: nothing changed, no edit counts or target claims.
{
  const v = describeRegeneration({ ...base, changed: false, deleted_clips: 0, added_clips: 0 });
  assert(v.tone === 'noop' && v.headline.includes('Nothing was changed'), 'no-op says nothing changed');
  assert(!text({ ...base, changed: false }).includes('removed'), 'no-op does not report edits');
}

// Frame spans stay exact integers; unknown or unparsable rates fall back to exact seconds.
{
  assert(formatFrameSpan(300, '30000/1001', { num: '1', den: '1' }) === '300 frames (00:00:10:00)', 'frames with nominal timecode');
  assert(formatFrameSpan(300, 'garbage', { num: '3003', den: '300' }) === '3003/300 s', 'unparsable rate shows exact seconds');
  assert(formatFrameSpan(300, '0/1', { num: '5', den: '1' }) === '5 s', 'zero rate shows exact seconds');
  assert(formatFrameSpan(-1, '30/1', { num: '1', den: '30' }) === '1/30 s', 'negative frames fall back');
  assert(formatFrameSpan(1.5, '30/1', { num: '1', den: '30' }) === '1/30 s', 'fractional frames fall back');
  // 2^53 + 1 cannot be held exactly as a number; it must not be printed as if exact.
  assert(formatFrameSpan(9007199254740993, '30/1', { num: '9007199254740993', den: '30' }) === '9007199254740993/30 s', 'unsafe integers fall back to exact seconds');
  assert(formatExactSeconds({ num: '7', den: '1' }) === '7 s', 'whole seconds');
}

console.log('regenModel: all checks passed');
