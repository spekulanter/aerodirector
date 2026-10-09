// Session/stale tracking logic extracted from OneTap.tsx for testability.
// This helper produces the exact transition function which OneTap.tsx consumes.
// Session switch MUST reset stale tracking so that switching to a new project
// with no job does not show a false "stale" note.

import type { JobDisposition } from './oneTapModel';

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
