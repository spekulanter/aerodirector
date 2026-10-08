// Focused checks for the One Tap screen decisions: duration validation, the
// eligibility gate, stale-session detection and how terminal jobs are read
// (including applied-but-unsaved). Self-asserting script, same convention as
// ../project/jobReducer.test.ts.
// Run: node --experimental-strip-types src/screens/oneTapModel.test.ts
import { classifyJob, eligibilityMessage, findActiveOneTapJob, nextSessionLost, parseTargetSeconds } from './oneTapModel.ts';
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
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 1 } })?.includes('not empty') === true, 'non-empty timeline explained');
assert(eligibilityMessage({ mode: 'native', project: { mediaCount: 2, clipCount: 0 } }) === null, 'eligible project allowed');

// Stale session: closing, or switching project, abandons the job for good, even
// if the same (or an unsaved null-path) project is open again afterwards.
{
  assert(!nextSessionLost(false, 'a.json', { projectPath: 'a.json' }), 'same project stays live');
  assert(nextSessionLost(false, 'a.json', null), 'closed project is lost');
  assert(nextSessionLost(false, 'a.json', { projectPath: 'b.json' }), 'switched project is lost');
  assert(nextSessionLost(true, 'a.json', { projectPath: 'a.json' }), 'lost is sticky after reopen');
  assert(nextSessionLost(true, null, { projectPath: null }), 'lost is sticky for unsaved projects');
}

// Dispositions.
assert(classifyJob(undefined, false) === 'pending', 'no status yet is pending, not success');
assert(classifyJob(job({ id: 1, state: 'Queued' }), false) === 'running', 'queued running');
assert(classifyJob(job({ id: 1, state: 'Running', percent: 40 }), false) === 'running', 'running');
assert(classifyJob(job({ id: 1, state: 'Done', completion }), false) === 'applied', 'done applied');
assert(classifyJob(job({ id: 1, state: 'Cancelled' }), false) === 'cancelled', 'cancelled has no success');
assert(
  classifyJob(job({ id: 1, state: 'Failed', error: { code: 'one_tap_no_candidates', message: 'x' } }), false) === 'failed',
  'failure stays failed',
);
// Applied but autosave failed: Failed + completion + autosave_failed.
assert(
  classifyJob(job({ id: 1, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } }), false) === 'applied_unsaved',
  'autosave failure with completion is applied-but-unsaved',
);
// autosave_failed without a completion proves nothing was applied.
assert(
  classifyJob(job({ id: 1, state: 'Failed', error: { code: 'autosave_failed', message: 'x' } }), false) === 'failed',
  'autosave_failed without completion is a plain failure',
);
// A stale session wins over every state, including a late Done.
assert(classifyJob(job({ id: 1, state: 'Done', completion }), true) === 'stale', 'late done for lost session is stale');
assert(classifyJob(undefined, true) === 'stale', 'lost session with no status is stale');

// Early events + completion race, through the real merge rules: terminal events
// that land before any poll stay authoritative, and a late running snapshot
// cannot undo cancellation or completion.
{
  const early = mergeJobStatus(undefined, job({ id: 7, state: 'Done', completion }));
  const lateRunning = mergeJobStatus(early, job({ id: 7, state: 'Running', percent: 50 }));
  assert(classifyJob(lateRunning, false) === 'applied', 'late running snapshot cannot undo completion');
  const cancelled = mergeJobStatus(job({ id: 8, state: 'Running' }), job({ id: 8, state: 'Cancelled' }));
  const lateDone = mergeJobStatus(cancelled, job({ id: 8, state: 'Queued' }));
  assert(classifyJob(lateDone, false) === 'cancelled', 'cancel stays cancelled');
  const unsaved = mergeJobStatus(
    job({ id: 9, state: 'Running', percent: 90 }),
    job({ id: 9, state: 'Failed', completion, error: { code: 'autosave_failed', message: 'x' } }),
  );
  assert(classifyJob(unsaved, false) === 'applied_unsaved', 'terminal autosave failure preserved by merge');
}

// Resuming: only the newest in-flight One Tap job is picked up; other kinds and
// finished jobs are ignored.
{
  const jobs: Record<number, JobStatus> = {
    1: job({ id: 1, state: 'Done', completion }),
    2: job({ id: 2, state: 'Running' }),
    3: job({ id: 3, state: 'Running', kind: 'Export' }),
    4: job({ id: 4, state: 'Queued' }),
  };
  assert(findActiveOneTapJob(jobs)?.id === 4, 'newest in-flight One Tap job resumed');
  assert(findActiveOneTapJob({ 1: jobs[1] }) === undefined, 'finished job not resumed');
}

console.log('oneTapModel: all checks passed');
