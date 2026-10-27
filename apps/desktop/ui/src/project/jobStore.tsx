import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { JobStatus, OneTapStyle, RegenScope } from '../bindings';
import { isTauriEnvironment } from '../env';
import { nativeApi } from '../api/native';
import { mergeJobStatus } from './jobReducer';
import { generationInFlight, hasActiveJob, needsRefresh, recordOwner } from './jobSession';
import type { Ownership } from './jobSession';
import { useProject } from './store';

export function isClearableExport(job: { kind: string; state: string }): boolean {
  return job.kind === 'Export' && (job.state === 'Done' || job.state === 'Failed');
}

// Individual dismiss covers all terminal export states (Done, Failed, Cancelled).
// Bulk clear (isClearableExport) intentionally skips Cancelled so the user can
// still inspect what was cancelled; per-row dismiss is explicit and scoped.
export function isDismissibleExport(job: { kind: string; state: string }): boolean {
  return job.kind === 'Export' && (job.state === 'Done' || job.state === 'Failed' || job.state === 'Cancelled');
}

interface JobContextValue {
  jobs: Record<number, JobStatus>;
  // Pull the authoritative status for a job after submitting it. Events can
  // arrive before the command returns its id, so this reconciles rather than
  // assumes; an unknown_job is tolerated (the job simply is not tracked yet).
  reconcileJob: (id: number) => Promise<void>;
  // Job -> project session that submitted it (see jobSession.ts).
  ownership: Ownership;
  // Record ownership using the session captured at submission time, which may
  // differ from the current one if the project changed while the call awaited.
  trackJob: (id: number, ownerSession: number | null) => void;
  // User has seen the outcome of this job; it is no longer re-shown or resumed.
  acknowledged: ReadonlySet<number>;
  acknowledgeJob: (id: number) => void;
  // Finished One Tap jobs whose project refresh succeeded / failed.
  refreshed: ReadonlySet<number>;
  refreshFailed: ReadonlySet<number>;
  retryRefresh: (id: number) => void;
  // A generation submission is awaiting its job id in the current session.
  submitting: boolean;
  // Manual edits must wait: a generation is being submitted or is in flight.
  generationBusy: boolean;
  // Some job (import, preview, export, generation) is still queued or running.
  anyJobActive: boolean;
  // Submit the initial One Tap plan (empty timeline) or a tail/unprotected regeneration.
  // Deduplicated; resolves with a user-facing error message or null.
  submitGeneration: (
    kind: 'OneTap' | 'Regenerate',
    expectedRevision: string,
    style: OneTapStyle,
    seconds: number,
    scope?: RegenScope,
  ) => Promise<string | null>;
  // Remove completed/failed export jobs from history (Done + Failed only; Cancelled preserved).
  clearCompletedExports: () => void;
  // Remove a single terminal export job from history by id.
  dismissExport: (id: number) => void;
}

const JobContext = createContext<JobContextValue | null>(null);

