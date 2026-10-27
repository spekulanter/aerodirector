// Races of the authoritative-rate loader across session changes.
// Run: node --experimental-strip-types src/project/rateState.test.ts
import { canRetry, initialRate, rateReducer, retryRate } from './rateState.ts';
import type { RateEvent, RateState } from './rateState.ts';
import { frameGridNotice, gridForRate, frameRangeToFlicks } from '../studio/pinModel.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}
const run = (events: RateEvent[], from: RateState = initialRate) => events.reduce(rateReducer, from);

// A counter standing in for the store's synchronous generation ref.
let gen = 0;
const next = () => ++gen;

// open -> loading -> loaded
{
  const g = next();
  const s = run([{ type: 'reset', gen: g, rate: null }, { type: 'loading', gen: g }, { type: 'loaded', gen: g, rate: '48/1' }]);
  assert(s.status === 'known' && s.rate === '48/1', 'open then loaded is known');
}
// two unsaved projects (null paths): delayed success of the first is dropped
{
  const g1 = next();
  let s = run([{ type: 'reset', gen: g1, rate: null }, { type: 'loading', gen: g1 }]);
  const g2 = next(); // second project replaces the first before the read returns
  s = run([{ type: 'reset', gen: g2, rate: '30/1' }], s);
  s = run([{ type: 'loaded', gen: g1, rate: '48/1' }], s);
  assert(s.status === 'known' && s.rate === '30/1', 'stale success cannot overwrite new project rate');
}
// delayed success after close
{
  const g1 = next();
  let s = run([{ type: 'reset', gen: g1, rate: null }, { type: 'loading', gen: g1 }]);
  s = run([{ type: 'reset', gen: next(), rate: null }], s); // close
  s = run([{ type: 'loaded', gen: g1, rate: '48/1' }], s);
  assert(s.status === 'none' && s.rate === null, 'success after close is discarded');
}
// delayed failure after a newer reload succeeded must not wipe the valid rate
{
  const g1 = next();
  let s = run([{ type: 'reset', gen: g1, rate: null }, { type: 'loading', gen: g1 }]);
  const g2 = next();
  s = run([{ type: 'reset', gen: g2, rate: null }, { type: 'loading', gen: g2 }, { type: 'loaded', gen: g2, rate: '24/1' }], s);
  s = run([{ type: 'failed', gen: g1, error: 'late' }], s);
  assert(s.status === 'known' && s.rate === '24/1', 'out-of-order failure does not wipe newer rate');
}
// failed getter -> disabled grid, retry allowed, retry success recovers
{
  const g = next();
  let s = run([{ type: 'reset', gen: g, rate: null }, { type: 'loading', gen: g }, { type: 'failed', gen: g, error: 'boom' }]);
  assert(s.status === 'failed' && s.error === 'boom' && s.rate === null, 'failure keeps no rate');
  assert(gridForRate(s.rate) === null, 'failed getter leaves frame grid unknown');
  assert(canRetry(s), 'retry offered after failure');
  const r = next();
  s = run([{ type: 'loading', gen: r }], s);
  assert(!canRetry(s), 'no retry while loading');
  s = run([{ type: 'failed', gen: g, error: 'older' }, { type: 'loaded', gen: r, rate: '30000/1001' }], s);
  assert(s.status === 'known' && s.rate === '30000/1001', 'retry success after older failure');
}
// duplicate/late success cannot flip a known state or a failed one
{
  const g = next();
  let s = run([{ type: 'reset', gen: g, rate: null }, { type: 'loading', gen: g }, { type: 'loaded', gen: g, rate: '24/1' }]);
  s = run([{ type: 'loaded', gen: g, rate: '48/1' }, { type: 'failed', gen: g, error: 'dup' }], s);
  assert(s.rate === '24/1' && s.status === 'known', 'duplicate responses are ignored');
}
// new project keeps its real rate with no getter
{
  const s = run([{ type: 'reset', gen: next(), rate: '48/1' }]);
  assert(s.status === 'known' && s.rate === '48/1', 'new project rate known immediately');
}
// actual 48 fps despite 24 fps-aligned clips: 48/1 frame = 14112000000/48/... flicks
{
  const g48 = gridForRate('48/1');
  const g24 = gridForRate('24/1');
  if (g48 === null || g24 === null) throw new Error('FAILED: 24/48 fps grids must be known');
  assert(g24 === g48 * 2n, '48 fps grid is half the 24 fps grid');
  const r = frameRangeToFlicks('1', '3', g48, Number(g48 * 10n));
  assert(r.ok && r.range.start === Number(g48) && r.range.end === Number(g48 * 3n), 'frames 1-3 map on the 48 fps grid');
}
// 30000/1001 exact, never float
{
  const g = gridForRate('30000/1001');
  assert(g === 23543520n, '30000/1001 frame is 23543520 flicks');
  assert(gridForRate('29.97') === null && gridForRate('bogus') === null && gridForRate(null) === null, 'unsupported rates stay unknown');
}
// reopen/reload: same rate string re-applied on a new generation
{
  let s = run([{ type: 'reset', gen: next(), rate: null }, { type: 'loading', gen: gen }, { type: 'loaded', gen, rate: '48/1' }]);
  s = run([{ type: 'reset', gen: next(), rate: null }], s);
  assert(s.status === 'none', 'reopen clears before the new read');
  s = run([{ type: 'loading', gen }, { type: 'loaded', gen, rate: '48/1' }], s);
  assert(s.rate === '48/1', 'reload restores exact rate');
}
// user-visible reasons: retryable error text, whole clip pin unaffected
{
  assert(frameGridNotice('known', null) === null, 'no notice when known');
  assert(/boom/.test(frameGridNotice('failed', 'boom') ?? '') && /retry/.test(frameGridNotice('failed', 'boom') ?? ''), 'failed notice shows error and retry');
  assert(/Reading/.test(frameGridNotice('loading', null) ?? ''), 'loading notice');
  assert(/not available/.test(frameGridNotice('none', null) ?? ''), 'none notice');
}
// retryRate: null when not failed
{
  assert(retryRate(initialRate) === null, 'retryRate returns null for initial (none) state');
  const s1 = run([{ type: 'reset', gen: next(), rate: null }, { type: 'loading', gen: gen }, { type: 'loaded', gen, rate: '24/1' }]);
  assert(retryRate(s1) === null, 'retryRate returns null for known state');
  const s2 = run([{ type: 'reset', gen: next(), rate: null }, { type: 'loading', gen: gen }]);
  assert(retryRate(s2) === null, 'retryRate returns null for loading state');
}
// retryRate: returns loading event with bumped gen when failed
{
  const g = next();
  const s = run([{ type: 'reset', gen: g, rate: null }, { type: 'loading', gen: g }, { type: 'failed', gen: g, error: 'boom' }]);
  const ev = retryRate(s);
  assert(ev !== null && ev.type === 'loading' && ev.gen === g + 1, 'retryRate returns loading event with gen+1');
}
// retryRate: full flow — dispatch returned event, reducer transitions to loading, retry succeeds
{
  const g = next();
  let s = run([{ type: 'reset', gen: g, rate: null }, { type: 'loading', gen: g }, { type: 'failed', gen: g, error: 'boom' }]);
  const ev = retryRate(s);
  if (ev === null) throw new Error('FAILED: retryRate must return event for failed state');
  s = rateReducer(s, ev);
  assert(s.status === 'loading' && s.gen === g + 1, 'retryRate event transitions to loading with bumped gen');
  s = rateReducer(s, { type: 'loaded', gen: g + 1, rate: '30/1' });
  assert(s.status === 'known' && s.rate === '30/1', 'retry succeeds after retryRate-driven transition');
}
console.log('rateState.test.ts: ok');
