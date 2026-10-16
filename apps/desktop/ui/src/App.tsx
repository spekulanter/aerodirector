import { useEffect, useState } from 'react';
import type { Screen } from './screens/types';
import { Home } from './screens/Home';
import { Import } from './screens/Import';
import { Studio } from './screens/Studio';
import { OneTap } from './screens/OneTap';
import { QuickAdjust } from './screens/QuickAdjust';
import { Button } from './components/Button';
import { ErrorBanner } from './components/ErrorBanner';
import { NewProjectModal } from './project/NewProjectModal';
import { ProjectProvider, useProject } from './project/store';
import { JobProvider, useJobs } from './project/jobStore';
import { resolveSaveShortcutAction } from './saveShortcut';
import { computeWindowTitle } from './windowTitle';
import { isTauriEnvironment } from './env';
import { getCurrentWindow } from '@tauri-apps/api/window';

export type { Screen };

function Shell() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [showNewProject, setShowNewProject] = useState(false);
  const { mode, state, busy, failure, notice, dismissFailure, newProject, openProject, save, saveAs, closeProject, undo, redo } =
    useProject();
  const { generationBusy } = useJobs();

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

  const projectName = state?.project_path ? state.project_path.split(/[\\/]/).pop() : null;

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

  return (
    <div className="AppShell">
      <div className="TopBar">
        <div className="TopBar-title">AeroDirector Project</div>
        <div className="TopBar-actions">
          <Button onClick={() => setShowNewProject(true)} disabled={busy}>New</Button>
          <Button onClick={() => void openProject()} disabled={busy}>Open</Button>
          <Button onClick={() => void save()} disabled={busy || state === null}>Save</Button>
          <Button onClick={() => void saveAs()} disabled={busy || state === null}>Save As</Button>
          <Button onClick={() => void closeProject()} disabled={busy || state === null}>Close</Button>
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
