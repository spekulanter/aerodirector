import type { Screen } from '../App';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';

interface HomeProps {
  setScreen: (s: Screen) => void;
}

export function Home({ setScreen }: HomeProps) {
  return (
    <div className="Home">
      <h1>Recent Projects</h1>
      <EmptyState message="No recent projects." />
      <div className="Home-actions">
        <Button primary onClick={() => setScreen('Studio')}>New Project</Button>
        <Button onClick={() => setScreen('Import')}>Import Footage</Button>
        <Button onClick={() => setScreen('OneTap')}>One Tap</Button>
      </div>
    </div>
  );
}
