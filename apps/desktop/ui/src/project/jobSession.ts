// Pure project-session identity and job ownership rules. A "session" is one
// open/create..close lifetime of a project, independent of its file path, so
// two unsaved projects, or a close/reopen of the same path, are distinct. Kept
// framework-free so the lifecycle can be unit tested with `node --test`.
import type { JobStatus } from '../bindings';

export interface SessionState {
  current: number | null; // null while no project is open
  counter: number; // last id handed out; ids are never reused
}

export type SessionEvent = { type: 'begin' } | { type: 'end' };

export const initialSession: SessionState = { current: null, counter: 0 };

// Only successful open/create ('begin') and close or loss of the host session
// ('end') change identity. Edits, saves, save-as, refreshes and failed or
// cancelled open/create dispatch nothing, so they preserve it.
export function sessionReducer(state: SessionState, event: SessionEvent): SessionState {
  if (event.type === 'begin') return { current: state.counter + 1, counter: state.counter + 1 };
  return state.current === null ? state : { ...state, current: null };
}

// A pane's view state that indexes the open project (timeline playhead in
// sequence flicks, selected clip id) belongs to the session it was captured in.
// Ids repeat in every project (`clp_0000000000000001` is always the first clip)
// and flicks mean different times at different sequence rates, so a view from
// another session is meaningless rather than merely suspicious: identity alone
// decides, never whether the old value still looks valid in the new project.
// Because ids are never reused, an old view can never alias a later session.
export function timelineViewIsStale(viewSession: number | null, currentSession: number | null): boolean {
  return viewSession !== currentSession;
}

// jobId -> session that was current when the job was submitted. Recorded from
// the captured submission-time session, never from "whatever is open now".
export type Ownership = Record<number, number>;

export function recordOwner(ownership: Ownership, jobId: number, owner: number | null): Ownership {
  if (owner === null || ownership[jobId] !== undefined) return ownership;
  return { ...ownership, [jobId]: owner };
}

export function isOwnedBy(ownership: Ownership, jobId: number, session: number | null): boolean {
  return session !== null && ownership[jobId] === session;
}

// Kinds the One Tap screen owns: the initial plan and tail regeneration.
export type GenerationKind = 'OneTap' | 'Regenerate';
const GENERATION_KINDS: readonly GenerationKind[] = ['OneTap', 'Regenerate'];

export function isGenerationKind(kind: JobStatus['kind']): kind is GenerationKind {
  return (GENERATION_KINDS as readonly string[]).includes(kind);
}

// The newest job of one of `kinds` owned by the current session that the user
// has not acknowledged yet (running or finished), so a finished result is not
// lost across leaving and re-entering the screen. Other kinds and other
// sessions' jobs are never returned.
export function selectOwnedJob(
  jobs: Record<number, JobStatus>,
  ownership: Ownership,
  acknowledged: ReadonlySet<number>,
  session: number | null,
  kinds: readonly JobStatus['kind'][],
): JobStatus | undefined {
  let found: JobStatus | undefined;
  for (const job of Object.values(jobs)) {
    if (!kinds.includes(job.kind) || acknowledged.has(job.id) || !isOwnedBy(ownership, job.id, session)) continue;
    if (found === undefined || job.id > found.id) found = job;
  }
  return found;
}

export function selectOneTapJob(
  jobs: Record<number, JobStatus>,
  ownership: Ownership,
  acknowledged: ReadonlySet<number>,
  session: number | null,
): JobStatus | undefined {
  return selectOwnedJob(jobs, ownership, acknowledged, session, ['OneTap']);
}

// The job the One Tap screen shows: initial One Tap or tail regeneration,
// whichever the current session submitted last.
export function selectGenerationJob(
  jobs: Record<number, JobStatus>,
  ownership: Ownership,
  acknowledged: ReadonlySet<number>,
  session: number | null,
): JobStatus | undefined {
  return selectOwnedJob(jobs, ownership, acknowledged, session, GENERATION_KINDS);
}

// A generation still in flight in the current session: queued or running, or
// being submitted by it. Manual edits must not race it (the backend would reject
// the publish as stale), so the UI disables them meanwhile. A submission that
// belongs to another session never blocks this one.
export function generationInFlight(
  jobs: Record<number, JobStatus>,
  ownership: Ownership,
  session: number | null,
  submittingSession: number | null,
): boolean {
  if (session === null) return false;
  if (submittingSession === session) return true;
  return Object.values(jobs).some(
    (j) => isGenerationKind(j.kind) && (j.state === 'Queued' || j.state === 'Running') && isOwnedBy(ownership, j.id, session),
  );
}

// Any job at all that has not reached a terminal state. A new generation is not
// started on top of one (an import, preview or export reads or changes the same
// project), whichever session submitted it.
export function hasActiveJob(jobs: Record<number, JobStatus>): boolean {
  return Object.values(jobs).some((j) => j.state === 'Queued' || j.state === 'Running');
}

// Count of jobs that have not reached a terminal state. Complements hasActiveJob
// by providing the exact number rather than a boolean, useful for UI badges or
// indicators showing how many operations are in progress.
export function countActiveJobs(jobs: Record<number, JobStatus>): number {
  return Object.values(jobs).filter((j) => j.state === 'Queued' || j.state === 'Running').length;
}

// A finished generation job whose timeline change must be pulled into the
// project state: owned by the current session and not handled before. A
// regeneration that reports no change made no revision, so there is nothing to
// pull (and nothing is synthesized from it).
export function needsRefresh(
  job: JobStatus,
  ownership: Ownership,
  handled: ReadonlySet<number>,
  session: number | null,
): boolean {
  if (!isGenerationKind(job.kind) || handled.has(job.id) || !isOwnedBy(ownership, job.id, session)) return false;
  if (job.kind === 'Regenerate' && job.state === 'Done' && job.completion?.regeneration?.changed === false) return false;
  return job.state === 'Done' || (job.state === 'Failed' && job.completion !== null && job.error?.code === 'autosave_failed');
}

// Call-site decisions for the project store, kept pure so each lifecycle path
// can be regression tested. `loaded` means "a real project state was obtained".

// A successful new/open that produced a project starts a session. A cancelled
// open (no project returned) or a failed one never does.
export function decideOpenOrCreate(loaded: boolean): 'begin' | 'none' {
  return loaded ? 'begin' : 'none';
}

// After a failed command the host state is re-read. Identity follows reality:
// no project ends the session; a project while no session is tracked is adopted
// as a real session; otherwise the existing session is preserved.
export function decideResync(session: number | null, loaded: boolean): 'begin' | 'end' | 'none' {
  if (!loaded) return session === null ? 'none' : 'end';
  return session === null ? 'begin' : 'none';
}

// Startup read of an already-open host project. Only adopted if no lifecycle
// operation started since the read began (a newer new/open/close wins) and no
// session exists yet, so a repeated (StrictMode) or late response is a no-op.
export function decideInit(startEpoch: number, nowEpoch: number, session: number | null, loaded: boolean): 'begin' | 'none' {
  return loaded && startEpoch === nowEpoch && session === null ? 'begin' : 'none';
}

// After the adopt effect completes, should we attempt auto-open?
// Only attempt auto-open when getState() rejected with explicit 'no_project' code.
// Other errors (IPC failure, etc.) must NOT trigger auto-open — a project may
// already be open, or the failure may be transient.
export function shouldAttemptAutoOpen(errorCode: string | null): boolean {
  return errorCode === 'no_project';
}
