// Pure job-status reconciliation used by the job store and the preview/export
// panes. Framework-free so it can be unit tested with `node --test` without a
// React runtime. The backend frame numbers and states are authoritative: this
// module only decides how to merge snapshots/events that arrive out of order.
import type { JobState, JobStatus } from '../bindings';

const TERMINAL: JobState[] = ['Done', 'Failed', 'Cancelled'];

// A job that has reached a terminal state never changes again. Cancellation
// must stay Cancelled, completion must stay Done, and neither may regress to
// Queued/Running when a late event or a racing jobStatus poll arrives.
export function isTerminal(state: JobState): boolean {
  return TERMINAL.includes(state);
}

// Monotonic progress rank for a non-terminal job. Higher frames_done wins; we
// only fall back to percent when frame counts are absent, so an empty frame
// field never masks real progress. Backend frame numbers are authoritative.
function progressRank(job: JobStatus): number {
  if (job.frames_done !== null) return job.frames_done;
  return job.percent ?? 0;
}

// Merge a freshly observed status (event payload or jobStatus poll) into the
// currently held status for the same id. Rules:
//  - No previous value: accept the observation.
//  - Previous terminal: ignore the observation (terminal states are immutable,
//    including a queued/running snapshot that races behind a cancel).
//  - Observation terminal: accept it (it finalises the job).
//  - Both non-terminal: accept only if it does not move progress backwards, so
//    a reordered late event cannot make the bar rewind.
export function mergeJobStatus(prev: JobStatus | undefined, next: JobStatus): JobStatus {
  if (prev === undefined) return next;
  if (prev.id !== next.id) return prev;
  if (isTerminal(prev.state)) return prev;
  if (isTerminal(next.state)) return next;
  if (progressRank(next) < progressRank(prev)) return prev;
  return next;
}

// A rendered/exported preview only belongs to the view if it was produced for
// the revision the view is showing right now. A completion whose revision does
// not match (or is missing) is stale and must never be adopted.
export function isFreshCompletion(completionRevision: string | null | undefined, activeRevision: string): boolean {
  return completionRevision !== null && completionRevision !== undefined && completionRevision === activeRevision;
}

// Aggregate counts of jobs grouped by state. Enables a user-visible progress
// summary (e.g. "2 running, 3 completed, 1 failed") when multiple jobs are in
// flight. Queued and running are separated because queued jobs have not yet
// started consuming resources.
export interface JobSummary {
  queued: number;
  running: number;
  done: number;
  failed: number;
  cancelled: number;
  total: number;
}

export function summarizeJobs(jobs: Record<number, JobStatus>): JobSummary {
  const summary: JobSummary = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0, total: 0 };
  for (const job of Object.values(jobs)) {
    summary.total++;
    switch (job.state) {
      case 'Queued':
        summary.queued++;
        break;
      case 'Running':
        summary.running++;
        break;
      case 'Done':
        summary.done++;
        break;
      case 'Failed':
        summary.failed++;
        break;
      case 'Cancelled':
        summary.cancelled++;
        break;
    }
  }
  return summary;
}
