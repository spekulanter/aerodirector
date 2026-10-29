// Pure state transition for the One Tap screen's stale-session note. The
// screen shows only the generation job owned by the current project session
// (see ../project/jobSession.ts), so "the displayed job disappeared" has two
// very different causes: the job was lost inside this session (a real loss the
// user should be told about), or the session itself changed and the previous
// session's running job is simply no longer this screen's concern. Kept
// framework-free so the lifecycle can be unit tested with `node --test`.
import type { JobDisposition } from './oneTapModel';

export interface OneTapStaleState {
  session: number | null; // session the observations belong to
  hadRunning: boolean; // a running job was observed in this session
  stale: boolean; // that running job vanished inside the same session
}

export const initialOneTapStaleState: OneTapStaleState = { session: null, hadRunning: false, stale: false };

export type OneTapStaleEvent =
  | { type: 'observe'; session: number | null; disposition: JobDisposition | null }
  | { type: 'dismiss' }; // the screen superseded the note (a new submission)

// Transition rules, in order:
// - A session change starts clean tracking; the prior session's running job
//   disappearing is not a loss inside the new session. The new session's own
//   current disposition seeds `hadRunning` so its lifecycle is followed from
//   scratch.
// - Within a session, only 'running' arms the loss detection; terminal and
//   pending dispositions disarm it again, so a failed or cancelled job the
//   user dismisses never becomes a stale note.
// - Within a session, a previously armed session that now shows no job at all
//   reports stale exactly once; later identical observations settle to the
//   same state object, which React's useReducer bails out on, so the effect
//   that dispatches observations cannot render-loop.
// - 'dismiss' clears the note for a superseding submission without touching
//   the armed state of the session.
export function oneTapStaleReducer(state: OneTapStaleState, event: OneTapStaleEvent): OneTapStaleState {
  if (event.type === 'dismiss') {
    return state.stale ? { ...state, stale: false } : state;
  }
  const { session, disposition } = event;
  if (session !== state.session) {
    return { session, hadRunning: disposition === 'running', stale: false };
  }
  const hadRunning = disposition === 'running';
  const stale = state.stale || (state.hadRunning && disposition === null);
  return hadRunning === state.hadRunning && stale === state.stale ? state : { session, hadRunning, stale };
}

// Alternate pure session helper (PR #84), kept alongside the reducer above; extracted from OneTap.tsx for testability.
// This helper produces the exact transition function which OneTap.tsx consumes.
// Session switch MUST reset stale tracking so that switching to a new project
// with no job does not show a false "stale" note.

export type SessionState = {
  /** The current session identity that bounds the running job tracking */
  currentSessionId: number | null;
  /** True if a job was running in the previous disposition update */
  priorRunning: boolean;
  /** True if the job was lost while running (session switch or disposal without job) */
  staleNote: boolean;
};

/**
 * Transition function for session/stale tracking.
 * Call on sessionId change (to reset tracking) and on disposition change (to update running state).
 * @param prev - Previous session state
 * @param options - Current values: session id, and current job disposition (or null if none)
 * @returns New session state
 */
export function oneTapSessionTransition(
  prev: SessionState,
  options: { sessionId: number | null; disposition: JobDisposition | null }
): SessionState {
  const { sessionId, disposition } = options;

  // Session switch: reset all tracking. The new session is independent.
  if (sessionId !== null && sessionId !== prev.currentSessionId) {
    return {
      currentSessionId: sessionId,
      priorRunning: false,
      staleNote: false,
    };
  }

  // disposition === null means no job (Dispositions are: pending, running, applied, applied_unsaved, failed, cancelled)
  const isRunning = disposition === 'running';

  // If we've lost a running job (disposition is null but prior was running), set stale
  const newStale = disposition === null && prev.priorRunning;

  return {
    currentSessionId: sessionId,
    priorRunning: isRunning,
    staleNote: newStale || prev.staleNote, // once stale, remains stale until session reset
  };
}

/**
 * Compute staleNote directly from session state.
 * A stale note should be shown when priorRunning was true and the current disposition is null.
 */
export function isStale(state: SessionState): boolean {
  return state.staleNote;
}
