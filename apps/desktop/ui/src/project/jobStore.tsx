import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { JobStatus } from '../bindings';
import { isTauriEnvironment } from '../env';
import { nativeApi } from '../api/native';

interface JobContextValue {
  jobs: Record<number, JobStatus>;
  reconcileJob: (id: number) => Promise<void>;
}

const JobContext = createContext<JobContextValue | null>(null);

export function JobProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Record<number, JobStatus>>({});

  const reconcileJob = useCallback(async (id: number) => {
    try {
      const status = await nativeApi.jobStatus(id);
      setJobs((prev) => ({ ...prev, [id]: status }));
    } catch (e) {
      // Tolerate unknown_job
    }
  }, []);

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    
    let unlisteners: Array<() => void> = [];
    let isMounted = true;
    
    const setup = async () => {
      const handleEvent = (event: { payload: JobStatus }) => {
        if (isMounted) {
          setJobs((prev) => ({ ...prev, [event.payload.id]: event.payload }));
        }
      };
      
      const unlistenProgress = await listen<JobStatus>('job://progress', handleEvent);
      const unlistenDone = await listen<JobStatus>('job://done', handleEvent);
      const unlistenError = await listen<JobStatus>('job://error', handleEvent);
      const unlistenCancelled = await listen<JobStatus>('job://cancelled', handleEvent);
      
      if (isMounted) {
        unlisteners = [unlistenProgress, unlistenDone, unlistenError, unlistenCancelled];
      } else {
        unlistenProgress();
        unlistenDone();
        unlistenError();
        unlistenCancelled();
      }
    };
    
    setup();
    
    return () => {
      isMounted = false;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);

  return <JobContext.Provider value={{ jobs, reconcileJob }}>{children}</JobContext.Provider>;
}

export function useJobs(): JobContextValue {
  const ctx = useContext(JobContext);
  if (!ctx) throw new Error('useJobs must be used inside JobProvider');
  return ctx;
}
