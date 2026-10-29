// Behavior checks for the exact-time / id helpers used by the real-command UI
// wiring. Self-asserting script, same convention as time.test.ts.
// Run: node --experimental-strip-types src/api/exact.test.ts
import { formatId, nextId, parseId, TRACK_V1 } from './ids.ts';
import { cmpExactTime, deriveGridFlicks, exactTimeToFrame, frameFlicks, frameToExactTime, parseFrameRate, reduceRational, snapToFlicks } from './time.ts';

function assertEqual<T>(actual: T, expected: T, what: string) {
  if (actual !== expected) throw new Error(`${what}: expected ${String(expected)} but got ${String(actual)}`);
}

// ids match the Rust canonical form (aero-core tests: clp_000000000000002a).
assertEqual(formatId('clp', 42n), 'clp_000000000000002a', 'formatId 42');
assertEqual(formatId('med', 7n), 'med_0000000000000007', 'formatId med 7');
assertEqual(TRACK_V1, 'trk_0000000000000001', 'V1 track id');
assertEqual(parseId('clp_000000000000002a')?.value, 42n, 'parseId round trip');
assertEqual(parseId('clp_2a'), null, 'short hex rejected');
assertEqual(parseId('clp_000000000000002A')?.value ?? null, null, 'uppercase rejected');
assertEqual(parseId('123'), null, 'demo-style id not canonical');
assertEqual(nextId('clp', ['clp_000000000000002a', 'clp_0000000000000005', '1', 'med_0000000000000009']), 43n, 'nextId skips non-matching');
assertEqual(nextId('clp', []), 1n, 'nextId on empty starts at 1');

// frame grids are exact integers for every supported rate.
const r2997 = parseFrameRate('30000/1001');
if (r2997 === null) throw new Error('parseFrameRate 30000/1001');
assertEqual(frameFlicks(r2997), 23543520n, '29.97 frame flicks');
const r25 = parseFrameRate('25/1');
if (r25 === null) throw new Error('parseFrameRate 25/1');
assertEqual(frameFlicks(r25), 28224000n, '25 frame flicks');
assertEqual(parseFrameRate('29.97'), null, 'decimal rate rejected');
let threw = false;
try {
  frameFlicks({ num: 13n, den: 1n });
} catch {
  threw = true;
}
assertEqual(threw, true, 'non-integer grid throws');

// source times are canonical reduced rationals.
assertEqual(JSON.stringify(frameToExactTime(1n, r2997)), '{"num":"1001","den":"30000"}', 'frame 1 exact time');
assertEqual(JSON.stringify(frameToExactTime(300n, r2997)), '{"num":"1001","den":"100"}', 'frame 300 reduced');
assertEqual(JSON.stringify(frameToExactTime(0n, r2997)), '{"num":"0","den":"1"}', 'zero is 0/1');
const reducedNeg = reduceRational(-4n, -6n);
assertEqual(`${reducedNeg.num}/${reducedNeg.den}`, '2/3', 'negative/negative reduced');
assertEqual(exactTimeToFrame({ num: '1001', den: '30000' }, r2997), 1n, 'frame round trip');
for (const k of [0n, 1n, 29n, 300n, 1799n]) {
  assertEqual(exactTimeToFrame(frameToExactTime(k, r2997), r2997), k, `round trip frame ${k}`);
}
assertEqual(cmpExactTime({ num: '1', den: '3' }, { num: '2', den: '6' }), 0, 'cmp equal cross');
assertEqual(cmpExactTime({ num: '1001', den: '30000' }, { num: '2002', den: '30000' }), -1, 'cmp ordering');

assertEqual(snapToFlicks(24000000n, 23543520n), 23543520n, 'snap down');
assertEqual(snapToFlicks(36000000n, 23543520n), 47087040n, 'snap up');
assertEqual(snapToFlicks(-1n, 23543520n), 0n, 'snap negatives toward nearest');

const clip = (start: number, duration: number) => ({
  clip_id: formatId('clp', BigInt(start)),
  media_id: 'med_0000000000000001',
  sequence_start: start,
  duration,
  source_in: { num: '0', den: '1' },
  source_out: { num: '1', den: '1' },
  protected: false,
  muted: false,
  audio_gain_db: 0,
  audio_fade_in: 0,
  audio_fade_out: 0,
  transition_in_frames: 0,
  transition_kind: 'fade' as const,
});
assertEqual(deriveGridFlicks([clip(0, 23543520), clip(23543520, 47087040)]), 23543520n, 'grid from starts+durations');
assertEqual(deriveGridFlicks([]), null, 'empty timeline has no derivable grid');

console.log('exact.test.ts passed');
