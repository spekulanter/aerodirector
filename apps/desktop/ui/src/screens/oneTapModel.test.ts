// Focused checks for the One Tap screen decisions: duration validation, the
// eligibility gate, how terminal jobs are read
// (including applied-but-unsaved). Self-asserting script, same convention as
// ../project/jobReducer.test.ts.
// Run: node --experimental-strip-types src/screens/oneTapModel.test.ts
import { classifyJob, eligibilityMessage, generationKind, parseTargetSeconds, submitBlockReason, validateSoundtrackPath, soundtrackMixToGainDb, clampSoundtrackGain } from './oneTapModel.ts';
import { mergeJobStatus } from '../project/jobReducer.ts';
import type { Completion, JobStatus } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function job(partial: Partial<JobStatus> & Pick<JobStatus, 'id' | 'state'>): JobStatus {
  return { kind: 'OneTap', percent: null, frames_done: null, total_frames: null, completion: null, error: null, ...partial };
}

const completion: Completion = { path: null, revision: 'r2', wall_time_ms: 5, imported: [], thumbnails: [], one_tap: null };

// Duration: only whole positive integers within u32 are accepted.
for (const bad of ['', ' ', '0', '-5', '1.5', '15abc', '1e3', '4294967296', 'NaN']) {
  assert(!parseTargetSeconds(bad).ok, `rejects ${JSON.stringify(bad)}`);
}
{
  const ok = parseTargetSeconds(' 45 ');
  assert(ok.ok && ok.seconds === 45, 'accepts trimmed integer');
  const max = parseTargetSeconds('4294967295');
  assert(max.ok && max.seconds === 4294967295, 'accepts u32 max');
}

// Eligibility: real project, media present, empty timeline.
assert(eligibilityMessage({ mode: 'demo', project: { mediaCount: 3, clipCount: 0 } }) !== null, 'demo mode blocked');
assert(eligibilityMessage({ mode: 'native', project: null }) !== null, 'no project blocked');
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 0, clipCount: 0 } }) !== null, 'no media blocked');
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 1 } }) === null, 'non-empty timeline is eligible for tail regeneration');
assert(eligibilityMessage({ mode: 'demo', project: { mediaCount: 2, clipCount: 1 } }) !== null, 'demo stays blocked with clips');

// Empty timeline keeps the initial One Tap; anything else regenerates the tail.
assert(generationKind(0) === 'OneTap', 'empty timeline uses initial One Tap');
assert(generationKind(1) === 'Regenerate' && generationKind(40) === 'Regenerate', 'non-empty timeline regenerates');

// Submit gate: eligibility first, then duplicate, unfinished result, conflicting job.
{
  const open = { eligibility: null, submitting: false, generationActive: false, otherJobActive: false };
  assert(submitBlockReason(open) === null, 'free to submit');
  assert(submitBlockReason({ ...open, eligibility: 'no' }) === 'no', 'eligibility message wins');
  assert(submitBlockReason({ ...open, submitting: true }) !== null, 'duplicate submit blocked');
  assert(submitBlockReason({ ...open, generationActive: true }) !== null, 'unacknowledged result blocks resubmit');
  assert(submitBlockReason({ ...open, otherJobActive: true }) !== null, 'running import/export blocks regeneration');
}
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 0 } }) === null, 'eligible project allowed');

// Dispositions.
assert(classifyJob(undefined) === 'pending', 'no status yet is pending, not success');
assert(classifyJob(job({ id: 1, state: 'Queued' })) === 'running', 'queued running');
assert(classifyJob(job({ id: 1, state: 'Running', percent: 40 })) === 'running', 'running');
assert(classifyJob(job({ id: 1, state: 'Done', completion })) === 'applied', 'done applied');
assert(classifyJob(job({ id: 1, state: 'Cancelled' })) === 'cancelled', 'cancelled has no success');
assert(
  classifyJob(job({ id: 1, state: 'Failed', error: { code: 'one_tap_no_candidates', message: 'x' } })) === 'failed',
  'failure stays failed',
);
// Applied but autosave failed: Failed + completion + autosave_failed.
assert(
  classifyJob(job({ id: 1, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } })) === 'applied_unsaved',
  'autosave failure with completion is applied-but-unsaved',
);
// autosave_failed without a completion proves nothing was applied.
assert(
  classifyJob(job({ id: 1, state: 'Failed', error: { code: 'autosave_failed', message: 'x' } })) === 'failed',
  'autosave_failed without completion is a plain failure',
);

// Early events + completion race, through the real merge rules: terminal events
// that land before any poll stay authoritative, and a late running snapshot
// cannot undo cancellation or completion.
{
  const early = mergeJobStatus(undefined, job({ id: 7, state: 'Done', completion }));
  const lateRunning = mergeJobStatus(early, job({ id: 7, state: 'Running', percent: 50 }));
  assert(classifyJob(lateRunning) === 'applied', 'late running snapshot cannot undo completion');
  const cancelled = mergeJobStatus(job({ id: 8, state: 'Running' }), job({ id: 8, state: 'Cancelled' }));
  const lateDone = mergeJobStatus(cancelled, job({ id: 8, state: 'Queued' }));
  assert(classifyJob(lateDone) === 'cancelled', 'cancel stays cancelled');
  const unsaved = mergeJobStatus(
    job({ id: 9, state: 'Running', percent: 90 }),
    job({ id: 9, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } }),
  );
  assert(classifyJob(unsaved) === 'applied_unsaved', 'terminal autosave failure preserved by merge');
}

// Soundtrack validation: null/empty means no soundtrack, extension check only.
assert(validateSoundtrackPath(null) === null, 'null path means no soundtrack');
assert(validateSoundtrackPath('') === null, 'empty path means no soundtrack');
assert(validateSoundtrackPath('  ') === null, 'whitespace path means no soundtrack');
{
  const wav = validateSoundtrackPath('/home/user/music.wav');
  assert(wav !== null && wav.ok && wav.fileName === 'music.wav', 'WAV accepted with filename');
  const mp3 = validateSoundtrackPath('C:\\Users\\user\\song.mp3');
  assert(mp3 !== null && mp3.ok && mp3.fileName === 'song.mp3', 'MP3 accepted with Windows path');
  const bad = validateSoundtrackPath('/home/user/file.flac');
  assert(bad !== null && !bad.ok && bad.message.includes('.flac'), 'unsupported extension rejected');
  const noExt = validateSoundtrackPath('/home/user/noext');
  assert(noExt !== null && !noExt.ok, 'missing extension rejected');
}

// Soundtrack mix level: maps to gain dB and clamps safely.
{
  assert(soundtrackMixToGainDb('Subtle') === -12.0, 'Subtle is -12 dB');
  assert(soundtrackMixToGainDb('Balanced') === -6.0, 'Balanced is -6 dB');
  assert(soundtrackMixToGainDb('Prominent') === 0.0, 'Prominent is 0 dB');
  assert(clampSoundtrackGain(-12.0) === -12.0, 'in-range gain unchanged');
  assert(clampSoundtrackGain(-100.0) === -60.0, 'too low clamped to -60');
  assert(clampSoundtrackGain(20.0) === 12.0, 'too high clamped to +12');
  assert(clampSoundtrackGain(NaN) === -6.0, 'NaN falls back to -6');
  assert(clampSoundtrackGain(Infinity) === -6.0, 'Infinity falls back to -6');
}

console.log('oneTapModel: all checks passed');
