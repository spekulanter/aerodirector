// Focused checks for the job reconciliation rules that guard the media job UI
// against event/poll races. Self-asserting script, same convention as
// adapter.test.ts. Run: node --experimental-strip-types src/project/jobReducer.test.ts
import { isFreshCompletion, isTerminal, mergeJobStatus, summarizeJobs } from './jobReducer.ts';
import type { JobStatus } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function status(partial: Partial<JobStatus> & Pick<JobStatus, 'id' | 'state'>): JobStatus {
  return {
    kind: 'Preview',
    percent: null,
    frames_done: null,
    total_frames: null,
    completion: null,
    error: null,
    ...partial,
  };
}

// isTerminal recognises the three final backend states.
assert(isTerminal('Done'), 'Done terminal');
assert(isTerminal('Failed'), 'Failed terminal');
assert(isTerminal('Cancelled'), 'Cancelled terminal');
assert(!isTerminal('Queued'), 'Queued not terminal');
assert(!isTerminal('Running'), 'Running not terminal');

// No prior value: the observation is adopted verbatim.
{
  const running = status({ id: 1, state: 'Running', percent: 10 });
  assert(mergeJobStatus(undefined, running) === running, 'first observation accepted');
}

// Terminal states are immutable: a queued/running snapshot that races in after
// a cancellation can never regress the job. Cancellation stays Cancelled.
{
  const cancelled = status({ id: 2, state: 'Cancelled' });
  const staleQueued = status({ id: 2, state: 'Queued', percent: 0 });
  assert(mergeJobStatus(cancelled, staleQueued) === cancelled, 'Cancelled never regresses to Queued');
  const staleRunning = status({ id: 2, state: 'Running', percent: 50 });
  assert(mergeJobStatus(cancelled, staleRunning) === cancelled, 'Cancelled never regresses to Running');
}
{
  const done = status({ id: 3, state: 'Done', frames_done: 100, total_frames: 100 });
  const lateRunning = status({ id: 3, state: 'Running', frames_done: 60, total_frames: 100 });
  assert(mergeJobStatus(done, lateRunning) === done, 'Done is final');
}

// A terminal observation finalises a non-terminal job.
{
  const running = status({ id: 4, state: 'Running', frames_done: 40, total_frames: 100 });
  const cancelled = status({ id: 4, state: 'Cancelled', frames_done: 40, total_frames: 100 });
  assert(mergeJobStatus(running, cancelled) === cancelled, 'running finalises to Cancelled');
}

// Reordered non-terminal events cannot rewind progress (backend frame numbers
// are authoritative; a late lower-frame event is ignored).
{
  const ahead = status({ id: 5, state: 'Running', frames_done: 70, total_frames: 100 });
  const behind = status({ id: 5, state: 'Running', frames_done: 30, total_frames: 100 });
  assert(mergeJobStatus(ahead, behind) === ahead, 'lower frames_done ignored');
  const further = status({ id: 5, state: 'Running', frames_done: 90, total_frames: 100 });
  assert(mergeJobStatus(ahead, further) === further, 'higher frames_done adopted');
}

// When frame counts are absent, percent ranks progress.
{
  const highPct = status({ id: 6, state: 'Running', percent: 80 });
  const lowPct = status({ id: 6, state: 'Running', percent: 20 });
  const higherPct = status({ id: 6, state: 'Running', percent: 90 });
  assert(mergeJobStatus(highPct, lowPct) === highPct, 'lower percent ignored');
  assert(mergeJobStatus(highPct, higherPct) === higherPct, 'higher percent adopted');
}

// A mismatched id is never merged (defensive against store keying bugs).
{
  const a = status({ id: 7, state: 'Running' });
  const b = status({ id: 8, state: 'Running' });
  assert(mergeJobStatus(a, b) === a, 'different ids not merged');
}

// Stale preview suppression: only a completion produced for the active revision
// is adopted; a missing or different revision is rejected.
assert(isFreshCompletion('rev-9', 'rev-9'), 'matching revision is fresh');
assert(!isFreshCompletion('rev-8', 'rev-9'), 'older revision suppressed');
assert(!isFreshCompletion(null, 'rev-9'), 'null revision suppressed');
assert(!isFreshCompletion(undefined, 'rev-9'), 'undefined revision suppressed');

// Race scenario: the job://done event lands before importMedia returns its id,
// then a lagging jobStatus poll arrives after reconciliation.
{
  const done = status({ id: 42, kind: 'Import', state: 'Done', frames_done: 100, total_frames: 100 });
  const laggingQueued = status({ id: 42, kind: 'Import', state: 'Queued', percent: 0 });
  const first = mergeJobStatus(undefined, done);
  const second = mergeJobStatus(first, laggingQueued);
  assert(second === done, 'event-then-stale-poll keeps Done');
}

// summarizeJobs: empty record yields all zeroes.
{
  const empty = summarizeJobs({});
  assert(empty.total === 0, 'empty total');
  assert(empty.queued === 0, 'empty queued');
  assert(empty.running === 0, 'empty running');
  assert(empty.done === 0, 'empty done');
  assert(empty.failed === 0, 'empty failed');
  assert(empty.cancelled === 0, 'empty cancelled');
}

// summarizeJobs: counts each state correctly across a mixed bag of jobs.
{
  const jobs: Record<number, JobStatus> = {
    1: status({ id: 1, state: 'Queued' }),
    2: status({ id: 2, state: 'Running', frames_done: 50, total_frames: 100 }),
    3: status({ id: 3, state: 'Running', frames_done: 10, total_frames: 200 }),
    4: status({ id: 4, state: 'Done', frames_done: 100, total_frames: 100 }),
    5: status({ id: 5, state: 'Done', frames_done: 200, total_frames: 200 }),
    6: status({ id: 6, state: 'Done', frames_done: 50, total_frames: 50 }),
    7: status({ id: 7, state: 'Failed' }),
    8: status({ id: 8, state: 'Cancelled' }),
  };
  const s = summarizeJobs(jobs);
  assert(s.total === 8, 'mixed total');
  assert(s.queued === 1, 'mixed queued');
  assert(s.running === 2, 'mixed running');
  assert(s.done === 3, 'mixed done');
  assert(s.failed === 1, 'mixed failed');
  assert(s.cancelled === 1, 'mixed cancelled');
}

// summarizeJobs: all terminal states, none active.
{
  const jobs: Record<number, JobStatus> = {
    10: status({ id: 10, state: 'Done' }),
    11: status({ id: 11, state: 'Failed' }),
    12: status({ id: 12, state: 'Cancelled' }),
  };
  const s = summarizeJobs(jobs);
  assert(s.total === 3, 'terminal total');
  assert(s.queued === 0 && s.running === 0, 'no active jobs');
  assert(s.done === 1 && s.failed === 1 && s.cancelled === 1, 'terminal breakdown');
}

console.log('jobReducer.test.ts passed');