export function JobProvider({ children }: { children: ReactNode }) {
  const { sessionId, refresh } = useProject();
  const [jobs, setJobs] = useState<Record<number, JobStatus>>({});
  const [ownership, setOwnership] = useState<Ownership>({});
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<number>>(new Set());
  const [refreshed, setRefreshed] = useState<ReadonlySet<number>>(new Set());
  const [refreshFailed, setRefreshFailed] = useState<ReadonlySet<number>>(new Set());
  const handled = useRef<Set<number>>(new Set());
  const sessionRef = useRef<number | null>(sessionId);
  sessionRef.current = sessionId;
  // Lives here, not in the screen, so a submission and its dedup survive
  // navigation. Holds the session that submitted it so it never blocks another.
  const submitLock = useRef(false);
  // Resolves once the raw job listeners are installed; a job is never started
  // before that, so its early events cannot be missed.
  const listenersReady = useRef<Promise<void>>(Promise.resolve());
  const [submittingSession, setSubmittingSession] = useState<number | null>(null);

  const trackJob = useCallback((id: number, ownerSession: number | null) => {
    setOwnership((prev) => recordOwner(prev, id, ownerSession));
  }, []);
  const acknowledgeJob = useCallback((id: number) => {
    setAcknowledged((prev) => new Set(prev).add(id));
  }, []);

  // Pull a finished One Tap result into the project exactly once, here rather
  // than in the screen, so it still happens if the user left the screen. Jobs
  // of a closed/switched session are never refreshed.
  const refreshJob = useCallback(
    (id: number) => {
      void refresh().then((ok) => {
        const move = (set: ReadonlySet<number>, add: boolean) => {
          const next = new Set(set);
          if (add) next.add(id);
          else next.delete(id);
          return next;
        };
        setRefreshed((prev) => move(prev, ok));
        setRefreshFailed((prev) => move(prev, !ok));
      });
    },
    [refresh],
  );
  const retryRefresh = refreshJob;

  useEffect(() => {
    for (const job of Object.values(jobs)) {
      if (needsRefresh(job, ownership, handled.current, sessionId)) {
        handled.current.add(job.id);
        refreshJob(job.id);
      }
    }
  }, [jobs, ownership, sessionId, refreshJob]);

  const applyStatus = useCallback((status: JobStatus) => {
    setJobs((prev) => {
      const merged = mergeJobStatus(prev[status.id], status);
      if (merged === prev[status.id]) return prev;
      return { ...prev, [status.id]: merged };
    });
  }, []);

  const reconcileJob = useCallback(
    async (id: number) => {
      try {
        applyStatus(await nativeApi.jobStatus(id));
      } catch {
        // unknown_job is expected when a job finished and was pruned before we
        // polled; the four raw listeners already carry any real transitions.
      }
    },
    [applyStatus],
  );

  const submitGeneration = useCallback(
    async (
      kind: 'OneTap' | 'Regenerate',
      expectedRevision: string,
      style: OneTapStyle,
      seconds: number,
      scope?: RegenScope,
    ): Promise<string | null> => {
      // Captured before the await: ownership is the submitting session even if
      // the project changes while the command is in flight (never adopted then).
      const ownerSession = sessionRef.current;
      if (submitLock.current || ownerSession === null) return null;
      submitLock.current = true;
      setSubmittingSession(ownerSession);
      try {
        try {
          await listenersReady.current;
        } catch {
          return 'Job events are unavailable, so nothing was started.';
        }
        const id =
          kind === 'Regenerate'
            ? scope === 'AllUnprotectedParts'
              ? await nativeApi.regenerateUnprotected(expectedRevision, style, seconds)
              : await nativeApi.regenerateTail(expectedRevision, style, seconds)
            : await nativeApi.oneTap(expectedRevision, style, seconds);
        trackJob(id, ownerSession);
        // Events may have arrived before the id; pull the authoritative status.
        await reconcileJob(id);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : JSON.stringify(e);
      } finally {
        submitLock.current = false;
        setSubmittingSession(null);
      }
    },
    [trackJob, reconcileJob],
  );

  const submitting = submittingSession !== null && submittingSession === sessionId;
  const generationBusy = generationInFlight(jobs, ownership, sessionId, submittingSession);
  const anyJobActive = hasActiveJob(jobs);

  const clearCompletedExports = useCallback(() => {
    setJobs((prev) => {
      const next: Record<number, JobStatus> = {};
      for (const job of Object.values(prev)) {
        if (!isClearableExport(job)) next[job.id] = job;
      }
      return next;
    });
  }, []);

  const dismissExport = useCallback((id: number) => {
    setJobs((prev) => {
      const job = prev[id];
      if (!job || !isDismissibleExport(job)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  useEffect(() => {
    if (!isTauriEnvironment()) return;

    const unlisteners: Array<() => void> = [];
    let disposed = false;

    // Install every raw listener before any job can be submitted from the UI.
    const register = async () => {
      const handlers = await Promise.all([
        listen<JobStatus>('job://progress', (e) => applyStatus(e.payload)),
        listen<JobStatus>('job://done', (e) => applyStatus(e.payload)),
        listen<JobStatus>('job://error', (e) => applyStatus(e.payload)),
        listen<JobStatus>('job://cancelled', (e) => applyStatus(e.payload)),
      ]);
      if (disposed) {
        handlers.forEach((unlisten) => unlisten());
        return;
      }
      unlisteners.push(...handlers);
    };

    listenersReady.current = register();
    listenersReady.current.catch(() => undefined);

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [applyStatus]);

  return <JobContext.Provider value={{ jobs, reconcileJob, ownership, trackJob, acknowledged, acknowledgeJob, refreshed, refreshFailed, retryRefresh, submitting, generationBusy, anyJobActive, submitGeneration, clearCompletedExports, dismissExport }}>{children}</JobContext.Provider>;
}

export function useJobs(): JobContextValue {
  const ctx = useContext(JobContext);
  if (!ctx) throw new Error('useJobs must be used inside JobProvider');
  return ctx;
}
