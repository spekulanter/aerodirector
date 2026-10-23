import { useCallback, useEffect, useState } from 'react';
import type { Screen } from './screens/types';
import { Home } from './screens/Home';
import { Import } from './screens/Import';
import { Studio } from './screens/Studio';
import { OneTap } from './screens/OneTap';
import { QuickAdjust } from './screens/QuickAdjust';
import { Button } from './components/Button';
import { ErrorBanner } from './components/ErrorBanner';
import { NewProjectModal } from './project/NewProjectModal';
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog';
import { decideUnsavedChanges } from './project/unsavedChangesGuard';
import { ProjectProvider, useProject } from './project/store';
import { JobProvider, useJobs } from './project/jobStore';

export type { Screen };

function Shell() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [showNewProject, setShowNewProject] = useState(false);
  const [showCloseGuard, setShowCloseGuard] = useState(false);
  const { mode, state, busy, failure, notice, dismissFailure, newProject, openProject, save, saveAs, closeProject, undo, redo } =
    useProject();
  const { generationBusy } = useJobs();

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

  const handleCloseClick = useCallback(() => {
    if (decideUnsavedChanges(state?.dirty ?? false, state !== null) === 'proceed') {
      void closeProject();
      return;
    }
    setShowCloseGuard(true);
  }, [state, closeProject]);

  const handleGuardSave = useCallback(async () => {
    const ok = await save();
    if (!ok) return;
    setShowCloseGuard(false);
    void closeProject();
  }, [save, closeProject]);

  const handleGuardDiscard = useCallback(() => {
    setShowCloseGuard(false);
    void closeProject();
  }, [closeProject]);

  const handleGuardCancel = useCallback(() => {
    setShowCloseGuard(false);
  }, []);

  const projectName = state?.project_path ? (state.project_path.split(/[\\/]/).pop() ?? null) : null;
  const status = state
    ? `${projectName ?? 'project'} · ${state.dirty ? 'unsaved changes' : 'saved'} · rev ${state.revision.revision}` +
      ` · undo:${state.revision.can_undo ? 'yes' : 'no'} redo:${state.revision.can_redo ? 'yes' : 'no'}`
    : 'No project open';

  return (
    <div className="AppShell">
      <div className="TopBar">
        <div className="TopBar-title">AeroDirector Project</div>
        <div className="TopBar-actions">
          <Button onClick={() => setShowNewProject(true)} disabled={busy}>New</Button>
          <Button onClick={() => void openProject()} disabled={busy}>Open</Button>
          <Button onClick={() => void save()} disabled={busy || state === null}>Save</Button>
          <Button onClick={() => void saveAs()} disabled={busy || state === null}>Save As</Button>
          <Button onClick={handleCloseClick} disabled={busy || state === null}>Close</Button>
          <Button onClick={() => void undo()} disabled={busy || generationBusy || !(state?.revision.can_undo ?? false)}>Undo</Button>
          <Button onClick={() => void redo()} disabled={busy || generationBusy || !(state?.revision.can_redo ?? false)}>Redo</Button>
        </div>
        <div className="TopBar-status">
          <span className={`ModeChip ModeChip--${mode}`}>{mode === 'native' ? 'NATIVE' : 'BROWSER DEMO'}</span>
          {busy ? 'Working…' : status}
        </div>
      </div>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} onDismiss={dismissFailure} />}
      {notice && <div className="Notice">{notice}</div>}
      <div className="Screen">
        {screen === 'Home' && <Home setScreen={setScreen} onNewProject={() => setShowNewProject(true)} />}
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
      {showCloseGuard && (
        <UnsavedChangesDialog
          projectName={projectName}
          busy={busy}
          onSave={() => void handleGuardSave()}
          onDiscard={handleGuardDiscard}
          onCancel={handleGuardCancel}
        />
      )}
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
