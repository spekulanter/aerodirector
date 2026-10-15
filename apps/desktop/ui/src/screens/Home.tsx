import type { Screen } from './types';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ErrorBanner } from '../components/ErrorBanner';
import { useProject } from '../project/store';

interface HomeProps {
  setScreen: (s: Screen) => void;
  onNewProject: () => void;
  onOpenProject: () => void;
}

export function Home({ setScreen, onNewProject, onOpenProject }: HomeProps) {
  const { mode, state, busy, failure } = useProject();
  return (
    <div className="Home">
      <h1>{mode === 'native' ? 'Project' : 'Browser Demo'}</h1>
      {failure && <ErrorBanner message={`${failure.code}: ${failure.message}`} />}
      <EmptyState message={state ? `Open: ${state.project_path ?? 'untitled'}` : 'No project open.'} />
      <div className="Home-actions">
        <Button primary onClick={onNewProject} disabled={busy}>New Project</Button>
        <Button onClick={onOpenProject} disabled={busy}>Open Project</Button>
        <Button onClick={() => setScreen('Studio')} disabled={state === null}>Studio</Button>
        <Button onClick={() => setScreen('Import')}>Import Footage</Button>
        <Button onClick={() => setScreen('OneTap')}>One Tap</Button>
      </div>
    </div>
  );
}
