// Project state store: single mutable-state path from the UI into the real
// generated commands (or the separated browser demo). Refreshes actual state
// after successful commands and surfaces ApiError / stale revisions visibly.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { EditRequest, FrameRate, ProjectState } from '../bindings';
import { nativeApi } from '../api/native';
import { CommandError } from '../api/adapter';
import { demoApi } from '../api/demo';
import { isTauriEnvironment } from '../env';
import { canRetry, initialRate, rateReducer } from './rateState';
import type { RateStatus } from './rateState';
import { decideInit, decideOpenOrCreate, decideResync, initialSession, sessionReducer, shouldAttemptAutoOpen } from './jobSession';
import { recordRecentProject, removeRecentProject, shouldRemoveRecentOnOpenFailure } from './recentProjects';
import { attemptNativeProjectOpen } from './attemptNativeProjectOpen';
import { enterOperation, leaveOperation } from './operationGate';
import type { OperationGate } from './operationGate';
import { getAutoReopenPreference } from '../components/settingsModel';
import { saveSuccessNoticeText } from './noticeText';
import { createNoticeController } from './noticeController';

type Adapter = typeof nativeApi | typeof demoApi;

// --- Last-opened project persistence (workspace continuity) ---
// Remember the last project path so the app can auto-reopen it on next launch.
// Separate from recentProjects: this is a single value, not a list.
const LAST_PROJECT_KEY = 'aerodirector:lastOpenedProject';

function getLastOpenedProject(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_PROJECT_KEY) : null;
  } catch {
    return null;
  }
}

// Inline path validation (same rules as recentProjects.isValidPath, but
// local to avoid adding an export to a module touched by other PRs).
function isRestorablePath(path: string): boolean {
  if (path === '' || path === 'demo://browser-only') return false;
  if (/^[A-Za-z]:[\\/]/.test(path)) return true;
  if (path.startsWith('/')) return true;
  return /^\\\\[^\\/]+[\\/]/.test(path);
}

function recordLastOpenedProject(path: string): void {
  if (!isRestorablePath(path)) return;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LAST_PROJECT_KEY, path);
  } catch {
    // Storage full or blocked — silently degrade.
  }
}

export interface ProjectFailure {
  code: string;
  message: string;
}

