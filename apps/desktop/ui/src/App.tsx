import { useCallback, useEffect, useRef, useState } from 'react';
import type { Screen } from './screens/types';
import { Home } from './screens/Home';
import { Import } from './screens/Import';
import { Studio } from './screens/Studio';
import { OneTap } from './screens/OneTap';
import { QuickAdjust } from './screens/QuickAdjust';
import { Button } from './components/Button';
import { ErrorBanner } from './components/ErrorBanner';
import { AboutDialog } from './components/AboutDialog';
import { KeyboardShortcutsDialog } from './components/KeyboardShortcutsDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { NewProjectModal } from './project/NewProjectModal';
import { ProjectStatusDot } from './components/ProjectStatusDot';
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog';
import { decideUnsavedChanges, shouldBlockNativeClose } from './project/unsavedChangesGuard';
import type { LifecycleAction } from './project/unsavedChangesGuard';
import { ProjectProvider, useProject } from './project/store';
import { JobProvider, useJobs } from './project/jobStore';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { resolveSaveShortcutAction } from './saveShortcut';
import { computeWindowTitle } from './windowTitle';
import { isTauriEnvironment } from './env';

export type { Screen };

function Shell() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [showNewProject, setShowNewProject] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [pendingAction, setPendingAction] = useState<LifecycleAction | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const { mode, state, busy, failure, notice, dismissFailure, newProject, openProject, openProjectByPath, save, saveAs, closeProject, undo, redo } =
    useProject();
  const { generationBusy } = useJobs();
  const pendingRef = useRef<LifecycleAction | null>(null);
  pendingRef.current = pendingAction;
  const nativeCloseRef = useRef(false);
  // Recent-project path awaiting the unsaved-changes decision; null means the
  // pending 'open' is the file-picker flow.
  const pendingOpenPathRef = useRef<string | null>(null);

  // Prompt the user before closing the browser tab or native window while the
  // open project has unsaved changes. The Tauri WebView2 forwards the native
  // close as a beforeunload event, so this single listener covers both.
  useEffect(() => {
    if (!state?.dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [state?.dirty]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (busy || state === null) return;
      const action = resolveSaveShortcutAction(e);
      if (action === 'save') {
        e.preventDefault();
        void save();
      } else if (action === 'saveAs') {
        e.preventDefault();
        void saveAs();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [busy, state, save, saveAs]);

  const projectName = state?.project_path ? state.project_path.split(/[\\/]/).pop() ?? null : null;

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    const title = computeWindowTitle(projectName ?? null, state?.dirty ?? false);
    getCurrentWindow().setTitle(title).catch(() => {
      // Title update is best-effort; never block the UI on a window-manager failure.
    });
  }, [projectName, state?.dirty]);

  const status = state
    ? `${projectName ?? 'project'} · ${state.dirty ? 'unsaved changes' : 'saved'} · rev ${state.revision.revision}` +
      ` · undo:${state.revision.can_undo ? 'yes' : 'no'} redo:${state.revision.can_redo ? 'yes' : 'no'}`
    : 'No project open';

  const executePending = useCallback(async (action: LifecycleAction) => {
    switch (action) {
      case 'new':
        setShowNewProject(true);
        break;
      case 'open': {
        const path = pendingOpenPathRef.current;
        pendingOpenPathRef.current = null;
        void (path === null ? openProject() : openProjectByPath(path)).then((ok) => {
          if (ok) setScreen('Studio');
        });
        break;
      }
      case 'close':
        void closeProject();
        break;
    }
  }, [openProject, openProjectByPath, closeProject]);

  const guardAction = useCallback(
    (action: LifecycleAction) => {
      if (decideUnsavedChanges(state?.dirty ?? false, state !== null) === 'proceed') {
        void executePending(action);
        return;
      }
      setPendingAction(action);
    },
    [state, executePending],
  );

  const handleSaveAndContinue = useCallback(async () => {
    const action = pendingRef.current;
    if (action === null) return;
    const wasNativeClose = nativeCloseRef.current;
    const ok = await save();
    if (!ok) return;
    if (pendingRef.current !== action) return;
    setPendingAction(null);
    nativeCloseRef.current = false;
    void executePending(action).then(() => {
      if (wasNativeClose && mode === 'native') {
        void getCurrentWindow().close();
      }
    });
  }, [save, executePending, mode]);

  const handleDiscard = useCallback(() => {
    const action = pendingRef.current;
    if (action === null) return;
    const wasNativeClose = nativeCloseRef.current;
    setPendingAction(null);
    nativeCloseRef.current = false;
    void executePending(action).then(() => {
      if (wasNativeClose && mode === 'native') {
        void getCurrentWindow().close();
      }
    });
  }, [executePending, mode]);

  const handleCancel = useCallback(() => {
    pendingOpenPathRef.current = null;
    setPendingAction(null);
    nativeCloseRef.current = false;
  }, []);

  useEffect(() => {
    if (mode !== 'native') return;
    let disposed = false;
    let registered: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested((event) => {
        if (!shouldBlockNativeClose(state?.dirty ?? false, state !== null)) return;
        event.preventDefault();
        if (pendingRef.current !== null) return;
        nativeCloseRef.current = true;
        setPendingAction('close');
      })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        registered = unlisten;
      })
      .catch(() => {
        // Tauri runtime unavailable — native close guard inactive
      });
    return () => {
      disposed = true;
      registered?.();
    };
  }, [state?.dirty, state !== null, mode]);

  return (
    <div className="AppShell">
      <div className="TopBar">
        <div className="TopBar-title">AeroDirector Project</div>
        <div className="TopBar-actions">
          {screen !== 'Home' && <Button onClick={() => setScreen('Home')}>Projects</Button>}
          <Button onClick={() => guardAction('new')} disabled={busy}>New</Button>
          <Button onClick={() => guardAction('open')} disabled={busy}>Open</Button>
          <Button onClick={() => void save()} disabled={busy || state === null}>Save</Button>
          <Button onClick={() => void saveAs()} disabled={busy || state === null}>Save As</Button>
          <Button onClick={() => guardAction('close')} disabled={busy || state === null}>Close</Button>
          <Button onClick={() => void undo()} disabled={busy || generationBusy || !(state?.revision.can_undo ?? false)}>Undo</Button>
          <Button onClick={() => void redo()} disabled={busy || generationBusy || !(state?.revision.can_redo ?? false)}>Redo</Button>
          <Button onClick={() => setShowSettings(true)}>Settings</Button>
          <Button onClick={() => setShowAbout(true)}>About</Button>
          <Button onClick={() => setShowShortcuts(true)}>?</Button>
        </div>
        <div className="TopBar-status">
          <span className={`ModeChip ModeChip--${mode}`}>{mode === 'native' ? 'NATIVE' : 'BROWSER DEMO'}</span>
          {busy ? 'Working…' : <><ProjectStatusDot />{status}</>}
        </div>
      </div>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} onDismiss={dismissFailure} />}
      {notice && <div className="Notice">{notice}</div>}
      <div className="Screen">
        {screen === 'Home' && <Home setScreen={setScreen} onNewProject={() => guardAction('new')} onOpenProject={() => guardAction('open')} onOpenRecent={(path) => {
          pendingOpenPathRef.current = path;
          guardAction('open');
        }} />}
        {screen === 'Import' && <Import setScreen={setScreen} />}
        {screen === 'Studio' && <Studio setScreen={setScreen} />}
        {screen === 'OneTap' && <OneTap setScreen={setScreen} />}
        {screen === 'QuickAdjust' && <QuickAdjust setScreen={setScreen} />}
      </div>
      {showNewProject && (
        <NewProjectModal
          busy={busy}
          onCancel={() => setShowNewProject(false)}
          onCreate={(frameRate, width, height) => {
            void newProject(frameRate, width, height).then((ok) => {
              if (ok) {
                setShowNewProject(false);
                setScreen('Studio');
              }
            });
          }}
        />
      )}
      {showAbout && <AboutDialog onClose={() => setShowAbout(false)} />}
      {showShortcuts && <KeyboardShortcutsDialog onClose={() => setShowShortcuts(false)} />}
      {pendingAction !== null && (
        <UnsavedChangesDialog
          projectName={projectName}
          busy={busy}
          onSave={() => void handleSaveAndContinue()}
          onDiscard={handleDiscard}
          onCancel={handleCancel}
        />
      )}
      {showSettings && <SettingsDialog onClose={() => setShowSettings(false)} />}
    </div>
  );
}

export function App() {
  return (
    <ProjectProvider>
      <JobProvider>
        <Shell />
      </JobProvider>
    </ProjectProvider>
  );
}
