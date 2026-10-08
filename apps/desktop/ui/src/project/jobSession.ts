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

// The One Tap job the screen should show: newest job owned by the current
// session that the user has not acknowledged yet (running or finished), so a
// finished result is not lost across leaving and re-entering the screen.
export function selectOneTapJob(
  jobs: Record<number, JobStatus>,
  ownership: Ownership,
  acknowledged: ReadonlySet<number>,
  session: number | null,
): JobStatus | undefined {
  let found: JobStatus | undefined;
  for (const job of Object.values(jobs)) {
    if (job.kind !== 'OneTap' || acknowledged.has(job.id) || !isOwnedBy(ownership, job.id, session)) continue;
    if (found === undefined || job.id > found.id) found = job;
  }
  return found;
}

// A finished One Tap job whose timeline change must be pulled into the project
// state: owned by the current session and not handled before.
export function needsRefresh(
  job: JobStatus,
  ownership: Ownership,
  handled: ReadonlySet<number>,
  session: number | null,
): boolean {
  if (job.kind !== 'OneTap' || handled.has(job.id) || !isOwnedBy(ownership, job.id, session)) return false;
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
