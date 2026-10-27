import { useEffect, useRef, useState } from 'react';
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
import { nativeApi } from './api/native';
import { revealStatusLabel, revealStatusAriaLabel } from './topbarShowInFolder';
import type { RevealStatus } from './topbarShowInFolder';

export type { Screen };

function Shell() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [showNewProject, setShowNewProject] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [revealStatus, setRevealStatus] = useState<'idle' | 'revealed' | 'failed'>('idle');
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealGenerationRef = useRef(0);
  const { mode, state, busy, failure, notice, dismissFailure, newProject, openProject, save, saveAs, closeProject, undo, redo } =
    useProject();
  const { generationBusy } = useJobs();

  // Clean up reveal timer on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      if (revealTimerRef.current !== null) {
        clearTimeout(revealTimerRef.current);
      }
    };
  }, []);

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

  const handleShowInFolder = async () => {
    if (!state?.project_path || mode !== 'native') return;
    // Bump generation to invalidate any pending timeout from a previous reveal
    const thisGeneration = ++revealGenerationRef.current;
    // Clear any existing timer before starting a new one
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    try {
      await nativeApi.revealInExplorer(state.project_path);
      // Only update status if this is still the newest request
      if (revealGenerationRef.current === thisGeneration) {
        setRevealStatus('revealed');
      }
    } catch {
      if (revealGenerationRef.current === thisGeneration) {
        setRevealStatus('failed');
      }
    }
    // Only schedule timeout if this is still the newest request
    if (revealGenerationRef.current === thisGeneration) {
      revealTimerRef.current = setTimeout(() => {
        // Only reset to idle if this timeout is still the newest
        if (revealGenerationRef.current === thisGeneration) {
          setRevealStatus('idle');
          revealTimerRef.current = null;
        }
      }, 2000);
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
          <Button
            onClick={() => void handleShowInFolder()}
            disabled={busy || state === null || mode !== 'native'}
            aria-label={revealStatusAriaLabel(revealStatus)}
            title="Show project in folder"
          >
            {revealStatusLabel(revealStatus)}
          </Button>
          <Button onClick={() => void undo()} disabled={busy || generationBusy || !(state?.revision.can_undo ?? false)}>Undo</Button>
          <Button onClick={() => void redo()} disabled={busy || generationBusy || !(state?.revision.can_redo ?? false)}>Redo</Button>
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
