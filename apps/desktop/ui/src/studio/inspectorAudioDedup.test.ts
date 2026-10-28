import { prepareGain, prepareFade, dedupCommit, setAudioGainRequest, GAIN_MIN, GAIN_MAX, FLICKS_PER_SEC } from './inspectorAudioDedup.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

// --- prepareGain ---
assert(prepareGain(0) === 0, 'prepareGain(0) === 0');
assert(prepareGain(-60) === -60, 'prepareGain(-60) === -60');
assert(prepareGain(12) === 12, 'prepareGain(12) === 12');
assert(prepareGain(-61) === -60, 'prepareGain clamps below -60');
assert(prepareGain(13) === 12, 'prepareGain clamps above +12');
assert(prepareGain(3.456) === 3.5, 'prepareGain rounds to 1 decimal');
assert(prepareGain(NaN) === 0, 'prepareGain(NaN) === 0');
assert(prepareGain(Infinity) === 0, 'prepareGain(Infinity) === 0');
assert(prepareGain(-0.0) === 0, 'prepareGain(-0) === 0');

// --- prepareFade ---
assert(prepareFade(0, 5) === 0, 'prepareFade(0) === 0');
assert(prepareFade(2.5, 5) === 2.5, 'prepareFade mid-range unchanged');
assert(prepareFade(10, 5) === 5, 'prepareFade caps at half-duration');
assert(prepareFade(-1, 5) === 0, 'prepareFade clamps negatives to 0');
assert(prepareFade(NaN, 5) === 0, 'prepareFade(NaN) === 0');

// --- dedupCommit ---
assert(dedupCommit(3.0, 3.0) === null, 'dedupCommit same value returns null');
assert(dedupCommit(3.0, 0.0) === 3.0, 'dedupCommit different value returns value');
assert(dedupCommit(-6.0, -6.0 + 1e-12) === null, 'dedupCommit within epsilon returns null');

// --- setAudioGainRequest ---
const req = setAudioGainRequest('clip_abc', -6.0);
assert(req.type === 'set_audio_gain', 'request type is set_audio_gain');
if (req.type === 'set_audio_gain') {
  assert(req.clip_id === 'clip_abc', 'request carries clip_id');
  assert(req.gain_db === -6.0, 'request carries gain_db');
}

// --- dedupCommit simulates slider commit then blur ---
let lastCommitted = 0;
const v1 = dedupCommit(3.0, lastCommitted);
assert(v1 === 3.0, 'first commit sends 3.0');
lastCommitted = v1!;
const v2 = dedupCommit(3.0, lastCommitted);
assert(v2 === null, 'duplicate commit suppressed');

// --- bounds constants ---
assert(GAIN_MIN === -60, 'GAIN_MIN is -60');
assert(GAIN_MAX === 12, 'GAIN_MAX is 12');
assert(FLICKS_PER_SEC === 705600000, 'FLICKS_PER_SEC is 705600000');

console.log('All inspectorAudioDedup tests passed.');
