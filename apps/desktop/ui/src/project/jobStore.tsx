import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { JobStatus } from '../bindings';
import { isTauriEnvironment } from '../env';
import { nativeApi } from '../api/native';
import { mergeJobStatus } from './jobReducer';
import { needsRefresh, recordOwner } from './jobSession';
import type { Ownership } from './jobSession';
import { useProject } from './store';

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

    void register();

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [applyStatus]);

  return <JobContext.Provider value={{ jobs, reconcileJob, ownership, trackJob, acknowledged, acknowledgeJob, refreshed, refreshFailed, retryRefresh }}>{children}</JobContext.Provider>;
}

export function useJobs(): JobContextValue {
  const ctx = useContext(JobContext);
  if (!ctx) throw new Error('useJobs must be used inside JobProvider');
  return ctx;
}
