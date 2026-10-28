import { useEffect, useState } from 'react';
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
import { NewProjectModal } from './project/NewProjectModal';
import { ProjectStatusDot } from './components/ProjectStatusDot';
import { ProjectProvider, useProject } from './project/store';
import { JobProvider, useJobs } from './project/jobStore';
import { openUtilityWindow } from './utils/openUtilityWindow';

export type { Screen };

function Shell() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [showNewProject, setShowNewProject] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [utilityWindowError, setUtilityWindowError] = useState<string | null>(null);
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

  const handleOpenDofCalculator = async () => {
    const error = await openUtilityWindow('dof');
    if (error) {
      setUtilityWindowError(error);
    }
  };

  const handleOpenNdFilterCalculator = async () => {
    const error = await openUtilityWindow('nd-filter');
    if (error) {
      setUtilityWindowError(error);
    }
  };

  const projectName = state?.project_path ? state.project_path.split(/[\\/]/).pop() : null;
  const status = state
    ? `${projectName ?? 'project'} · ${state.dirty ? 'unsaved changes' : 'saved'} · rev ${state.revision.revision}` +
      ` · undo:${state.revision.can_undo ? 'yes' : 'no'} redo:${state.revision.can_redo ? 'yes' : 'no'}`
    : 'No project open';

  return (
    <div className="AppShell">
      <div className="TopBar">
        <div className="TopBar-title">AeroDirector Project</div>
        <div className="TopBar-actions">
          {screen !== 'Home' && <Button onClick={() => setScreen('Home')}>Projects</Button>}
          <Button onClick={() => setShowNewProject(true)} disabled={busy}>New</Button>
          <Button onClick={() => void openProject()} disabled={busy}>Open</Button>
          <Button onClick={() => void save()} disabled={busy || state === null}>Save</Button>
          <Button onClick={() => void saveAs()} disabled={busy || state === null}>Save As</Button>
          <Button onClick={() => void closeProject()} disabled={busy || state === null}>Close</Button>
          <Button onClick={() => void undo()} disabled={busy || generationBusy || !(state?.revision.can_undo ?? false)}>Undo</Button>
          <Button onClick={() => void redo()} disabled={busy || generationBusy || !(state?.revision.can_redo ?? false)}>Redo</Button>
          <Button onClick={handleOpenDofCalculator}>DoF Calc</Button>
          <Button onClick={handleOpenNdFilterCalculator}>ND Filter</Button>
          <Button onClick={() => setShowAbout(true)}>About</Button>
          <Button onClick={() => setShowShortcuts(true)}>?</Button>
        </div>
        <div className="TopBar-status">
          <span className={`ModeChip ModeChip--${mode}`}>{mode === 'native' ? 'NATIVE' : 'BROWSER DEMO'}</span>
          {busy ? 'Working…' : <><ProjectStatusDot />{status}</>}
        </div>
      </div>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} onDismiss={dismissFailure} />}
      {utilityWindowError && <ErrorBanner message={utilityWindowError} onDismiss={() => setUtilityWindowError(null)} />}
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
      {showAbout && <AboutDialog onClose={() => setShowAbout(false)} />}
      {showShortcuts && <KeyboardShortcutsDialog onClose={() => setShowShortcuts(false)} />}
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
