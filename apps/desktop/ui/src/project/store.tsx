// Project state store: single mutable-state path from the UI into the real
// generated commands (or the separated browser demo). Refreshes actual state
// after successful commands and surfaces ApiError / stale revisions visibly.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { EditRequest, FrameRate, ProjectState } from '../bindings';
import { nativeApi } from '../api/native';
import { CommandError } from '../api/adapter';
import { demoApi } from '../api/demo';
import { isTauriEnvironment } from '../env';
import { decideInit, decideOpenOrCreate, decideResync, initialSession, sessionReducer } from './jobSession';

type Adapter = typeof nativeApi | typeof demoApi;

export interface ProjectFailure {
  code: string;
  message: string;
}

interface ProjectContextValue {
  mode: 'native' | 'demo';
  state: ProjectState | null;
  // Identity of the open project session (null when none); see jobSession.ts.
  sessionId: number | null;
  // Authoritative sequence rate, known only for a project created in this
  // webview session (the host exposes no settings getter); null otherwise.
  sequenceRate: FrameRate | null;
  busy: boolean;
  failure: ProjectFailure | null;
  notice: string | null;
  dismissFailure: () => void;
  newProject: (frameRate: FrameRate, width: number, height: number) => Promise<boolean>;
  openProject: () => Promise<boolean>;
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
  const [sequenceRate, setSequenceRate] = useState<FrameRate | null>(null);
  const stateRef = useRef<ProjectState | null>(null);
  stateRef.current = state;
  const sessionRef = useRef<number | null>(null);
  sessionRef.current = session.current;
  // Bumped when a new/open/close starts, so a slower startup read cannot
  // overwrite the newer lifecycle outcome.
  const lifecycleEpoch = useRef(0);

  // Adopt a project the host already has open (e.g. webview reload) as a real
  // session. Native only: the browser demo always has a stand-in state.
  useEffect(() => {
    if (!isNative) return;
    const startEpoch = lifecycleEpoch.current;
    void nativeApi.getState().then(
      (loaded) => {
        if (decideInit(startEpoch, lifecycleEpoch.current, sessionRef.current, true) === 'begin') {
          sessionRef.current = -1; // blocks a duplicate (StrictMode) response until re-render
          setState(loaded);
          setSequenceRate(null);
          dispatchSession({ type: 'begin' });
        }
      },
      () => {
        // no_project: nothing to adopt
      },
    );
  }, [isNative]);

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
          if (decideResync(sessionRef.current, true) === 'begin') dispatchSession({ type: 'begin' });
        } catch {
          setState(null);
          setSequenceRate(null);
          if (decideResync(sessionRef.current, false) === 'end') dispatchSession({ type: 'end' });
        }
      } else {
        setFailure({ code: 'internal', message: String(error) });
      }
    },
    [api],
  );

  const run = useCallback(
    async (action: () => Promise<void>): Promise<boolean> => {
      setBusy(true);
      setNotice(null);
      try {
        await action();
        return true;
      } catch (error) {
        await fail(error);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [fail],
  );

  const newProject = useCallback(
    (frameRate: FrameRate, width: number, height: number) =>
      run(async () => {
        lifecycleEpoch.current += 1;
        const created = await api.newProject(frameRate, width, height);
        setState(created);
        setSequenceRate(frameRate);
        if (decideOpenOrCreate(true) === 'begin') dispatchSession({ type: 'begin' });
        setFailure(null);
      }),
    [api, run],
  );

  const openProject = useCallback(
    () =>
      run(async () => {
        let opened: ProjectState | null;
        if (api.mode === 'native') {
          const path = await nativeApi.pickOpenPath();
          if (path === null) {
            setNotice('Open cancelled.');
            return;
          }
          lifecycleEpoch.current += 1;
          opened = await nativeApi.openProject(path);
        } else {
          lifecycleEpoch.current += 1;
          opened = await api.openProject();
        }
        // A cancelled open returns no project: keep the current state and session.
        if (decideOpenOrCreate(opened !== null) === 'none') {
          setNotice('Open cancelled.');
          return;
        }
        setState(opened);
        setSequenceRate(null);
        dispatchSession({ type: 'begin' });
        setFailure(null);
      }),
    [api, run],
  );

  const save = useCallback(
    () =>
      run(async () => {
        await api.save();
        setState(await api.getState());
      }),
    [api, run],
  );

  const saveAs = useCallback(
    () =>
      run(async () => {
        if (api.mode === 'native') {
          const path = await nativeApi.pickSavePath(fileName(stateRef.current?.project_path ?? null));
          if (path === null) {
            setNotice('Save As cancelled.');
            return;
          }
          await nativeApi.saveAs(path);
        } else {
          await api.saveAs(fileName(stateRef.current?.project_path ?? null));
        }
        setState(await api.getState());
      }),
    [api, run],
  );

  const closeProject = useCallback(
    () =>
      run(async () => {
        lifecycleEpoch.current += 1;
        await api.closeProject();
        setState(null);
        setSequenceRate(null);
        dispatchSession({ type: 'end' });
      }),
    [api, run],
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

  const value = useMemo<ProjectContextValue>(
    () => ({
      mode: api.mode,
      state,
      sessionId: session.current,
      sequenceRate,
      busy,
      failure,
      notice,
      dismissFailure: () => setFailure(null),
      newProject,
      openProject,
      save,
      saveAs,
      closeProject,
      refresh,
      edit,
      undo,
      redo,
    }),
    [api.mode, state, session.current, sequenceRate, busy, failure, notice, newProject, openProject, save, saveAs, closeProject, refresh, edit, undo, redo],
  );

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (ctx === null) throw new Error('useProject must be used inside ProjectProvider');
  return ctx;
}
