import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { JobStatus } from '../bindings';
import { isTauriEnvironment } from '../env';
import { nativeApi } from '../api/native';
import { mergeJobStatus } from './jobReducer';

interface JobContextValue {
  jobs: Record<number, JobStatus>;
  // Pull the authoritative status for a job after submitting it. Events can
  // arrive before the command returns its id, so this reconciles rather than
  // assumes; an unknown_job is tolerated (the job simply is not tracked yet).
  reconcileJob: (id: number) => Promise<void>;
}

const JobContext = createContext<JobContextValue | null>(null);

export function JobProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Record<number, JobStatus>>({});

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

  return <JobContext.Provider value={{ jobs, reconcileJob }}>{children}</JobContext.Provider>;
}

export function useJobs(): JobContextValue {
  const ctx = useContext(JobContext);
  if (!ctx) throw new Error('useJobs must be used inside JobProvider');
  return ctx;
}