interface ProjectContextValue {
  mode: 'native' | 'demo';
  state: ProjectState | null;
  // Identity of the open project session (null when none); see jobSession.ts.
  sessionId: number | null;
  // Authoritative sequence rate of the open project: the rate it was created
  // with, or the host's project_settings read after open/adopt. Null while
  // unknown (loading, failed, demo, no project); never inferred from clips.
  sequenceRate: FrameRate | null;
  sequenceRateStatus: RateStatus;
  sequenceRateError: string | null;
  retrySequenceRate: () => void;
  // True while any project command is in flight, overlapping ones included: it
  // is cleared only when the last of them settles, never by an earlier one.
  busy: boolean;
  failure: ProjectFailure | null;
  notice: string | null;
  dismissFailure: () => void;
  newProject: (frameRate: FrameRate, width: number, height: number) => Promise<boolean>;
  openProject: () => Promise<boolean>;
  openProjectByPath: (path: string) => Promise<boolean>;
  save: () => Promise<boolean>;
  saveAs: () => Promise<boolean>;
  closeProject: () => Promise<boolean>;
  refresh: () => Promise<boolean>;
  edit: (requests: EditRequest | EditRequest[]) => Promise<boolean>;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

function fileName(path: string | null): string {
  if (!path) return 'untitled.json';
  const base = path.split(/[\\/]/).pop() ?? 'untitled.json';
  return base || 'untitled.json';
}

export function ProjectProvider({ children }: { children: ReactNode }) {
  const isNative = useMemo(() => isTauriEnvironment(), []);
  const api: Adapter = isNative ? nativeApi : demoApi;
  const [state, setState] = useState<ProjectState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ProjectFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [session, dispatchSession] = useReducer(sessionReducer, initialSession);
  const [rate, dispatchRate] = useReducer(rateReducer, initialRate);
  // Synchronous generation: taken before every lifecycle change or settings
  // read, so a response (the getter has no identity) is applied only if it is
  // still the newest; see rateState.ts.
  const rateGen = useRef(0);
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const stateRef = useRef<ProjectState | null>(null);
  stateRef.current = state;
  const sessionRef = useRef<number | null>(null);
  sessionRef.current = session.current;
  // Bumped when a new/open/close starts, so a slower startup read cannot
  // overwrite the newer lifecycle outcome.
  const lifecycleEpoch = useRef(0);
  // Synchronous count of the run() scopes in flight, so `busy` survives an
  // overlap: only the first entry raises it and only the last leave clears it.
  const operations = useRef<OperationGate>({ active: 0 });

  // Owns notice lifetime: transient success notices auto-dismiss, cancellation
  // notices persist (see noticeController.ts). A newer notice cancels any
  // pending dismiss so a stale timeout cannot blank it.
  const notices = useMemo(() => createNoticeController(setNotice), []);

  // Clean up any pending notice timer on unmount.
  useEffect(() => {
    return () => notices.clear();
  }, [notices]);


  // Forget the rate (or set a created project's real one) for a new lifecycle.
  const resetRate = useCallback((known: FrameRate | null) => {
    dispatchRate({ type: 'reset', gen: ++rateGen.current, rate: known });
  }, []);

  // Read the opened/adopted project's rate. Native only; demo has no host.
  const loadRate = useCallback(async () => {
    if (!isNative) return;
    const gen = ++rateGen.current;
    dispatchRate({ type: 'loading', gen });
    try {
      const settings = await nativeApi.projectSettings();
      dispatchRate({ type: 'loaded', gen, rate: settings.sequence_rate });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dispatchRate({ type: 'failed', gen, error: message });
    }
  }, [isNative]);

  const retrySequenceRate = useCallback(() => {
    if (canRetry(rateRef.current) && sessionRef.current !== null) void loadRate();
  }, [loadRate]);

  // Auto-open the last project on app launch (workspace continuity).
  // Called by the adopt effect only after adoption conclusively finds no open
  // project — no separate getState() call, so no race with adoption.
  const autoOpenAttempted = useRef(false);
  const tryAutoOpenRef = useRef<(startEpoch: number) => void>(() => {});

  // Adopt a project the host already has open (e.g. webview reload) as a real
  // session. Native only: the browser demo always has a stand-in state.
  // If adopt conclusively finds no project (rejection), trigger auto-open.
  // If getState() resolved (host has a project), do NOT auto-open — even if
  // decideInit rejected adoption (StrictMode duplicate or epoch advance).
  useEffect(() => {
    if (!isNative) return;
    const startEpoch = lifecycleEpoch.current;
    void nativeApi.getState().then(
      (loaded) => {
        if (decideInit(startEpoch, lifecycleEpoch.current, sessionRef.current, true) === 'begin') {
          sessionRef.current = -1; // blocks a duplicate (StrictMode) response until re-render
          setState(loaded);
          resetRate(null);
          void loadRate();
          dispatchSession({ type: 'begin' });
        }
        // If decideInit returned 'none': session already claimed (StrictMode) or
        // epoch advanced. Host has a project — shouldAttemptAutoOpen(true) returns
        // false, so do NOT auto-open over it.
      },
      (error) => {
        // Only auto-open for explicit 'no_project' error. Other failures (IPC,
        // transient errors) must NOT trigger auto-open — a project may already
        // be open, or the failure may be transient.
        const code = error instanceof CommandError ? error.code : null;
        if (shouldAttemptAutoOpen(code)) {
          tryAutoOpenRef.current(startEpoch);
        }
      },
    );
  }, [isNative, resetRate, loadRate]);

  const fail = useCallback(
    async (error: unknown) => {
      if (error instanceof CommandError) {
        setFailure({ code: error.code, message: error.message });
        // Commands mutate the session before autosave, so even a failed call
        // may have advanced the revision (e.g. io after apply). Always
        // resynchronise with the authoritative host state; the failure stays
        // visible and the next edit forwards the refreshed revision.
        try {
          const loaded = await api.getState();
          setState(loaded);
          if (decideResync(sessionRef.current, true) === 'begin') {
            resetRate(null);
            void loadRate();
            dispatchSession({ type: 'begin' });
          }
        } catch {
          setState(null);
          resetRate(null);
          if (decideResync(sessionRef.current, false) === 'end') dispatchSession({ type: 'end' });
        }
      } else {
        setFailure({ code: 'internal', message: String(error) });
      }
    },
    [api, resetRate, loadRate],
  );

  const run = useCallback(
    async (action: () => Promise<void>): Promise<boolean> => {
      if (enterOperation(operations.current)) setBusy(true);
      notices.clear();
      try {
        await action();
        return true;
      } catch (error) {
        await fail(error);
        return false;
      } finally {
        if (leaveOperation(operations.current)) setBusy(false);
      }
    },
    [fail, notices],
  );

  const newProject = useCallback(
    (frameRate: FrameRate, width: number, height: number) =>
      run(async () => {
        lifecycleEpoch.current += 1;
        const created = await api.newProject(frameRate, width, height);
        setState(created);
        resetRate(frameRate);
        if (decideOpenOrCreate(true) === 'begin') dispatchSession({ type: 'begin' });
        setFailure(null);
      }),
    [api, run, resetRate],
  );

  const openProject = useCallback(
    () =>
      run(async () => {
        let opened: ProjectState | null;
        if (api.mode === 'native') {
          const path = await nativeApi.pickOpenPath();
          if (path === null) {
            notices.cancelled('open');
            return;
          }
          lifecycleEpoch.current += 1;
          await attemptNativeProjectOpen(path, nativeApi.openProject);
          recordLastOpenedProject(path);
          opened = await api.getState();
        } else {
          lifecycleEpoch.current += 1;
          opened = await api.openProject();
        }
        // A cancelled open returns no project: keep the current state and session.
        if (decideOpenOrCreate(opened !== null) === 'none') {
          notices.cancelled('open');
          return;
        }
        setState(opened);
        resetRate(null);
        void loadRate();
        dispatchSession({ type: 'begin' });
        setFailure(null);
      }),
    [api, run, resetRate, loadRate, notices],
  );

  // Open a specific path directly (no file dialog). Used by Home recent-projects
  // rows. Failures propagate to run() so the caller sees false (no navigation);
  // the recent entry is removed only when the failure confirms it is stale.
  const openProjectByPath = useCallback(
    (path: string) =>
      run(async () => {
        if (api.mode !== 'native') {
          // Throw (not setFailure+return): a normal return would make run()
          // report success and Home would navigate to Studio despite failure.
          throw new CommandError('demo_unsupported', 'Recent projects require the native host.');
        }
        lifecycleEpoch.current += 1;
        try {
          const opened = await nativeApi.openProject(path);
          recordRecentProject(path);
          recordLastOpenedProject(path);
          setState(opened);
          resetRate(null);
          void loadRate();
          dispatchSession({ type: 'begin' });
          setFailure(null);
        } catch (error) {
          // Keep the entry unless the error confirms the project is gone; the
          // native "io" code conflates NotFound with transient failures, so a
          // plain reopen error must not drop the row (see recentProjects.ts).
          if (shouldRemoveRecentOnOpenFailure(error, path)) removeRecentProject(path);
          throw error;
        }
      }),
    [api, run, resetRate, loadRate],
  );

  // Wire up auto-open helper now that openProjectByPath is defined
  tryAutoOpenRef.current = (startEpoch: number) => {
    if (autoOpenAttempted.current) return;
    autoOpenAttempted.current = true;
    if (startEpoch !== lifecycleEpoch.current) return;
    // Check the auto-reopen preference before opening the last project.
    // Defaults to true when no preference is stored (preserves existing behavior).
    if (!getAutoReopenPreference()) return;
    const lastPath = getLastOpenedProject();
    if (lastPath) void openProjectByPath(lastPath);
  };

  const saveAs = useCallback(
    () =>
      run(async () => {
        if (api.mode === 'native') {
          const path = await nativeApi.pickSavePath(fileName(stateRef.current?.project_path ?? null));
          if (path === null) {
            notices.cancelled('saveAs');
            return;
          }
          await nativeApi.saveAs(path);
          recordRecentProject(path);
          recordLastOpenedProject(path);
        } else {
          await api.saveAs(fileName(stateRef.current?.project_path ?? null));
        }
        setState(await api.getState());
        notices.show(saveSuccessNoticeText('saveAs'));
      }),
    [api, run, notices],
  );

  const save = useCallback(
    () =>
      run(async () => {
        try {
          await api.save();
        } catch (error) {
          if (error instanceof CommandError && error.code === 'path_required') {
            await saveAs();
            return;
          }
          throw error;
        }
        setState(await api.getState());
        notices.show(saveSuccessNoticeText('save'));
      }),
    [api, run, saveAs, notices],
  );

  const closeProject = useCallback(
    () =>
      run(async () => {
        lifecycleEpoch.current += 1;
        await api.closeProject();
        setState(null);
        resetRate(null);
        dispatchSession({ type: 'end' });
      }),
    [api, run, resetRate],
  );

  const refresh = useCallback(
    () =>
      run(async () => {
        setState(await api.getState());
      }),
    [api, run],
  );

  const expectedRevision = (): string => {
    const current = stateRef.current;
    if (current === null) throw new CommandError('no_project', 'no project is open');
    return current.revision.revision;
  };

  const edit = useCallback(
    (requests: EditRequest | EditRequest[]) =>
      run(async () => {
        const list = Array.isArray(requests) ? requests : [requests];
        const revision = expectedRevision();
        if (list.length === 0) return;
        if (list.length === 1) await api.applyEdit(revision, list[0]);
        else await api.applyBatch(revision, list);
        setState(await api.getState());
      }),
    [api, run],
  );

  const undo = useCallback(
    () =>
      run(async () => {
        await api.undo(expectedRevision());
        setState(await api.getState());
      }),
    [api, run],
  );

  const redo = useCallback(
    () =>
      run(async () => {
        await api.redo(expectedRevision());
        setState(await api.getState());
      }),
    [api, run],
  );

  // An AI client edited the open project through the local MCP server: show it.
  useEffect(() => {
    if (api.mode !== 'native') return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen('project-changed', () => {
      if (stateRef.current === null) return;
      void api
        .getState()
        .then((next) => {
          if (!disposed) setState(next);
        })
        .catch(() => {});
    }).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [api]);

  const value = useMemo<ProjectContextValue>(
    () => ({
      mode: api.mode,
      state,
      sessionId: session.current,
      sequenceRate: rate.rate,
      sequenceRateStatus: rate.status,
      sequenceRateError: rate.error,
      retrySequenceRate,
      busy,
      failure,
      notice,
      dismissFailure: () => setFailure(null),
      newProject,
      openProject,
      openProjectByPath,
      save,
      saveAs,
      closeProject,
      refresh,
      edit,
      undo,
      redo,
    }),
    [api.mode, state, session.current, rate, retrySequenceRate, busy, failure, notice, newProject, openProject, openProjectByPath, save, saveAs, closeProject, refresh, edit, undo, redo],
  );

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (ctx === null) throw new Error('useProject must be used inside ProjectProvider');
  return ctx;
}
